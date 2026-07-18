/**
 * P5-5 / P9 2A — OAuth multi-account credential store
 *
 * Persists typed credential envelopes (refresh / access / expires /
 * projectId) per account ref under `~/.parnassus/oauth-credentials.json`.
 * Electron `safeStorage` encrypts when available.
 *
 * Account summaries expose only non-secret fields. Corrupt / undecryptable /
 * structurally malformed entries stay visible as `invalid` — never silently
 * dropped. Whole-file parse failure surfaces a recovery/invalid health state
 * instead of a successful empty list.
 */
import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
import type { OAuthProviderKey, OauthAccountSummary } from '../../shared/ipc-contract'

interface AccountMeta {
  label: string
  email?: string
  createdAt: string
  updatedAt: string
}

interface EncryptedEntry {
  providerId: string
  oauthProviderKey?: OAuthProviderKey
  encrypted: string
  meta: AccountMeta
}

interface PlaintextEntry {
  providerId: string
  oauthProviderKey?: OAuthProviderKey
  plaintext: OAuthCredentials
  meta: AccountMeta
}

/** Retained when envelope shape is broken; listed as invalid. */
interface CorruptEntry {
  providerId: string
  oauthProviderKey?: OAuthProviderKey
  meta: AccountMeta
  corrupt: true
}

type StoreEntry = EncryptedEntry | PlaintextEntry | CorruptEntry

interface StoreShape {
  _meta: { version: 2; encrypted: boolean }
  credentials: Record<string, StoreEntry>
}

export type OauthStoreHealth =
  | { status: 'ok' }
  | { status: 'corrupt'; message: string }

const STORE_VERSION = 2 as const
const STORE_CORRUPT_REF = '__store_corrupt__'

function defaultPath(): string {
  const home = app?.getPath('home') ?? process.env['HOME'] ?? process.env['USERPROFILE']
  if (!home) throw new Error('OauthStore: no home directory available')
  return join(home, '.parnassus', 'oauth-credentials.json')
}

function genRefId(): string {
  const ts = Date.now().toString(36)
  const rand = Math.random().toString(36).slice(2, 6)
  return `oauth-${ts}-${rand}`
}

function nowIso(): string {
  return new Date().toISOString()
}

function defaultMeta(providerId: string, label?: string): AccountMeta {
  const ts = nowIso()
  return {
    label: label?.trim() || providerId,
    createdAt: ts,
    updatedAt: ts,
  }
}

function ensureMeta(entry: { meta?: AccountMeta; providerId?: string }, providerId: string): AccountMeta {
  if (entry.meta && typeof entry.meta.label === 'string' && entry.meta.label.length > 0) {
    return {
      label: entry.meta.label,
      ...(typeof entry.meta.email === 'string' && entry.meta.email ? { email: entry.meta.email } : {}),
      createdAt:
        typeof entry.meta.createdAt === 'string' && entry.meta.createdAt
          ? entry.meta.createdAt
          : nowIso(),
      updatedAt:
        typeof entry.meta.updatedAt === 'string' && entry.meta.updatedAt
          ? entry.meta.updatedAt
          : nowIso(),
    }
  }
  return defaultMeta(providerId)
}

function isValidCredentials(value: unknown): value is OAuthCredentials {
  if (!value || typeof value !== 'object') return false
  const c = value as Record<string, unknown>
  if (typeof c.access !== 'string' || c.access.length === 0) return false
  if (typeof c.refresh !== 'string' || c.refresh.length === 0) return false
  if (typeof c.expires !== 'number' || !Number.isFinite(c.expires)) return false
  if (c.projectId !== undefined && typeof c.projectId !== 'string') return false
  return true
}

function mergePreservedFields(
  previous: OAuthCredentials,
  fresh: OAuthCredentials,
): OAuthCredentials {
  const merged: OAuthCredentials = { ...fresh }
  if (
    typeof previous.projectId === 'string'
    && previous.projectId.length > 0
    && (typeof fresh.projectId !== 'string' || fresh.projectId.length === 0)
  ) {
    merged.projectId = previous.projectId
  }
  if (
    (typeof fresh.refresh !== 'string' || fresh.refresh.length === 0)
    && typeof previous.refresh === 'string'
  ) {
    merged.refresh = previous.refresh
  }
  return merged
}

