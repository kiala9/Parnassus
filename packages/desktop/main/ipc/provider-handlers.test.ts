import { describe, expect, it, vi, beforeEach, beforeAll } from 'vitest'
import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
import type { OauthStore } from '../oauth/oauth-store'

// Mock electron + providerStore at module load time
const mockHandlers = new Map<string, (...args: any[]) => any>()
const mockSentChannels: Array<{ channel: string; payload: any }> = []

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: any[]) => any) => {
      mockHandlers.set(channel, fn)
    },
  },
  BrowserWindow: { getAllWindows: () => [{ webContents: { send: (channel: string, payload: any) => { mockSentChannels.push({ channel, payload }) } } }] },
}))

vi.mock('../providers/provider-store', () => {
  const profiles: any[] = []
  return {
    providerStore: {
      list: () => profiles.map((p) => ({ ...p, apiKey: '***' })),
      listWithKeys: () => profiles,
      add: vi.fn((p: any) => { profiles.push(p); return { ...p, apiKey: '***' } }),
      update: vi.fn((id: string, patch: any) => {
        const i = profiles.findIndex((x) => x.id === id)
        profiles[i] = { ...profiles[i], ...patch }
        return { ...profiles[i], apiKey: '***' }
      }),
      remove: vi.fn((id: string) => {
        const i = profiles.findIndex((x) => x.id === id)
        if (i >= 0) profiles.splice(i, 1)
      }),
      setEnabled: vi.fn((id: string, enabled: boolean) => {
        const p = profiles.find((x) => x.id === id)
        if (p) p.isEnabled = enabled
      }),
      addModel: vi.fn((pid: string, m: any) => {
        const p = profiles.find((x) => x.id === pid)
        p.models.push(m)
        return { ...p, apiKey: '***' }
      }),
      updateModel: vi.fn((pid: string, slug: string, patch: any) => {
        const p = profiles.find((x) => x.id === pid)
        const mi = p.models.findIndex((m: any) => m.slug === slug)
        p.models[mi] = { ...p.models[mi], ...patch }
        return { ...p, apiKey: '***' }
      }),
      removeModel: vi.fn((pid: string, slug: string) => {
        const p = profiles.find((x) => x.id === pid)
        p.models = p.models.filter((m: any) => m.slug !== slug)
        return { ...p, apiKey: '***' }
      }),
      writeLastTest: vi.fn(),
      __reset: () => { profiles.length = 0 },
    },
  }
})

vi.mock('../providers/preset-catalog', () => ({
  PRESET_CATALOG: [
    { id: 'openai', label: 'OpenAI', baseURL: 'u', envVar: 'OPENAI_API_KEY', letter: 'O', tone: '#fff', defaultModels: [] },
  ],
}))

vi.mock('../providers/openai-like-provider-factory', () => ({
  createClientFromProfile: vi.fn(() => ({ chat: vi.fn(async () => ({ content: 'ok' })) })),
}))

vi.mock('../providers/native-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../providers/native-catalog')>()
  return {
    ...actual,
    fetchOpenaiLikeModels: vi.fn(async () => ({
      ok: true,
      slugs: ['gpt-5', 'gpt-5-mini'],
      latencyMs: 100,
    })),
    fetchAnthropicModels: vi.fn(async () => ({
      ok: true,
      slugs: ['claude-sonnet-4-6'],
      latencyMs: 100,
    })),
  }
})

beforeAll(async () => {
  try { await import('./provider-handlers') } catch {}
}, 120000)

beforeEach(() => {
  mockHandlers.clear()
  mockSentChannels.length = 0
  // re-register: import path triggers wireProviderHandlers()
  vi.resetModules()
})

async function wireFreshHandlers(oauthStore?: Pick<OauthStore, 'get' | 'refresh'>) {
  const mod = await import('./provider-handlers')
  mod.wireProviderHandlers(oauthStore ? { oauthStore: oauthStore as OauthStore } : {})
  return mockHandlers
}

