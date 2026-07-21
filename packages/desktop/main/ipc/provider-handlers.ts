import { BrowserWindow, ipcMain } from 'electron'
import type {
  IpcRequest,
  IpcResponse,
  ProviderProfile,
  ProviderTestResult,
} from '../../shared/ipc-contract'
import { providerStore } from '../providers/provider-store'
import { PRESET_CATALOG } from '../providers/preset-catalog'
import { createClientFromProfile } from '../providers/openai-like-provider-factory'
import { withReasoningEfforts } from '../providers/reasoning-efforts'
import type { OauthStore } from '../oauth/oauth-store'
import { resolveConnectionAuth } from '../providers/adapter/connection-auth'
import { adapterForProfile } from '../providers/adapter/registry'
import {
  MODEL_MANIFEST,
  listPinnedRegistrySlugs,
  piRegistryKeyForPreset,
} from '../providers/model-manifest'

/**
 * Stamp metadataStatus for provider:add-model.
 * Calls adapter.resolveModel (no credentials); upgrades to complete when the
 * slug is in the versioned manifest or pinned pi registry (no network).
 */
function metadataStatusForAddedModel(
  profile: ProviderProfile,
  modelSlug: string,
): 'complete' | 'partial' {
  const adapter = adapterForProfile(profile)
  const raw = adapter.resolveModel(profile, modelSlug)
  const providerId = profile.presetId ?? profile.id
  if (MODEL_MANIFEST.some((row) => row.provider === providerId && row.slug === modelSlug)) {
    return 'complete'
  }
  const isOauth =
    profile.authMode === 'oauth'
    || (profile.authMode !== 'api_key' && Boolean(profile.useOauth))
  const registryKey =
    (isOauth && adapter.oauthProviderId ? adapter.oauthProviderId : undefined)
    ?? piRegistryKeyForPreset(providerId)
    ?? providerId
  if (listPinnedRegistrySlugs(registryKey).includes(modelSlug)) {
    return 'complete'
  }
  return raw.metadataStatus
}

function broadcastProviderChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('event:provider-changed', undefined)
  }
}

async function runConnectionTest(
  profile: ProviderProfile,
  oauthStore: OauthStore | undefined,
  forcedModelSlug?: string,
): Promise<ProviderTestResult> {
  // P5-7 Bug 2 fix: '***' is the redacted sentinel; never send it upstream.
  let resolved = profile
  if (profile.apiKeySource === 'manual' && profile.apiKey === '***') {
    const persisted = providerStore.listWithKeys().find((p) => p.id === profile.id)
    if (persisted) resolved = { ...profile, apiKey: persisted.apiKey }
  }

  const targetModel = forcedModelSlug
    ? resolved.models.find((m) => m.slug === forcedModelSlug)
    : resolved.models.find((m) => m.enabled)
  if (!targetModel) {
    return {
      ok: false,
      latencyMs: 0,
      error: forcedModelSlug
        ? `model not found: ${forcedModelSlug}`
        : '该 provider 无 enabled model',
    }
  }

  let auth
  try {
    auth = resolveConnectionAuth(resolved, oauthStore)
  } catch (e) {
    return {
      ok: false,
      latencyMs: 0,
      error: e instanceof Error ? e.message : String(e),
    }
  }

  if (auth.apiKey === '' && resolved.apiKeySource === 'env' && resolved.authMode !== 'oauth') {
    return {
      ok: false,
      latencyMs: 0,
      error: `env var \`${resolved.apiKeyEnv}\` 为空或未设置`,
    }
  }

  // Ensure adapter.resolveModel is on the connection-test path (catalog metadata).
  try {
    adapterForProfile(resolved).resolveModel(resolved, targetModel.slug, auth)
  } catch (e) {
    return {
      ok: false,
      latencyMs: 0,
      error: e instanceof Error ? e.message : String(e),
    }
  }

  const profileWithKey: ProviderProfile = {
    ...resolved,
    apiKeySource: 'manual',
    apiKey: auth.apiKey,
  }
  const client = createClientFromProfile(profileWithKey, oauthStore)
  const startedAt = Date.now()
  try {
    const reply = await client.chat(
      [{ role: 'user', content: '.' }],
      {
        matched: true,
        provider: resolved.id,
        model: targetModel.slug,
        temperature: resolved.temperature,
        maxTokens: 1,
      },
    )
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      ...(typeof reply?.content === 'string' && reply.content.length > 0
        ? { modelEcho: targetModel.slug }
        : {}),
    }
  } catch (e) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: e instanceof Error ? e.message : String(e),
    }
  }
}