function coerceProviderId(raw: unknown): string {
  return typeof raw === 'string' && raw.length > 0 ? raw : 'unknown'
}

function normalizeEntry(ref: string, raw: unknown): StoreEntry {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const providerId = coerceProviderId(obj['providerId'] ?? ref)
  const oauthProviderKey =
    typeof obj['oauthProviderKey'] === 'string'
      ? (obj['oauthProviderKey'] as OAuthProviderKey)
      : undefined
  const meta = ensureMeta(obj as { meta?: AccountMeta }, providerId)

  if ('plaintext' in obj) {
    if (isValidCredentials(obj['plaintext'])) {
      return {
        providerId,
        ...(oauthProviderKey ? { oauthProviderKey } : {}),
        plaintext: obj['plaintext'],
        meta,
      }
    }
    return {
      providerId,
      ...(oauthProviderKey ? { oauthProviderKey } : {}),
      meta,
      corrupt: true,
    }
  }

  if ('encrypted' in obj && typeof obj['encrypted'] === 'string') {
    return {
      providerId,
      ...(oauthProviderKey ? { oauthProviderKey } : {}),
      encrypted: obj['encrypted'],
      meta,
    }
  }

  // Legacy v1 shape sometimes stored credentials at the top level.
  if (isValidCredentials(obj)) {
    return {
      providerId,
      ...(oauthProviderKey ? { oauthProviderKey } : {}),
      plaintext: obj,
      meta,
    }
  }

  return {
    providerId,
    ...(oauthProviderKey ? { oauthProviderKey } : {}),
    meta,
    corrupt: true,
  }
}

export class OauthStore {
  private readonly file: string
  private cache: StoreShape | null = null
  private health: OauthStoreHealth = { status: 'ok' }
  private readonly encryptionAvailable: boolean
  private readonly refreshLocks = new Map<string, Promise<OAuthCredentials>>()

  constructor(input: { file?: string; encryptionAvailable?: boolean } = {}) {
    this.file = input.file ?? defaultPath()
    this.encryptionAvailable =
      input.encryptionAvailable ?? safeStorage.isEncryptionAvailable()
  }

  filePath(): string {
    return this.file
  }

  isEncrypted(): boolean {
    return this.encryptionAvailable
  }

  getHealth(): OauthStoreHealth {
    this.readOrInit()
    return this.health
  }

  save(
    providerId: string,
    credentials: OAuthCredentials,
    oauthProviderKey?: OAuthProviderKey,
    existingRef?: string,
    opts?: { readonly label?: string; readonly email?: string },
  ): string {
    if (!isValidCredentials(credentials)) {
      throw new Error('OauthStore.save: credentials failed runtime validation')
    }
    const store = this.readOrInitWritable()
    const ref = existingRef ?? genRefId()
    const previous = store.credentials[ref]
    const ts = nowIso()
    const meta: AccountMeta = previous
      ? {
          ...ensureMeta(previous, providerId),
          ...(opts?.label !== undefined ? { label: opts.label.trim() || providerId } : {}),
          ...(opts?.email ? { email: opts.email } : {}),
          updatedAt: ts,
        }
      : {
          ...defaultMeta(providerId, opts?.label),
          ...(opts?.email ? { email: opts.email } : {}),
          createdAt: ts,
          updatedAt: ts,
        }
    if (previous && opts?.email !== undefined && !opts.email) {
      delete (meta as { email?: string }).email
    }

    if (this.encryptionAvailable) {
      const encrypted = safeStorage
        .encryptString(JSON.stringify(credentials))
        .toString('base64')
      store.credentials[ref] = {
        providerId,
        ...(oauthProviderKey ? { oauthProviderKey } : {}),
        encrypted,
        meta,
      }
    } else {
      store.credentials[ref] = {
        providerId,
        ...(oauthProviderKey ? { oauthProviderKey } : {}),
        plaintext: credentials,
        meta,
      }
    }
    this.health = { status: 'ok' }
    this.writeBack(store)
    return ref
  }