function stubOauthStore(access = 'oauth-access-token'): Pick<OauthStore, 'get' | 'refresh'> {
  const creds: OAuthCredentials = {
    refresh: 'rt',
    access,
    expires: Date.now() + 60_000,
  }
  return {
    get: vi.fn(() => creds),
    refresh: vi.fn(async () => creds),
  }
}

describe('provider IPC handlers', () => {
  it('provider:list returns redacted list', async () => {
    const handlers = await wireFreshHandlers()
    // pre-seed via add channel
    const handler = handlers.get('provider:list')!
    const result = await handler({})
    expect(Array.isArray(result)).toBe(true)
    if (result.length > 0) expect(result[0].apiKey).toBe('***')
  })

  it('provider:list enriches reasoningEfforts from pi-ai for an imported bare model', async () => {
    const handlers = await wireFreshHandlers()
    // A model imported via "fetch models" carries no profile — #1 used to leave
    // it with no effort menu. Enrichment fills it from pi-ai's registry.
    await handlers.get('provider:add')!({}, {
      id: 'oa', label: 'OpenAI', kind: 'preset', presetId: 'openai', baseURL: 'u',
      apiKeySource: 'manual', apiKey: 'k',
      models: [{ slug: 'gpt-5', name: 'gpt-5', enabled: true }],
      temperature: 0.7, isEnabled: true,
    })
    const result = await handlers.get('provider:list')!({})
    const gpt5 = result.find((p: any) => p.id === 'oa').models[0]
    expect(gpt5.profile.reasoningEfforts).toEqual(['minimal', 'low', 'medium', 'high'])
  })

  it('provider:list-presets returns full PRESET_CATALOG', async () => {
    const handlers = await wireFreshHandlers()
    const handler = handlers.get('provider:list-presets')!
    const result = await handler({})
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('openai')
  })

  it('provider:add broadcasts event:provider-changed', async () => {
    const handlers = await wireFreshHandlers()
    const handler = handlers.get('provider:add')!
    await handler({}, {
      id: 'p1', label: 'P1', kind: 'custom', baseURL: 'u',
      apiKeySource: 'manual', apiKey: 'k', models: [],
      temperature: 0.7, isEnabled: false,
    })
    expect(mockSentChannels.some((m) => m.channel === 'event:provider-changed')).toBe(true)
  })

  it('provider:set-enabled toggles isEnabled + broadcasts', async () => {
    const handlers = await wireFreshHandlers()
    const addHandler = handlers.get('provider:add')!
    await addHandler({}, {
      id: 'p1', label: 'P1', kind: 'custom', baseURL: 'u', apiKeySource: 'manual',
      apiKey: 'k', models: [], temperature: 0.7, isEnabled: false,
    })
    mockSentChannels.length = 0
    const handler = handlers.get('provider:set-enabled')!
    await handler({}, { id: 'p1', enabled: true })
    expect(mockSentChannels.some((m) => m.channel === 'event:provider-changed')).toBe(true)
  })

  it('provider:test-draft does NOT call providerStore mutations', async () => {
    const handlers = await wireFreshHandlers()
    const { providerStore } = await import('../providers/provider-store')
    const writeSpy = providerStore.writeLastTest as any
    writeSpy.mockClear?.()
    const handler = handlers.get('provider:test-draft')!
    await handler({}, {
      id: 'draft', label: 'D', kind: 'custom', baseURL: 'u', apiKeySource: 'manual',
      apiKey: 'k', models: [{ slug: 'm', name: 'm', enabled: true }],
      temperature: 0.7, isEnabled: false,
    })
    expect(writeSpy).not.toHaveBeenCalled()
  })

  it('provider:test by-id writes lastTest', async () => {
    const handlers = await wireFreshHandlers()
    const { providerStore } = await import('../providers/provider-store')
    const writeSpy = providerStore.writeLastTest as any
    const addHandler = handlers.get('provider:add')!
    await addHandler({}, {
      id: 'p1', label: 'P', kind: 'custom', baseURL: 'u', apiKeySource: 'manual',
      apiKey: 'k', models: [{ slug: 'm', name: 'm', enabled: true }],
      temperature: 0.7, isEnabled: true,
    })
    writeSpy.mockClear?.()
    const handler = handlers.get('provider:test')!
    await handler({}, { providerId: 'p1' })
    expect(writeSpy).toHaveBeenCalled()
  })

  it('runConnectionTest uses explicit modelSlug when provided (Bug 3)', async () => {
    const handlers = await wireFreshHandlers()
    const addHandler = handlers.get('provider:add')!
    await addHandler({}, {
      id: 'p-bug3', label: 'P', kind: 'custom', baseURL: 'u', apiKeySource: 'manual',
      apiKey: 'k',
      models: [
        { slug: 'old-flash', name: 'Old', enabled: true },
        { slug: 'new-pro', name: 'New', enabled: true },
      ],
      temperature: 0.7, isEnabled: true,
    })
    const { createClientFromProfile } = await import('../providers/openai-like-provider-factory')
    const factory = createClientFromProfile as ReturnType<typeof vi.fn>
    const chatSpy = vi.fn(async () => ({ content: 'ok' }))
    factory.mockReturnValueOnce({ chat: chatSpy })

    const handler = handlers.get('provider:test-model')!
    await handler({}, { providerId: 'p-bug3', modelSlug: 'new-pro' })
    const route = (chatSpy.mock.calls[0] as unknown as [unknown, { model: string }])[1]
    expect(route.model).toBe('new-pro')
  })

  it('provider:test-model does NOT write lastTest (Bug 3 per-model safety)', async () => {
    const handlers = await wireFreshHandlers()
    const { providerStore } = await import('../providers/provider-store')
    const writeSpy = providerStore.writeLastTest as any
    const addHandler = handlers.get('provider:add')!
    await addHandler({}, {
      id: 'p-bug3-w', label: 'P', kind: 'custom', baseURL: 'u', apiKeySource: 'manual',
      apiKey: 'k', models: [{ slug: 'm1', name: 'm1', enabled: true }],
      temperature: 0.7, isEnabled: true,
    })
    writeSpy.mockClear?.()
    const handler = handlers.get('provider:test-model')!
    await handler({}, { providerId: 'p-bug3-w', modelSlug: 'm1' })
    expect(writeSpy).not.toHaveBeenCalled()
  })

  it('provider:test-model returns ok:false for unknown slug (Bug 3)', async () => {
    const handlers = await wireFreshHandlers()
    const addHandler = handlers.get('provider:add')!
    await addHandler({}, {
      id: 'p-bug3-n', label: 'P', kind: 'custom', baseURL: 'u', apiKeySource: 'manual',
      apiKey: 'k', models: [{ slug: 'm1', name: 'm1', enabled: true }],
      temperature: 0.7, isEnabled: true,
    })
    const handler = handlers.get('provider:test-model')!
    const result = await handler({}, { providerId: 'p-bug3-n', modelSlug: 'unknown' })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('not found')
  })

  it('provider:fetch-models persisted returns slug list with alreadyAdded flags', async () => {
    const handlers = await wireFreshHandlers()
    const addHandler = handlers.get('provider:add')!
    await addHandler({}, {
      id: 'p-fm-1', label: 'P', kind: 'custom', baseURL: 'u', apiKeySource: 'manual',
      apiKey: 'k', models: [{ slug: 'gpt-5', name: 'GPT-5', enabled: true }],
      temperature: 0.7, isEnabled: true,
    })
    const handler = handlers.get('provider:fetch-models')!
    const result = await handler({}, { kind: 'persisted', providerId: 'p-fm-1' })
    expect(result.ok).toBe(true)
    expect(result.status).toBe('live')
    expect(result.models).toEqual([
      { slug: 'gpt-5', alreadyAdded: true },
      { slug: 'gpt-5-mini', alreadyAdded: false },
    ])
    expect(result.descriptors?.map((d: { slug: string }) => d.slug)).toEqual([
      'gpt-5',
      'gpt-5-mini',
    ])
  })

  it('provider:fetch-models preserves modalities on descriptors (SSOT, no lossy projection)', async () => {
    const handlers = await wireFreshHandlers()
    await handlers.get('provider:add')!({}, {
      id: 'oa-mod',
      label: 'OpenAI',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: 'sk',
      models: [{ slug: 'gpt-5', name: 'GPT-5', enabled: true }],
      temperature: 0.7,
      isEnabled: true,
      authMode: 'api_key',
    })
    const { fetchOpenaiLikeModels } = await import('../providers/native-catalog')
    const spy = fetchOpenaiLikeModels as ReturnType<typeof vi.fn>
    spy.mockResolvedValueOnce({
      ok: true,
      slugs: ['gpt-5'],
      latencyMs: 1,
    })
    const result = await handlers.get('provider:fetch-models')!({}, {
      kind: 'persisted',
      providerId: 'oa-mod',
    })
    expect(result.ok).toBe(true)
    const gpt5 = result.descriptors?.find((d: { slug: string }) => d.slug === 'gpt-5')
    expect(gpt5?.modalities?.input).toEqual(expect.arrayContaining(['text', 'image']))
    expect(gpt5?.modalities?.output).toEqual(expect.arrayContaining(['text']))
  })

  it('provider:fetch-models draft resolves *** apiKey from persisted', async () => {
    const handlers = await wireFreshHandlers()
    const addHandler = handlers.get('provider:add')!
    await addHandler({}, {
      id: 'p-fm-2', label: 'P', kind: 'custom', baseURL: 'u', apiKeySource: 'manual',
      apiKey: 'real-fm-key', models: [], temperature: 0.7, isEnabled: true,
    })
    const { fetchOpenaiLikeModels } = await import('../providers/native-catalog')
    const fetcherSpy = fetchOpenaiLikeModels as ReturnType<typeof vi.fn>
    fetcherSpy.mockClear?.()
    const handler = handlers.get('provider:fetch-models')!
    await handler({}, {
      kind: 'draft',
      profile: {
        id: 'p-fm-2', label: 'P', kind: 'custom', baseURL: 'u', apiKeySource: 'manual',
        apiKey: '***', models: [], temperature: 0.7, isEnabled: true,
      },
    })
    const passed = (fetcherSpy.mock.calls[0] as unknown as [{ apiKey: string }])[0]
    expect(passed.apiKey).toBe('real-fm-key')
  })

  it('provider:fetch-models returns ok:false on persisted lookup miss', async () => {
    const handlers = await wireFreshHandlers()
    const handler = handlers.get('provider:fetch-models')!
    const result = await handler({}, { kind: 'persisted', providerId: 'missing-xyz' })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('not found')
  })

  it('provider:fetch-models propagates live failure as failure/fallback with category', async () => {
    const handlers = await wireFreshHandlers()
    const addHandler = handlers.get('provider:add')!
    await addHandler({}, {
      id: 'p-fm-err', label: 'P', kind: 'custom', baseURL: 'u', apiKeySource: 'manual',
      apiKey: 'k', models: [], temperature: 0.7, isEnabled: true,
    })
    const { fetchOpenaiLikeModels } = await import('../providers/native-catalog')
    const fetcherSpy = fetchOpenaiLikeModels as ReturnType<typeof vi.fn>
    fetcherSpy.mockResolvedValueOnce({
      ok: false,
      error: 'HTTP 401: no',
      errorCategory: 'auth',
      latencyMs: 50,
    })
    const handler = handlers.get('provider:fetch-models')!
    const result = await handler({}, { kind: 'persisted', providerId: 'p-fm-err' })
    // Custom id has no manifest rows → failure (not silent live success).
    expect(result.ok).toBe(false)
    expect(result.status).toBe('failure')
    expect(result.errorCategory).toBe('auth')
    expect(result.error).toContain('401')
  })

  it('provider:test-draft resolves apiKey *** from persisted store (Bug 2)', async () => {
    const handlers = await wireFreshHandlers()
    const addHandler = handlers.get('provider:add')!
    await addHandler({}, {
      id: 'p-bug2', label: 'P', kind: 'custom', baseURL: 'u', apiKeySource: 'manual',
      apiKey: 'real-key-bug2', models: [{ slug: 'm', name: 'm', enabled: true }],
      temperature: 0.7, isEnabled: true,
    })
    const { createClientFromProfile } = await import('../providers/openai-like-provider-factory')
    const factorySpy = createClientFromProfile as ReturnType<typeof vi.fn>
    factorySpy.mockClear?.()

    const handler = handlers.get('provider:test-draft')!
    await handler({}, {
      id: 'p-bug2', label: 'P', kind: 'custom', baseURL: 'u', apiKeySource: 'manual',
      apiKey: '***', models: [{ slug: 'm', name: 'm', enabled: true }],
      temperature: 0.7, isEnabled: true,
    })
    const passedProfile = (factorySpy.mock.calls.at(-1) as unknown as [{ apiKey: string }])[0]
    expect(passedProfile.apiKey).toBe('real-key-bug2')
  })

  it('provider:test injects OAuth auth through adapter + injected OauthStore', async () => {
    const oauthStore = stubOauthStore('oauth-access-token')
    const handlers = await wireFreshHandlers(oauthStore)
    const addHandler = handlers.get('provider:add')!
    await addHandler({}, {
      id: 'oa-oauth',
      label: 'OpenAI',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: '',
      models: [{ slug: 'gpt-5', name: 'GPT-5', enabled: true }],
      temperature: 0.7,
      isEnabled: true,
      authMode: 'oauth',
      useOauth: true,
      oauthTokenRef: 'ref-oauth-1',
      activeOauthAccountRef: 'ref-oauth-1',
    })
    const { createClientFromProfile } = await import('../providers/openai-like-provider-factory')
    const factorySpy = createClientFromProfile as ReturnType<typeof vi.fn>
    factorySpy.mockClear?.()

    await handlers.get('provider:test')!({}, { providerId: 'oa-oauth' })
    expect(oauthStore.get).toHaveBeenCalledWith('ref-oauth-1')
    const passed = factorySpy.mock.calls.at(-1)?.[0] as { apiKey: string }
    expect(passed.apiKey).toBe('oauth-access-token')
    expect(factorySpy.mock.calls.at(-1)?.[1]).toBeTruthy()
  })

  it('provider:test-model uses the same adapter/OauthStore auth path', async () => {
    const oauthStore = stubOauthStore('model-test-token')
    const handlers = await wireFreshHandlers(oauthStore)
    await handlers.get('provider:add')!({}, {
      id: 'oa-oauth-2',
      label: 'OpenAI',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: '',
      models: [
        { slug: 'gpt-5', name: 'GPT-5', enabled: true },
        { slug: 'gpt-5-mini', name: 'GPT-5 mini', enabled: true },
      ],
      temperature: 0.7,
      isEnabled: true,
      authMode: 'oauth',
      useOauth: true,
      oauthTokenRef: 'ref-oauth-2',
      activeOauthAccountRef: 'ref-oauth-2',
    })
    const { createClientFromProfile } = await import('../providers/openai-like-provider-factory')
    const factorySpy = createClientFromProfile as ReturnType<typeof vi.fn>
    factorySpy.mockClear?.()

    await handlers.get('provider:test-model')!({}, {
      providerId: 'oa-oauth-2',
      modelSlug: 'gpt-5-mini',
    })
    expect(oauthStore.get).toHaveBeenCalledWith('ref-oauth-2')
    const passed = factorySpy.mock.calls.at(-1)?.[0] as { apiKey: string }
    expect(passed.apiKey).toBe('model-test-token')
  })

  it('provider:fetch-models OAuth path uses injected store → adapter.toRequestAuth → fetchCatalog', async () => {
    const oauthStore = stubOauthStore('catalog-token')
    const remoteFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({
        models: [
          {
            slug: 'gpt-5.6-sol',
            display_name: 'GPT-5.6 Sol',
            visibility: 'list',
            supported_reasoning_levels: [{ effort: 'medium', description: 'Medium' }],
          },
          {
            slug: 'gpt-5.1',
            display_name: 'GPT-5.1',
            visibility: 'list',
            supported_reasoning_levels: [],
          },
        ],
      }), { status: 200 }),
    )
    const handlers = await wireFreshHandlers(oauthStore)
    await handlers.get('provider:add')!({}, {
      id: 'oa-oauth-3',
      label: 'OpenAI',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: '',
      models: [{ slug: 'gpt-5', name: 'GPT-5', enabled: true }],
      temperature: 0.7,
      isEnabled: true,
      authMode: 'oauth',
      useOauth: true,
      oauthTokenRef: 'ref-oauth-3',
      activeOauthAccountRef: 'ref-oauth-3',
    })
    const { fetchOpenaiLikeModels } = await import('../providers/native-catalog')
    const fetcherSpy = fetchOpenaiLikeModels as ReturnType<typeof vi.fn>
    fetcherSpy.mockClear?.()

    const result = await handlers.get('provider:fetch-models')!({}, {
      kind: 'persisted',
      providerId: 'oa-oauth-3',
    })
    remoteFetch.mockRestore()
    expect(oauthStore.get).toHaveBeenCalledWith('ref-oauth-3')
    // OAuth catalog is account-aware; generic Platform /models remains unused.
    expect(fetcherSpy).not.toHaveBeenCalled()
    expect(result.ok).toBe(true)
    expect(result.status).toBe('live')
    expect(result.models?.map((m: { slug: string }) => m.slug)).toEqual(['gpt-5.6-sol'])
    expect(result.descriptors?.every((d: { source: string }) => d.source === 'live')).toBe(
      true,
    )
  })

  it('provider:add-model stamps metadataStatus complete for known manifest slug and preserves user fields', async () => {
    const handlers = await wireFreshHandlers()
    await handlers.get('provider:add')!({}, {
      id: 'oa-meta-complete',
      label: 'OpenAI',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: 'sk-meta',
      models: [],
      temperature: 0.7,
      isEnabled: true,
      authMode: 'api_key',
    })
    const { providerStore } = await import('../providers/provider-store')
    const addSpy = providerStore.addModel as ReturnType<typeof vi.fn>
    addSpy.mockClear()

    const out = await handlers.get('provider:add-model')!({}, {
      providerId: 'oa-meta-complete',
      model: {
        slug: 'gpt-5',
        name: 'GPT-5 Custom',
        enabled: true,
        capabilities: ['推理', '工具'],
        profile: { contextTokens: 400000 },
      },
    })

    expect(addSpy).toHaveBeenCalledWith(
      'oa-meta-complete',
      expect.objectContaining({
        slug: 'gpt-5',
        name: 'GPT-5 Custom',
        enabled: true,
        capabilities: ['推理', '工具'],
        profile: { contextTokens: 400000 },
        metadataStatus: 'complete',
      }),
    )
    const stored = out.models.find((m: { slug: string }) => m.slug === 'gpt-5')
    expect(stored?.metadataStatus).toBe('complete')
    expect(stored?.name).toBe('GPT-5 Custom')

    const listed = await handlers.get('provider:list')!()
    const fromList = listed
      .find((p: { id: string }) => p.id === 'oa-meta-complete')
      ?.models.find((m: { slug: string }) => m.slug === 'gpt-5')
    expect(fromList?.metadataStatus).toBe('complete')
  })

  it('provider:add-model preserves explicit metadataStatus partial on known manifest slug', async () => {
    const handlers = await wireFreshHandlers()
    await handlers.get('provider:add')!({}, {
      id: 'oa-meta-explicit-partial',
      label: 'OpenAI',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: 'sk-meta-explicit',
      models: [],
      temperature: 0.7,
      isEnabled: true,
      authMode: 'api_key',
    })
    const { providerStore } = await import('../providers/provider-store')
    const addSpy = providerStore.addModel as ReturnType<typeof vi.fn>
    addSpy.mockClear()

    const out = await handlers.get('provider:add-model')!({}, {
      providerId: 'oa-meta-explicit-partial',
      model: {
        slug: 'gpt-5',
        name: 'GPT-5 Live Partial',
        enabled: true,
        metadataStatus: 'partial',
      },
    })

    expect(addSpy).toHaveBeenCalledWith(
      'oa-meta-explicit-partial',
      expect.objectContaining({
        slug: 'gpt-5',
        name: 'GPT-5 Live Partial',
        enabled: true,
        metadataStatus: 'partial',
      }),
    )
    const stored = out.models.find((m: { slug: string }) => m.slug === 'gpt-5')
    expect(stored?.metadataStatus).toBe('partial')

    const listed = await handlers.get('provider:list')!()
    const fromList = listed
      .find((p: { id: string }) => p.id === 'oa-meta-explicit-partial')
      ?.models.find((m: { slug: string }) => m.slug === 'gpt-5')
    expect(fromList?.metadataStatus).toBe('partial')
  })

  it('provider:add-model stamps metadataStatus partial for unknown live slug', async () => {
    const handlers = await wireFreshHandlers()
    await handlers.get('provider:add')!({}, {
      id: 'oa-meta-partial',
      label: 'OpenAI',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: 'sk-meta-2',
      models: [],
      temperature: 0.7,
      isEnabled: true,
      authMode: 'api_key',
    })
    const { providerStore } = await import('../providers/provider-store')
    const addSpy = providerStore.addModel as ReturnType<typeof vi.fn>
    addSpy.mockClear()

    const out = await handlers.get('provider:add-model')!({}, {
      providerId: 'oa-meta-partial',
      model: {
        slug: 'totally-unknown-live-xyz',
        name: 'Unknown Live',
        enabled: true,
      },
    })

    expect(addSpy).toHaveBeenCalledWith(
      'oa-meta-partial',
      expect.objectContaining({
        slug: 'totally-unknown-live-xyz',
        name: 'Unknown Live',
        enabled: true,
        metadataStatus: 'partial',
      }),
    )
    const stored = out.models.find(
      (m: { slug: string }) => m.slug === 'totally-unknown-live-xyz',
    )
    expect(stored?.metadataStatus).toBe('partial')

    const listed = await handlers.get('provider:list')!()
    const fromList = listed
      .find((p: { id: string }) => p.id === 'oa-meta-partial')
      ?.models.find((m: { slug: string }) => m.slug === 'totally-unknown-live-xyz')
    expect(fromList?.metadataStatus).toBe('partial')
  })

  it('provider:add-model missing provider throws like ProviderStore.addModel', async () => {
    const handlers = await wireFreshHandlers()
    await expect(
      handlers.get('provider:add-model')!({}, {
        providerId: 'does-not-exist',
        model: { slug: 'gpt-5', name: 'GPT-5', enabled: true },
      }),
    ).rejects.toThrow(/ProviderStore\.addModel: not found: does-not-exist/)
  })
})
