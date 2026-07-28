import { safeStorage } from 'electron'
import Store from 'electron-store'
import type { ModelEntry, PresetProvider, ProviderProfile } from '../../shared/ipc-contract'
import { PRESET_CATALOG } from './preset-catalog'
import { EventEmitter } from 'events'
import { RouterConfigSchema, type RouterConfig } from '@muses/writing-contracts'
import { migrateRouterConfig } from '@muses/writing-core'
import { isDeprecatedOpenaiCodexModelSlug } from './oauth-model-catalog'

const REDACTED_API_KEY = '***'
const SCHEMA_VERSION = 2
const OPENCODE_GO_PRESET_ID = 'opencode-go'
const OPENCODE_GO_LEGACY_BASE_URL = 'https://api.opencode.go/v1'
const OPENCODE_GO_BASE_URL = 'https://opencode.ai/zen/go/v1'
const OPENCODE_GO_MODEL_SLUG_MIGRATIONS = new Map([
  ['opencode-go/deepseek-flash', 'deepseek-v4-flash'],
  ['opencode-go/deepseek-thinking', 'deepseek-v4-pro'],
])

interface StoredProfileV1 extends Omit<ProviderProfile, 'apiKey'> {
  encryptedApiKey: string
}

/** Persisted profile shape after P9 auth-field migration (schemaVersion ≥ 2). */
type StoredProfileV2 = StoredProfileV1

interface ProviderStoreShapeV1 {
  schemaVersion: 1
  profiles: StoredProfileV1[]
}

interface ProviderStoreShapeV2 {
  schemaVersion: 2
  profiles: StoredProfileV2[]
}

interface ProviderStoreShapeAny {
  schemaVersion?: number
  profiles?: unknown[]
}

// BC2 fix: do NOT include schemaVersion in defaults. electron-store merges
// defaults at read time, which would make raw.schemaVersion always equal
// SCHEMA_VERSION on the very first read — even when the on-disk file is
// still v0 — and the migration trigger would skip. With defaults limited to
// profiles=[], a fresh / pre-P4-1 file reads raw.schemaVersion=undefined and
// the migration path runs as intended.
const store = new Store<ProviderStoreShapeAny>({
  name: 'parnassus-providers',
  defaults: { profiles: [] },
})

// ── encryption ────────────────────────────────────────────────────────────

function encryptApiKey(apiKey: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(
      'ProviderStore: safeStorage encryption not available on this platform',
    )
  }
  return safeStorage.encryptString(apiKey).toString('base64')
}

function decryptApiKey(encryptedApiKey: string): string {
  try {
    return safeStorage.decryptString(Buffer.from(encryptedApiKey, 'base64'))
  } catch {
    throw new Error('ProviderStore: failed to decrypt apiKey')
  }
}

// ── migration ──────────────────────────────────────────────────────────────

/**
 * Read profiles from disk and upgrade any older shape on the fly. Idempotent.
 * Corrupted entries are dropped with a console.warn rather than thrown — a
 * single bad profile must not break the entire settings load.
 */