function lastTestFromResult(
  result: ProviderTestResult,
  modelTested?: string,
): NonNullable<ProviderProfile['lastTest']> {
  return {
    at: new Date().toISOString(),
    ok: result.ok,
    ...(result.latencyMs ? { latencyMs: result.latencyMs } : {}),
    ...(modelTested ? { modelTested } : {}),
    ...(result.error ? { error: result.error } : {}),
  }
}

export function wireProviderHandlers(deps: { oauthStore?: OauthStore } = {}): void {
  const oauthStore = deps.oauthStore
  ipcMain.handle('provider:list', async (): Promise<IpcResponse['provider:list']> => {
    // Enrich each model's reasoningEfforts from pi-ai's authoritative registry
    // (display-time; self-heals stored + imported models without a migration).
    return providerStore.list().map(withReasoningEfforts)
  })

  ipcMain.handle('provider:list-presets', async (): Promise<IpcResponse['provider:list-presets']> => {
    return [...PRESET_CATALOG]
  })

  ipcMain.handle(
    'provider:add',
    async (_e, input: IpcRequest['provider:add']): Promise<IpcResponse['provider:add']> => {
      const out = providerStore.add(input)
      broadcastProviderChanged()
      return out
    },
  )

  ipcMain.handle(
    'provider:update',
    async (_e, input: IpcRequest['provider:update']): Promise<IpcResponse['provider:update']> => {
      const out = providerStore.update(input.id, input.patch)
      broadcastProviderChanged()
      return out
    },
  )

  ipcMain.handle(
    'provider:remove',
    async (_e, input: IpcRequest['provider:remove']): Promise<IpcResponse['provider:remove']> => {
      providerStore.remove(input.id)
      broadcastProviderChanged()
    },
  )

  // @deprecated since P4-1 — remove after next audit
  ipcMain.handle('provider:set-active', async (_e, input: IpcRequest['provider:set-active']) => {
    providerStore.setEnabled(input.id, true)
    broadcastProviderChanged()
  })

  // @deprecated since P4-1 — remove after next audit
  ipcMain.handle('provider:get-active', async (): Promise<ProviderProfile | null> => {
    return providerStore.getActive()
  })

  ipcMain.handle(
    'provider:set-enabled',
    async (_e, input: IpcRequest['provider:set-enabled']): Promise<IpcResponse['provider:set-enabled']> => {
      providerStore.setEnabled(input.id, input.enabled)
      broadcastProviderChanged()
    },
  )

  ipcMain.handle(
    'provider:add-model',
    async (_e, input: IpcRequest['provider:add-model']): Promise<IpcResponse['provider:add-model']> => {
      // Persist decrypted profile → adapter.resolveModel (no credentials) →
      // stamp metadataStatus. No network.
      const profile = providerStore.listWithKeys().find((p) => p.id === input.providerId)
      if (!profile) {
        throw new Error(`ProviderStore.addModel: not found: ${input.providerId}`)
      }
      const model = {
        ...input.model,
        metadataStatus: metadataStatusForAddedModel(profile, input.model.slug),
      }
      const out = providerStore.addModel(input.providerId, model)
      broadcastProviderChanged()
      return out
    },
  )

  ipcMain.handle(
    'provider:update-model',
    async (_e, input: IpcRequest['provider:update-model']): Promise<IpcResponse['provider:update-model']> => {
      const out = providerStore.updateModel(input.providerId, input.slug, input.patch)
      broadcastProviderChanged()
      return out
    },
  )

  ipcMain.handle(
    'provider:remove-model',
    async (_e, input: IpcRequest['provider:remove-model']): Promise<IpcResponse['provider:remove-model']> => {
      const out = providerStore.removeModel(input.providerId, input.slug)
      broadcastProviderChanged()
      return out
    },
  )

  ipcMain.handle(
    'provider:test',
    async (_e, input: IpcRequest['provider:test']): Promise<IpcResponse['provider:test']> => {
      const profile = providerStore.listWithKeys().find((p) => p.id === input.providerId)
      if (!profile) {
        return { ok: false, latencyMs: 0, error: `provider not found: ${input.providerId}` }
      }
      const modelTested = profile.models.find((m) => m.enabled)?.slug
      const result = await runConnectionTest(profile, oauthStore)
      providerStore.writeLastTest(profile.id, lastTestFromResult(result, modelTested))
      broadcastProviderChanged()
      return result
    },
  )

  ipcMain.handle(
    'provider:test-draft',
    async (_e, input: IpcRequest['provider:test-draft']): Promise<IpcResponse['provider:test-draft']> => {
      return runConnectionTest(input, oauthStore)
    },
  )

  ipcMain.handle(
    'provider:test-model',
    async (
      _e,
      input: IpcRequest['provider:test-model'],
    ): Promise<IpcResponse['provider:test-model']> => {
      const profile = providerStore
        .listWithKeys()
        .find((p) => p.id === input.providerId)
      if (!profile) {
        return {
          ok: false,
          latencyMs: 0,
          error: `provider not found: ${input.providerId}`,
        }
      }
      return runConnectionTest(profile, oauthStore, input.modelSlug)
    },
  )

  ipcMain.handle('provider:test-all', async (): Promise<IpcResponse['provider:test-all']> => {
    const profiles = providerStore.listWithKeys().filter((p) => p.isEnabled)
    const out: Record<string, ProviderTestResult> = {}
    for (const p of profiles) {
      const modelTested = p.models.find((m) => m.enabled)?.slug
      const result = await runConnectionTest(p, oauthStore)
      providerStore.writeLastTest(p.id, lastTestFromResult(result, modelTested))
      out[p.id] = result
    }
    broadcastProviderChanged()
    return out
  })

  ipcMain.handle(
    'provider:fetch-models',
    async (
      _e,
      input: IpcRequest['provider:fetch-models'],
    ): Promise<IpcResponse['provider:fetch-models']> => {
      let profile: ProviderProfile | undefined
      if (input.kind === 'persisted') {
        profile = providerStore
          .listWithKeys()
          .find((p) => p.id === input.providerId)
        if (!profile) {
          return {
            ok: false,
            error: `provider not found: ${input.providerId}`,
            latencyMs: 0,
          }
        }
      } else {
        profile = input.profile
        if (
          profile.apiKeySource === 'manual'
          && profile.apiKey === '***'
        ) {
          const persisted = providerStore
            .listWithKeys()
            .find((p) => p.id === profile!.id)
          if (persisted) profile = { ...profile, apiKey: persisted.apiKey }
        }
        if (profile.apiKeySource === 'env' && profile.apiKeyEnv) {
          profile = { ...profile, apiKey: process.env[profile.apiKeyEnv] ?? '' }
        }
      }
      // P9 Task 1B: catalog via adapter + OAuth injection → typed CatalogResult.
      const startedAt = Date.now()
      try {
        const auth = resolveConnectionAuth(profile, oauthStore)
        const catalog = await adapterForProfile(profile).fetchCatalog(profile, auth)
        const existing = new Set(profile.models.map((m) => m.slug))
        const latencyMs = catalog.latencyMs ?? Date.now() - startedAt
        const models = catalog.models.map((d) => ({
          slug: d.slug,
          alreadyAdded: existing.has(d.slug),
        }))
        // Pass ModelDescriptor through unchanged (shared SSOT; keep modalities).
        const descriptors = [...catalog.models]
        if (catalog.status === 'failure') {
          return {
            ok: false,
            models,
            descriptors,
            status: catalog.status,
            ...(catalog.warnings ? { warnings: [...catalog.warnings] } : {}),
            errorCategory: catalog.errorCategory,
            error: catalog.error,
            latencyMs,
          }
        }
        if (catalog.status === 'fallback') {
          return {
            ok: true,
            models,
            descriptors,
            status: catalog.status,
            warnings: [...catalog.warnings],
            errorCategory: catalog.errorCategory,
            error: catalog.error,
            latencyMs,
          }
        }
        return {
          ok: true,
          models,
          descriptors,
          status: catalog.status,
          ...(catalog.warnings ? { warnings: [...catalog.warnings] } : {}),
          latencyMs,
        }
      } catch (e) {
        return {
          ok: false,
          status: 'failure',
          error: e instanceof Error ? e.message : String(e),
          errorCategory: 'protocol',
          latencyMs: Date.now() - startedAt,
        }
      }
    },
  )
}
