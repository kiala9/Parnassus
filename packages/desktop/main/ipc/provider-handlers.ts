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
import { fetchUpstreamModels } from '../providers/model-fetcher'
import { withReasoningEfforts } from '../providers/reasoning-efforts'
import { getModels } from '@earendil-works/pi-ai'

function broadcastProviderChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('event:provider-changed', undefined)
  }
}

function resolveApiKey(profile: ProviderProfile): string {
  if (profile.apiKeySource === 'env') {
    if (!profile.apiKeyEnv) return ''
    return process.env[profile.apiKeyEnv] ?? ''
  }
  return profile.apiKey
}

async function runConnectionTest(
  profile: ProviderProfile,
  forcedModelSlug?: string,
): Promise<ProviderTestResult> {
  // P5-7 Bug 2 fix: '***' is the redacted sentinel; never send it upstream.
  // Drafts re-built from list() carry '***' when the user hasn't retyped
  // the key. Resolve from the persisted store before testing.
  let resolved = profile
  if (profile.apiKeySource === 'manual' && profile.apiKey === '***') {
    const persisted = providerStore.listWithKeys().find((p) => p.id === profile.id)
    if (persisted) resolved = { ...profile, apiKey: persisted.apiKey }
  }
  const apiKey = resolveApiKey(resolved)
  // P5-7 Bug 3: prefer explicit slug; else first-enabled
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
  if (apiKey === '' && resolved.apiKeySource === 'env') {
    return {
      ok: false,
      latencyMs: 0,
      error: `env var \`${resolved.apiKeyEnv}\` 为空或未设置`,
    }
  }

  const profileWithKey: ProviderProfile = {
    ...resolved,
    apiKeySource: 'manual',
    apiKey,
  }
  const client = createClientFromProfile(profileWithKey)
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

export function wireProviderHandlers(): void {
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
      const out = providerStore.addModel(input.providerId, input.model)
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
      const result = await runConnectionTest(profile)
      providerStore.writeLastTest(profile.id, lastTestFromResult(result, modelTested))
      broadcastProviderChanged()
      return result
    },
  )

  ipcMain.handle(
    'provider:test-draft',
    async (_e, input: IpcRequest['provider:test-draft']): Promise<IpcResponse['provider:test-draft']> => {
      return runConnectionTest(input)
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
      return runConnectionTest(profile, input.modelSlug)
    },
  )

  ipcMain.handle('provider:test-all', async (): Promise<IpcResponse['provider:test-all']> => {
    const profiles = providerStore.listWithKeys().filter((p) => p.isEnabled)
    const out: Record<string, ProviderTestResult> = {}
    for (const p of profiles) {
      const modelTested = p.models.find((m) => m.enabled)?.slug
      const result = await runConnectionTest(p)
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
      // P5-5 follow-up: OAuth profiles can't HTTP-fetch /models with
      // an empty apiKey. Short-circuit to pi-ai's bundled catalog for
      // the preset's oauthProviderKey instead. No network call needed
      // — the catalog is what model-handle dispatches through anyway,
      // so it's authoritative for what actually works at runtime.
      const preset =
        profile.kind === 'preset' && profile.presetId
          ? PRESET_CATALOG.find((p) => p.id === profile.presetId)
          : undefined
      if (
        profile.useOauth &&
        profile.oauthTokenRef &&
        preset?.oauthProviderKey
      ) {
        const startedAt = Date.now()
        const codexSlugs = getModels(
          preset.oauthProviderKey as Parameters<typeof getModels>[0],
        ).map((m) => m.id)
        const existing = new Set(profile.models.map((m) => m.slug))
        return {
          ok: true,
          models: codexSlugs.map((slug) => ({
            slug,
            alreadyAdded: existing.has(slug),
          })),
          latencyMs: Date.now() - startedAt,
        }
      }

      const result = await fetchUpstreamModels(profile)
      if (!result.ok) {
        return { ok: false, error: result.error, latencyMs: result.latencyMs }
      }
      const existing = new Set(profile.models.map((m) => m.slug))
      return {
        ok: true,
        models: result.slugs.map((slug) => ({
          slug,
          alreadyAdded: existing.has(slug),
        })),
        latencyMs: result.latencyMs,
      }
    },
  )
}