function loadProfiles(): StoredProfileV2[] {
  const raw = store.store as ProviderStoreShapeAny
  const profilesRaw = Array.isArray(raw.profiles) ? raw.profiles : []
  // Fast path: schemaVersion=2 AND every profile already has v1+ shape.
  // Still run auth-field canonicalize (idempotent) so mixed half-migrated
  // auth fields converge.
  if (raw.schemaVersion === SCHEMA_VERSION && profilesRaw.every(isV1Shape)) {
    const validProfiles = profilesRaw.filter(isValidV1Profile) as StoredProfileV2[]
    const migrated = applyKnownPresetMigrations(validProfiles)
    const authMigrated = applyAuthFieldMigrations(migrated.profiles)
    if (migrated.changed || authMigrated.changed) {
      saveProfiles(authMigrated.profiles)
    }
    return authMigrated.profiles
  }
  // v0/v1 → v2 (covers fresh v0 files AND half-migrated files with stale v0 entries)
  const upgraded: StoredProfileV2[] = []
  for (const entry of profilesRaw) {
    const p = entry as Record<string, unknown>
    if (typeof p.id !== 'string' || typeof p.label !== 'string' || typeof p.baseURL !== 'string') {
      console.warn('[provider-store] dropping corrupted v0 profile (missing required fields):', p)
      continue
    }
    // If already v1 shape (mixed state, only some entries are v0), pass through.
    if (isV1Shape(p)) {
      upgraded.push(p as unknown as StoredProfileV2)
      continue
    }
    const defaultModel = typeof p.defaultModel === 'string' ? p.defaultModel : 'unknown'
    const models: ModelEntry[] = [
      { slug: defaultModel, name: defaultModel, enabled: true, capabilities: [] },
    ]
    upgraded.push({
      id: p.id,
      label: p.label,
      kind: 'custom',
      baseURL: p.baseURL,
      apiKeySource: 'manual',
      encryptedApiKey: typeof p.encryptedApiKey === 'string' ? p.encryptedApiKey : '',
      models,
      temperature: typeof p.temperature === 'number' ? p.temperature : 0.7,
      ...(typeof p.maxTokens === 'number' ? { maxTokens: p.maxTokens } : {}),
      isEnabled: p.isActive === true,
    })
  }
  // Persist upgraded shape so next read is fast-path
  const migrated = applyKnownPresetMigrations(upgraded)
  const authMigrated = applyAuthFieldMigrations(migrated.profiles)
  saveProfiles(authMigrated.profiles)
  return authMigrated.profiles
}

/** Cheap v1-shape detector: every v1 profile has `kind` and `models[]`. */
function isV1Shape(p: unknown): boolean {
  if (typeof p !== 'object' || p === null) return false
  const r = p as Record<string, unknown>
  return typeof r.kind === 'string' && Array.isArray(r.models)
}

function isValidV1Profile(p: unknown): boolean {
  if (typeof p !== 'object' || p === null) return false
  const r = p as Record<string, unknown>
  return (
    typeof r.id === 'string' &&
    typeof r.label === 'string' &&
    typeof r.kind === 'string' &&
    typeof r.baseURL === 'string' &&
    typeof r.apiKeySource === 'string' &&
    typeof r.encryptedApiKey === 'string' &&
    Array.isArray(r.models) &&
    typeof r.temperature === 'number' &&
    typeof r.isEnabled === 'boolean'
  )
}

// Write only the profile-owned keys. Must NOT use `store.store = {…}`: that
// setter replaces the ENTIRE persisted document, which silently deletes the
// sibling `routing-config` key (router config lives in the same electron-store
// file under a different key). Setting each key individually preserves it.
function saveProfiles(profiles: StoredProfileV2[]): void {
  store.set('schemaVersion', SCHEMA_VERSION)
  store.set('profiles', profiles)
}

function applyKnownPresetMigrations(
  profiles: StoredProfileV2[],
): { profiles: StoredProfileV2[]; changed: boolean } {
  let changed = false
  const migratedProfiles = profiles.map((profile) => {
    const migrated = migrateKnownPresetProfile(profile)
    if (migrated !== profile) changed = true
    return migrated
  })
  return { profiles: migratedProfiles, changed }
}

/**
 * Canonicalize authMode / activeOauthAccountRef and keep useOauth /
 * oauthTokenRef as projections that never diverge. Idempotent.
 */