  get(ref: string): OAuthCredentials | undefined {
    const store = this.readOrInit()
    const entry = store.credentials[ref]
    if (!entry) return undefined
    return this.decryptEntry(entry)
  }

  /**
   * Account summaries for UI — never includes tokens. Corrupt decrypt /
   * malformed envelopes yield status `invalid` while keeping the row visible.
   */
  listAccounts(providerId?: string): OauthAccountSummary[] {
    const store = this.readOrInit()
    if (this.health.status === 'corrupt') {
      return [
        {
          ref: STORE_CORRUPT_REF,
          label: '凭证库损坏',
          providerId: providerId ?? 'oauth-store',
          status: 'invalid',
          createdAt: nowIso(),
          updatedAt: nowIso(),
        },
      ]
    }
    const out: OauthAccountSummary[] = []
    for (const [ref, entry] of Object.entries(store.credentials)) {
      if (providerId && entry.providerId !== providerId) continue
      const meta = ensureMeta(entry, entry.providerId)
      const creds = this.decryptEntry(entry)
      out.push({
        ref,
        label: meta.label,
        ...(meta.email ? { email: meta.email } : {}),
        providerId: entry.providerId,
        ...(entry.oauthProviderKey ? { oauthProviderKey: entry.oauthProviderKey } : {}),
        status: creds ? 'valid' : 'invalid',
        createdAt: meta.createdAt,
        updatedAt: meta.updatedAt,
      })
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  rename(ref: string, label: string): OauthAccountSummary {
    const store = this.readOrInitWritable()
    const entry = store.credentials[ref]
    if (!entry) throw new Error(`OauthStore.rename: ref not found: ${ref}`)
    const meta = {
      ...ensureMeta(entry, entry.providerId),
      label: label.trim() || entry.providerId,
      updatedAt: nowIso(),
    }
    store.credentials[ref] = { ...entry, meta }
    this.writeBack(store)
    const [summary] = this.listAccounts().filter((a) => a.ref === ref)
    if (!summary) throw new Error(`OauthStore.rename: summary missing for ${ref}`)
    return summary
  }

  update(ref: string, credentials: OAuthCredentials): void {
    if (!isValidCredentials(credentials)) {
      throw new Error('OauthStore.update: credentials failed runtime validation')
    }
    const store = this.readOrInitWritable()
    const entry = store.credentials[ref]
    if (!entry) throw new Error(`OauthStore.update: ref not found: ${ref}`)
    const meta = {
      ...ensureMeta(entry, entry.providerId),
      updatedAt: nowIso(),
    }
    if (this.encryptionAvailable) {
      const encrypted = safeStorage
        .encryptString(JSON.stringify(credentials))
        .toString('base64')
      store.credentials[ref] = {
        providerId: entry.providerId,
        ...(entry.oauthProviderKey ? { oauthProviderKey: entry.oauthProviderKey } : {}),
        encrypted,
        meta,
      }
    } else {
      store.credentials[ref] = {
        providerId: entry.providerId,
        ...(entry.oauthProviderKey ? { oauthProviderKey: entry.oauthProviderKey } : {}),
        plaintext: credentials,
        meta,
      }
    }
    this.writeBack(store)
  }

  async refresh(
    ref: string,
    opts?: { readonly failedApiKey?: string },
  ): Promise<OAuthCredentials> {
    const inFlight = this.refreshLocks.get(ref)
    if (inFlight) return inFlight

    const run = this.refreshUnlocked(ref, opts).finally(() => {
      this.refreshLocks.delete(ref)
    })
    this.refreshLocks.set(ref, run)
    return run
  }

  private async refreshUnlocked(
    ref: string,
    opts?: { readonly failedApiKey?: string },
  ): Promise<OAuthCredentials> {
    const store = this.readOrInit()
    const entry = store.credentials[ref]
    if (!entry) throw new Error(`OauthStore.refresh: ref not found: ${ref}`)
    const current = this.get(ref)
    if (!current) throw new Error(`OauthStore.refresh: cannot decrypt ref: ${ref}`)

    if (opts?.failedApiKey !== undefined) {
      const formatted = await this.formatRequestApiKey(ref, current)
      if (formatted !== opts.failedApiKey && current.access !== opts.failedApiKey) {
        return current
      }
    }

    const key: OAuthProviderKey = entry.oauthProviderKey ?? 'openai-codex'
    const { adapterForOauthProvider } = await import('../providers/adapter/adapters.js')
    const adapter = adapterForOauthProvider(key)
    const fresh = await adapter.refresh(current)
    const merged = mergePreservedFields(current, fresh)
    this.update(ref, merged)
    return merged
  }

  async formatRequestApiKey(ref: string, credentials?: OAuthCredentials): Promise<string> {
    const store = this.readOrInit()
    const entry = store.credentials[ref]
    if (!entry) throw new Error(`OauthStore.formatRequestApiKey: ref not found: ${ref}`)
    const creds = credentials ?? this.get(ref)
    if (!creds) throw new Error(`OauthStore.formatRequestApiKey: cannot decrypt ref: ${ref}`)
    const key: OAuthProviderKey = entry.oauthProviderKey ?? 'openai-codex'
    const { adapterForOauthProvider } = await import('../providers/adapter/adapters.js')
    return adapterForOauthProvider(key).toRequestAuth({ mode: 'oauth', credentials: creds }).apiKey
  }

  delete(ref: string): void {
    if (ref === STORE_CORRUPT_REF) return
    const store = this.readOrInitWritable()
    if (ref in store.credentials) {
      delete store.credentials[ref]
      this.writeBack(store)
    }
  }

  private decryptEntry(entry: StoreEntry): OAuthCredentials | undefined {
    if ('corrupt' in entry && entry.corrupt) return undefined
    if ('plaintext' in entry) {
      return isValidCredentials(entry.plaintext) ? entry.plaintext : undefined
    }
    if (!('encrypted' in entry) || typeof entry.encrypted !== 'string') {
      return undefined
    }
    try {
      const json = safeStorage.decryptString(Buffer.from(entry.encrypted, 'base64'))
      const parsed: unknown = JSON.parse(json)
      return isValidCredentials(parsed) ? parsed : undefined
    } catch {
      return undefined
    }
  }

  private readOrInitWritable(): StoreShape {
    const store = this.readOrInit()
    if (this.health.status === 'corrupt') {
      // Recover by starting a fresh writable v2 store; prior corrupt blob
      // remains on disk until the next successful writeBack replaces it.
      this.cache = {
        _meta: { version: STORE_VERSION, encrypted: this.encryptionAvailable },
        credentials: {},
      }
      this.health = { status: 'ok' }
      return this.cache
    }
    return store
  }

  private readOrInit(): StoreShape {
    if (this.cache) return this.cache
    if (!existsSync(this.file)) {
      this.health = { status: 'ok' }
      this.cache = {
        _meta: { version: STORE_VERSION, encrypted: this.encryptionAvailable },
        credentials: {},
      }
      return this.cache
    }
    try {
      const raw = readFileSync(this.file, 'utf-8')
      const parsed = JSON.parse(raw) as {
        _meta?: { version?: number; encrypted?: boolean }
        credentials?: Record<string, unknown>
      }
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('oauth store root is not an object')
      }
      const credentials: Record<string, StoreEntry> = {}
      for (const [ref, entry] of Object.entries(parsed.credentials ?? {})) {
        credentials[ref] = normalizeEntry(ref, entry)
      }
      const version = parsed._meta?.version
      const needsDurableMigration = version !== STORE_VERSION
      this.cache = {
        _meta: { version: STORE_VERSION, encrypted: this.encryptionAvailable },
        credentials,
      }
      this.health = { status: 'ok' }
      if (needsDurableMigration) {
        this.writeBack(this.cache)
      }
      return this.cache
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.health = { status: 'corrupt', message }
      this.cache = {
        _meta: { version: STORE_VERSION, encrypted: this.encryptionAvailable },
        credentials: {},
      }
      return this.cache
    }
  }

  private writeBack(store: StoreShape): void {
    const dir = dirname(this.file)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    store._meta = { version: STORE_VERSION, encrypted: this.encryptionAvailable }
    writeFileSync(this.file, JSON.stringify(store, null, 2), 'utf-8')
    this.cache = store
    this.health = { status: 'ok' }
  }
}