export function canonicalizeAuthFields<T extends {
  authMode?: 'api_key' | 'oauth'
  activeOauthAccountRef?: string
  useOauth?: boolean
  oauthTokenRef?: string
}>(profile: T): T {
  const ref =
    (typeof profile.activeOauthAccountRef === 'string' && profile.activeOauthAccountRef.length > 0
      ? profile.activeOauthAccountRef
      : undefined)
    ?? (typeof profile.oauthTokenRef === 'string' && profile.oauthTokenRef.length > 0
      ? profile.oauthTokenRef
      : undefined)

  let authMode = profile.authMode
  if (authMode !== 'api_key' && authMode !== 'oauth') {
    authMode = profile.useOauth === true && ref ? 'oauth' : 'api_key'
  }
  // Fail-closed OAuth delete may retain authMode=oauth with cleared refs
  // (paired with isEnabled=false). Do not auto-fallback to api_key.

  const useOauth = authMode === 'oauth'
  const next: T = {
    ...profile,
    authMode,
    useOauth,
    ...(ref
      ? { activeOauthAccountRef: ref, oauthTokenRef: ref }
      : {
          ...(profile.activeOauthAccountRef !== undefined
            ? { activeOauthAccountRef: undefined }
            : {}),
          ...(profile.oauthTokenRef !== undefined ? { oauthTokenRef: undefined } : {}),
        }),
  }

  // Drop undefined optional keys that we explicitly cleared only when absent.
  if (!ref) {
    const copy = { ...next } as T & {
      activeOauthAccountRef?: string
      oauthTokenRef?: string
    }
    delete copy.activeOauthAccountRef
    delete copy.oauthTokenRef
    return {
      ...copy,
      authMode,
      useOauth,
    }
  }
  return next
}

/**
 * Translate ProviderConnectionForm legacy patch keys to canonical auth
 * fields BEFORE merge, when canonical counterparts are absent from the patch.
 * - useOauth → authMode (when authMode not in patch)
 * - oauthTokenRef → activeOauthAccountRef (when activeOauthAccountRef not in patch)
 */
export function translateLegacyAuthPatch(
  patch: Partial<ProviderProfile>,
): Partial<ProviderProfile> {
  const next: Partial<ProviderProfile> = { ...patch }
  const hasCanonicalAuthMode = patch.authMode === 'api_key' || patch.authMode === 'oauth'
  const hasCanonicalRef = Object.prototype.hasOwnProperty.call(patch, 'activeOauthAccountRef')

  if (!hasCanonicalAuthMode && Object.prototype.hasOwnProperty.call(patch, 'useOauth')) {
    if (patch.useOauth === true) next.authMode = 'oauth'
    else if (patch.useOauth === false) next.authMode = 'api_key'
  }

  if (!hasCanonicalRef && Object.prototype.hasOwnProperty.call(patch, 'oauthTokenRef')) {
    // Allow explicit clear (undefined) under exactOptionalPropertyTypes.
    ;(next as { activeOauthAccountRef?: string | undefined }).activeOauthAccountRef =
      patch.oauthTokenRef
  }

  return next
}

function applyAuthFieldMigrations(
  profiles: StoredProfileV2[],
): { profiles: StoredProfileV2[]; changed: boolean } {
  let changed = false
  const next = profiles.map((profile) => {
    const migrated = canonicalizeAuthFields(profile)
    if (
      migrated.authMode !== profile.authMode
      || migrated.useOauth !== profile.useOauth
      || migrated.activeOauthAccountRef !== profile.activeOauthAccountRef
      || migrated.oauthTokenRef !== profile.oauthTokenRef
    ) {
      changed = true
    }
    return migrated
  })
  return { profiles: next, changed }
}

function migrateKnownPresetProfile(profile: StoredProfileV2): StoredProfileV2 {
  if (profile.kind !== 'preset') return profile

  const presetId = profile.presetId ?? profile.id
  if (presetId === 'openai') {
    const isOauth =
      profile.authMode === 'oauth'
      || (profile.authMode !== 'api_key' && profile.useOauth === true)
    if (!isOauth) return profile

    const models = profile.models.filter(
      (model) => !isDeprecatedOpenaiCodexModelSlug(model.slug),
    )
    return models.length === profile.models.length ? profile : { ...profile, models }
  }

  if (presetId !== OPENCODE_GO_PRESET_ID) return profile

  let changed = false
  const models = profile.models.map((model) => {
    const slug = OPENCODE_GO_MODEL_SLUG_MIGRATIONS.get(model.slug)
    if (!slug) return model
    changed = true
    return { ...model, slug }
  })
  const baseURL = profile.baseURL === OPENCODE_GO_LEGACY_BASE_URL
    ? OPENCODE_GO_BASE_URL
    : profile.baseURL
  if (baseURL !== profile.baseURL) changed = true

  return changed ? { ...profile, baseURL, models } : profile
}

// ── projection ────────────────────────────────────────────────────────────

function toStored(profile: ProviderProfile): StoredProfileV2 {
  const canonical = canonicalizeAuthFields(profile)
  const { apiKey, ...rest } = canonical
  return {
    ...rest,
    encryptedApiKey: apiKey === '' ? '' : encryptApiKey(apiKey),
  }
}

function toRedacted(stored: StoredProfileV1): ProviderProfile {
  const { encryptedApiKey: _enc, ...rest } = enrichPresetProfile(stored)
  return { ...rest, apiKey: REDACTED_API_KEY }
}

function toDecrypted(stored: StoredProfileV1): ProviderProfile {
  const { encryptedApiKey, ...rest } = enrichPresetProfile(stored)
  return {
    ...rest,
    apiKey: encryptedApiKey === '' ? '' : decryptApiKey(encryptedApiKey),
  }
}

function enrichPresetProfile(stored: StoredProfileV1): StoredProfileV1 {
  if (stored.kind !== 'preset') return stored
  const preset = PRESET_CATALOG.find((p) => p.id === (stored.presetId ?? stored.id))
  if (!preset) return stored
  return {
    ...stored,
    models: stored.models.map((model) => enrichPresetModel(preset, model)),
  }
}

function enrichPresetModel(preset: PresetProvider, model: ModelEntry): ModelEntry {
  const catalogModel =
    preset.defaultModels.find((candidate) => candidate.slug === model.slug) ??
    preset.defaultModels.find((candidate) => candidate.name === model.name)
  if (!catalogModel) return model
  const profile = catalogModel.profile
    ? { ...catalogModel.profile, ...model.profile }
    : model.profile
  return {
    ...model,
    name: model.name || catalogModel.name,
    capabilities:
      model.capabilities && model.capabilities.length > 0
        ? model.capabilities
        : [...catalogModel.capabilities],
    ...(profile ? { profile } : {}),
  }
}

// ── ordering ──────────────────────────────────────────────────────────────

/**
 * Sort so presets come first in catalog order, custom in insertion order.
 */
function sortProfiles(profiles: StoredProfileV1[]): StoredProfileV1[] {
  const presetIndex = new Map(PRESET_CATALOG.map((p, i) => [p.id, i] as const))
  return [...profiles].sort((a, b) => {
    const aIsPreset = a.kind === 'preset'
    const bIsPreset = b.kind === 'preset'
    if (aIsPreset && !bIsPreset) return -1
    if (!aIsPreset && bIsPreset) return 1
    if (aIsPreset && bIsPreset) {
      return (presetIndex.get(a.presetId ?? '') ?? 999) - (presetIndex.get(b.presetId ?? '') ?? 999)
    }
    return 0 // custom: insertion order preserved
  })
}

const emitter = new EventEmitter()
const ROUTING_KEY = 'routing-config'
const CONTINUITY_KEY = 'continuity-config'

function makeDefaultRoutingConfig(
  firstPreset: { providerKey: string; modelId: string } | undefined,
): RouterConfig {
  return RouterConfigSchema.parse({
    schemaVersion: 2,
    agents: {},
    defaults: {
      provider: firstPreset?.providerKey ?? 'anthropic',
      model: firstPreset?.modelId ?? 'claude-sonnet-4',
      temperature: 0.7,
    },
    allowStyleClassMixing: false,
  })
}

function isRoutingConfigV2(raw: unknown): boolean {
  return (
    typeof raw === 'object' &&
    raw !== null &&
    (raw as { schemaVersion?: unknown }).schemaVersion === 2
  )
}

function logRoutingMigrationWarnings(warnings: string[]): void {
  for (const warning of warnings) {
    console.warn('[provider-store] routing config migration:', warning)
  }
}

// ── public API ────────────────────────────────────────────────────────────
 
export const providerStore = {
  list(): ProviderProfile[] {
    return sortProfiles(loadProfiles()).map(toRedacted)
  },

  listWithKeys(): ProviderProfile[] {
    return sortProfiles(loadProfiles()).map(toDecrypted)
  },

  add(profile: ProviderProfile): ProviderProfile {
    const profiles = loadProfiles()
    if (profiles.some((p) => p.id === profile.id)) {
      throw new Error(`ProviderStore.add: id already exists: ${profile.id}`)
    }
    if (profile.kind === 'preset' && profile.presetId !== undefined) {
      const dupPreset = profiles.find((p) => p.kind === 'preset' && p.presetId === profile.presetId)
      if (dupPreset) {
        throw new Error(`ProviderStore.add: preset already in store: ${profile.presetId}`)
      }
    }
    const stored = toStored(profile)
    saveProfiles([...profiles, stored])
    return toRedacted(stored)
  },

  update(id: string, patch: Partial<ProviderProfile>): ProviderProfile {
    const profiles = loadProfiles()
    const idx = profiles.findIndex((p) => p.id === id)
    if (idx === -1) throw new Error(`ProviderStore.update: not found: ${id}`)
    const currentStored = profiles[idx]!
    const current = toDecrypted(currentStored)
    const translated = translateLegacyAuthPatch(patch)
    const merged: ProviderProfile = { ...current, ...translated, id: current.id }
    const stored = toStored(merged)
    profiles[idx] = stored
    saveProfiles(profiles)
    return toRedacted(stored)
  },

  remove(id: string): void {
    const profiles = loadProfiles()
    saveProfiles(profiles.filter((p) => p.id !== id))
  },

  setEnabled(id: string, enabled: boolean): void {
    this.update(id, { isEnabled: enabled })
  },

  addModel(providerId: string, model: ModelEntry): ProviderProfile {
    const profiles = loadProfiles()
    const idx = profiles.findIndex((p) => p.id === providerId)
    if (idx === -1) throw new Error(`ProviderStore.addModel: not found: ${providerId}`)
    const current = profiles[idx]!
    if (current.models.some((m) => m.slug === model.slug)) {
      throw new Error(`ProviderStore.addModel: slug already exists: ${model.slug}`)
    }
    profiles[idx] = { ...current, models: [...current.models, model] }
    saveProfiles(profiles)
    return toRedacted(profiles[idx]!)
  },

  updateModel(providerId: string, slug: string, patch: Partial<ModelEntry>): ProviderProfile {
    const profiles = loadProfiles()
    const idx = profiles.findIndex((p) => p.id === providerId)
    if (idx === -1) throw new Error(`ProviderStore.updateModel: not found: ${providerId}`)
    const current = profiles[idx]!
    const mIdx = current.models.findIndex((m) => m.slug === slug)
    if (mIdx === -1) throw new Error(`ProviderStore.updateModel: slug not found: ${slug}`)
    const newModels = [...current.models]
    const currentModel = newModels[mIdx]!
    newModels[mIdx] = { ...currentModel, ...patch, slug: currentModel.slug }
    profiles[idx] = { ...current, models: newModels }
    saveProfiles(profiles)
    return toRedacted(profiles[idx]!)
  },

  removeModel(providerId: string, slug: string): ProviderProfile {
    const profiles = loadProfiles()
    const idx = profiles.findIndex((p) => p.id === providerId)
    if (idx === -1) throw new Error(`ProviderStore.removeModel: not found: ${providerId}`)
    const current = profiles[idx]!
    profiles[idx] = {
      ...current,
      models: current.models.filter((m) => m.slug !== slug),
    }
    saveProfiles(profiles)
    return toRedacted(profiles[idx]!)
  },

  writeLastTest(id: string, lastTest: NonNullable<ProviderProfile['lastTest']>): void {
    this.update(id, { lastTest })
  },

  /**
   * Fail-closed OAuth disconnect (plan union stays api_key | oauth):
   * retain `authMode: 'oauth'`, clear active refs, set `isEnabled: false`.
   * Retained API keys must NOT become usable until the author explicitly
   * switches to api_key or completes a new OAuth login. Does not auto-select
   * sibling OAuth accounts.
   */
  disconnectOauth(id: string): ProviderProfile {
    const profiles = loadProfiles()
    const idx = profiles.findIndex((p) => p.id === id)
    if (idx === -1) throw new Error(`ProviderStore.disconnectOauth: not found: ${id}`)
    const current = toDecrypted(profiles[idx]!)
    const next = canonicalizeAuthFields({
      ...current,
      authMode: 'oauth' as const,
      useOauth: true,
      isEnabled: false,
    })
    delete (next as { activeOauthAccountRef?: string }).activeOauthAccountRef
    delete (next as { oauthTokenRef?: string }).oauthTokenRef
    const stored = toStored(next)
    profiles[idx] = stored
    saveProfiles(profiles)
    return toRedacted(stored)
  },

  /**
   * Returns the deterministic default LLM selection: first enabled provider's
   * first enabled model in catalog/insertion order. Used by pipeline-host as
   * the bridge between A's multi-enabled model and G's per-call routing.
   */
  getDefaultLLM(): { provider: ProviderProfile; model: ModelEntry } | null {
    const profiles = sortProfiles(loadProfiles()).map(toDecrypted)
    for (const p of profiles) {
      if (!p.isEnabled) continue
      const m = p.models.find((m) => m.enabled)
      if (m) return { provider: p, model: m }
    }
    return null
  },

  /** @deprecated since P4-1; use getDefaultLLM() */
  getActive(): ProviderProfile | null {
    return this.getDefaultLLM()?.provider ?? null
  },

  getRoutingConfig(): RouterConfig {
    const raw = store.get(ROUTING_KEY)
    if (raw === undefined) {
      const firstPreset = this.firstAvailablePreset()
      const cfg = makeDefaultRoutingConfig(firstPreset)
      store.set(ROUTING_KEY, cfg)
      return cfg
    }
    const { config, warnings } = migrateRouterConfig(raw)
    if (!isRoutingConfigV2(raw) || warnings.length > 0) {
      store.set(ROUTING_KEY, config)
      logRoutingMigrationWarnings(warnings)
    }
    return config
  },

  setRoutingConfig(config: RouterConfig): void {
    const parsed = RouterConfigSchema.parse(config)
    store.set(ROUTING_KEY, parsed)
    emitter.emit('routing-changed', parsed)
  },

  getContinuityConfig(): { intervalChapters: number } {
    const raw = store.get(CONTINUITY_KEY)
    if (raw === undefined || typeof raw !== 'object' || raw === null || !('intervalChapters' in raw)) {
      return { intervalChapters: 10 }
    }
    return raw as { intervalChapters: number }
  },

  setContinuityConfig(config: { intervalChapters: number }): void {
    const intervalChapters = Math.max(1, Math.min(20, Math.floor(config.intervalChapters)))
    store.set(CONTINUITY_KEY, { intervalChapters })
  },

  onRoutingChanged(cb: (cfg: RouterConfig) => void): () => void {
    emitter.on('routing-changed', cb)
    return () => {
      emitter.off('routing-changed', cb)
    }
  },

  firstAvailablePreset(): { providerKey: string; modelId: string } | undefined {
    const profiles = this.list()
    const p = profiles[0]
    return p ? { providerKey: p.id, modelId: p.models[0]?.slug ?? 'unknown' } : undefined
  },
} as const
