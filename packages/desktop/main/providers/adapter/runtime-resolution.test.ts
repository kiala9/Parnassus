/**
 * F2 regression lock — resolveRuntimeModel / SingleProfileStore / injected
 * RuntimeModelResolution (SSOT: @muses/writing-core).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeModelResolution } from '@muses/writing-core'
import type { ProviderProfile } from '../../../shared/ipc-contract'
import type { OauthStore } from '../../oauth/oauth-store'
import type { ProviderAdapter } from './types'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/parnassus-fake-home' },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(`E:${s}`, 'utf-8'),
    decryptString: (buf: Buffer) => buf.toString('utf-8').replace(/^E:/, ''),
  },
}))

vi.mock('electron-store', () => {
  class MockStore {
    get() {
      return undefined
    }
    set() {}
  }
  return { default: MockStore }
})

vi.mock('../provider-store', () => ({
  providerStore: {
    getActive: vi.fn(() => null),
    listWithKeys: vi.fn(() => []),
  },
}))

// Import after mocks — pipeline-host pulls provider-store / electron-store.
const { ProviderStoreAdapter } = await import('../../pipeline-host')
const registry = await import('./registry')

type ResolveRuntimeModel = (
  providerId: string,
  modelSlug: string,
  opts?: { readonly oauthStore?: Pick<OauthStore, 'get' | 'refresh'> },
) => RuntimeModelResolution | undefined

type StoreWithResolve = {
  resolveRuntimeModel: ResolveRuntimeModel
}

function asResolving(store: InstanceType<typeof ProviderStoreAdapter>): StoreWithResolve {
  return store as unknown as StoreWithResolve
}

function baseProfile(
  overrides: Partial<ProviderProfile> & Pick<ProviderProfile, 'id' | 'presetId'>,
): ProviderProfile {
  return {
    label: overrides.label ?? overrides.id,
    kind: 'preset',
    baseURL: overrides.baseURL ?? 'https://example.test/v1',
    apiKeySource: 'manual',
    apiKey: overrides.apiKey ?? '',
    models: overrides.models ?? [
      { slug: 'model-a', name: 'Model A', enabled: true, capabilities: [] },
    ],
    temperature: 0.7,
    maxTokens: 4096,
    isEnabled: true,
    ...overrides,
  }
}

describe('ProviderStoreAdapter / SingleProfileStore resolveRuntimeModel (F2)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('SingleProfileStore.resolveRuntimeModel matches ProviderStoreAdapter for API-key xAI', async () => {
    const { createClientFromProfile } = await import('../openai-like-provider-factory')
    // Force module to expose store via chat path — exercise resolveRuntimeModel on
    // the SingleProfileStore constructed inside createClientFromProfile by
    // importing the class once exported.
    const mod = await import('../openai-like-provider-factory')
    const SingleProfileStore = (mod as {
      SingleProfileStore?: new (
        profile: ProviderProfile,
        oauthStore?: Pick<OauthStore, 'get' | 'refresh'>,
      ) => StoreWithResolve
    }).SingleProfileStore
    expect(SingleProfileStore).toBeTypeOf('function')
    const profile = baseProfile({
      id: 'xai-sps',
      presetId: 'xai',
      baseURL: 'https://api.x.ai/v1',
      apiKey: 'xai-sps-key',
      authMode: 'api_key',
      models: [
        { slug: 'grok-unknown-live', name: 'Grok Live', enabled: true, capabilities: [] },
      ],
    })
    const store = new SingleProfileStore!(profile)
    expect(typeof store.resolveRuntimeModel).toBe('function')
    const resolution = store.resolveRuntimeModel('xai-sps', 'grok-unknown-live')!
    expect(resolution.api)!.toBe('openai-responses')
    expect(resolution.auth.apiKey).toBe('xai-sps-key')
    // createClientFromProfile must keep constructing a resolving store.
    expect(createClientFromProfile).toBeTypeOf('function')
  })

  it('carries live Anthropic adaptive metadata and native effort levels into runtime resolution', async () => {
    const { SingleProfileStore } = await import('../openai-like-provider-factory')
    const profile = baseProfile({
      id: 'anthropic-live',
      presetId: 'anthropic',
      baseURL: 'https://api.anthropic.com',
      apiKey: 'sk-ant-test',
      authMode: 'api_key',
      models: [{
        slug: 'claude-opus-5',
        name: 'Claude Opus 5',
        enabled: true,
        capabilities: ['推理', '自适应'],
        metadataStatus: 'complete',
        profile: {
          contextTokens: 1000000,
          maxOutputTokens: 128000,
          reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
          adaptiveThinking: true,
          inputModalities: ['text', 'image', 'pdf'],
          outputModalities: ['text'],
        },
      }],
    })
    const store = new SingleProfileStore(profile)
    const resolution = store.resolveRuntimeModel(
      'anthropic-live',
      'claude-opus-5',
    )!

    expect(resolution).toMatchObject({
      api: 'anthropic-messages',
      contextWindow: 1000000,
      maxOutput: 128000,
      reasoning: true,
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      adaptiveThinking: true,
      metadataStatus: 'complete',
    })
  })

  it('antigravity OAuth: auth.apiKey is JSON {token,projectId} and api is google-gemini-cli', () => {
    const profile = baseProfile({
      id: 'ag-1',
      presetId: 'antigravity',
      baseURL: 'https://cloudcode-pa.googleapis.com',
      authMode: 'oauth',
      activeOauthAccountRef: 'ref-ag',
      useOauth: true,
      oauthTokenRef: 'ref-ag',
      models: [
        { slug: 'gemini-cli-live', name: 'Gemini CLI', enabled: true, capabilities: [] },
      ],
    })
    const oauthStore: Pick<OauthStore, 'get' | 'refresh'> = {
      get: vi.fn(() => ({
        refresh: 'ag-r',
        access: 'ag-access-token',
        expires: Date.now() + 3600_000,
        projectId: 'rising-fact-p41fc',
      })),
      refresh: vi.fn(),
    }
    const store = asResolving(
      new ProviderStoreAdapter({
        listWithKeys: () => [profile],
        getActive: () => profile,
      }),
    )

    expect(typeof store.resolveRuntimeModel).toBe('function')
    const resolution = store.resolveRuntimeModel('ag-1', 'gemini-cli-live', { oauthStore })!
    expect(resolution.api)!.toBe('google-gemini-cli')
    expect(JSON.parse(resolution.auth.apiKey)).toEqual({
      token: 'ag-access-token',
      projectId: 'rising-fact-p41fc',
    })
    expect(resolution.auth.baseUrl).toBe(
      'https://daily-cloudcode-pa.googleapis.com',
    )
  })

  it('openai OAuth unknown slug: metadataStatus partial, api openai-codex-responses (codex remap)', () => {
    const profile = baseProfile({
      id: 'oa-1',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      authMode: 'oauth',
      activeOauthAccountRef: 'ref-oa',
      useOauth: true,
      oauthTokenRef: 'ref-oa',
      // Entry exists in profile — must NOT imply complete/manifest.
      models: [
        {
          slug: 'not-a-real-codex-model',
          name: 'Unknown Live',
          enabled: true,
          capabilities: [],
        },
      ],
    })
    const oauthStore: Pick<OauthStore, 'get' | 'refresh'> = {
      get: vi.fn(() => ({
        refresh: 'cx-r',
        access: 'cx-access',
        expires: Date.now() + 3600_000,
      })),
      refresh: vi.fn(),
    }
    const store = asResolving(
      new ProviderStoreAdapter({
        listWithKeys: () => [profile],
        getActive: () => profile,
      }),
    )

    const resolution = store.resolveRuntimeModel(
      'oa-1',
      'not-a-real-codex-model',
      { oauthStore },
    )!
    expect(resolution.metadataStatus).toBe('partial')
    expect(resolution.source).toBe('live')
    expect(resolution.api).toBe('openai-codex-responses')
    expect(resolution.oauth).toEqual({
      providerKey: 'openai-codex',
      tokenRef: 'ref-oa',
    })
    // Partial/unknown slug must still carry ChatGPT backend — never Platform API.
    expect(resolution.auth.baseUrl).toBe('https://chatgpt.com/backend-api')
    expect(resolution.auth.baseUrl).not.toBe(profile.baseURL)
    // Formatter lock: OAuth resolution must expose adapter.formatRequestAuth.
    expect(typeof resolution.formatRequestAuth).toBe('function')
    const reformatted = resolution.formatRequestAuth!({
      refresh: 'cx-r',
      access: 'fresh-after-401',
      expires: Date.now() + 3600_000,
    })
    expect(reformatted.apiKey).toBe('fresh-after-401')
    expect(reformatted.baseUrl).toBe('https://chatgpt.com/backend-api')
  })

  it('OpenAI OAuth live metadata survives a pinned-registry miss', () => {
    const profile = baseProfile({
      id: 'oa-live',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      authMode: 'oauth',
      activeOauthAccountRef: 'ref-live',
      useOauth: true,
      oauthTokenRef: 'ref-live',
      models: [
        {
          slug: 'gpt-5.6-sol',
          name: 'GPT-5.6 Sol',
          enabled: true,
          capabilities: ['CTX:272K', '推理', '工具', '视觉'],
          profile: {
            contextTokens: 272_000,
            reasoningEfforts: ['low', 'medium', 'max'],
            inputModalities: ['text', 'image'],
            outputModalities: ['text'],
          },
          metadataStatus: 'complete',
        },
      ],
    })
    const oauthStore: Pick<OauthStore, 'get' | 'refresh'> = {
      get: vi.fn(() => ({
        refresh: 'live-r',
        access: 'live-access',
        expires: Date.now() + 3600_000,
      })),
      refresh: vi.fn(),
    }
    const store = asResolving(
      new ProviderStoreAdapter({
        listWithKeys: () => [profile],
        getActive: () => profile,
      }),
    )

    const resolution = store.resolveRuntimeModel('oa-live', 'gpt-5.6-sol', {
      oauthStore,
    })!
    expect(resolution).toMatchObject({
      api: 'openai-codex-responses',
      metadataStatus: 'complete',
      displayName: 'GPT-5.6 Sol',
      contextWindow: 272_000,
      reasoning: true,
    })
  })

  it('API-key OpenAI unknown slug: openai-responses NOT openai-codex-responses (#94463)', () => {
    const profile = baseProfile({
      id: 'oa-apikey',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKey: 'sk-live',
      authMode: 'api_key',
      models: [
        {
          slug: 'not-a-real-openai-model',
          name: 'Unknown Live',
          enabled: true,
          capabilities: [],
        },
      ],
    })
    const store = asResolving(
      new ProviderStoreAdapter({
        listWithKeys: () => [profile],
        getActive: () => profile,
      }),
    )
    const resolution = store.resolveRuntimeModel('oa-apikey', 'not-a-real-openai-model')!
    expect(resolution.metadataStatus)!.toBe('partial')
    expect(resolution.source).toBe('live')
    expect(resolution.api).toBe('openai-responses')
    expect(resolution.api).not.toBe('openai-codex-responses')
    expect(resolution.provider).not.toBe('openai-codex')
    expect(resolution.oauth).toBeUndefined()
    expect(resolution.formatRequestAuth).toBeUndefined()
    expect(resolution.auth.apiKey).toBe('sk-live')
  })

  it('API-key xAI: api openai-responses via injected resolution', () => {
    const profile = baseProfile({
      id: 'xai-1',
      presetId: 'xai',
      baseURL: 'https://api.x.ai/v1',
      apiKey: 'xai-manual-key',
      authMode: 'api_key',
      models: [
        { slug: 'grok-unknown-live', name: 'Grok Live', enabled: true, capabilities: [] },
      ],
    })
    const store = asResolving(
      new ProviderStoreAdapter({
        listWithKeys: () => [profile],
        getActive: () => profile,
      }),
    )

    expect(typeof store.resolveRuntimeModel).toBe('function')
    const resolution = store.resolveRuntimeModel('xai-1', 'grok-unknown-live')!
    expect(resolution.api)!.toBe('openai-responses')
    expect(resolution.auth.apiKey).toBe('xai-manual-key')
  })

  it.each([
    ['grok-4.20-multi-agent', 1000000],
    ['grok-4.5', 500000],
  ] as const)(
    'API-key xAI manifest model %s stays complete and reasoning-capable at runtime',
    (modelSlug, contextWindow) => {
      const profile = baseProfile({
        id: 'xai-priority',
        presetId: 'xai',
        baseURL: 'https://api.x.ai/v1',
        apiKey: 'xai-priority-key',
        authMode: 'api_key',
        models: [
          { slug: modelSlug, name: modelSlug, enabled: true, capabilities: [] },
        ],
      })
      const store = asResolving(
        new ProviderStoreAdapter({
          listWithKeys: () => [profile],
          getActive: () => profile,
        }),
      )

      const resolution = store.resolveRuntimeModel('xai-priority', modelSlug)!
      expect(resolution).toMatchObject({
        api: 'openai-responses',
        provider: 'xai',
        transport: 'openai-responses',
        metadataStatus: 'complete',
        source: 'manifest',
        reasoning: true,
        contextWindow,
        auth: {
          apiKey: 'xai-priority-key',
          baseUrl: 'https://api.x.ai/v1',
        },
      })
    },
  )

  it('e2e: unknown OpenAI OAuth slug stays partial/live through SingleProfileStore + getModelHandle', async () => {
    const profile = baseProfile({
      id: 'oa-e2e',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      authMode: 'oauth',
      activeOauthAccountRef: 'ref-e2e',
      useOauth: true,
      oauthTokenRef: 'ref-e2e',
      models: [
        {
          slug: 'not-a-real-codex-model',
          name: 'Unknown',
          enabled: true,
          capabilities: [],
        },
      ],
    })
    const oauthStore: Pick<OauthStore, 'get' | 'refresh'> = {
      get: vi.fn(() => ({
        refresh: 'r',
        access: 'tok',
        expires: Date.now() + 3600_000,
      })),
      refresh: vi.fn(),
    }
    const { SingleProfileStore } = await import('../openai-like-provider-factory')
    const store = new SingleProfileStore(profile, oauthStore as OauthStore)
    const resolution = store.resolveRuntimeModel('oa-e2e', 'not-a-real-codex-model')!
    expect(resolution.metadataStatus)!.toBe('partial')!
    expect(resolution.source).toBe('live')
    expect(resolution.api).toBe('openai-codex-responses')

    const { getModelHandle } = await import('@muses/writing-core')
    const handle = getModelHandle(
      {
        id: profile.id,
        kind: 'preset',
        presetId: 'openai',
        baseURL: profile.baseURL,
        apiKeySource: 'manual',
        apiKey: '',
        authMode: 'oauth',
        activeOauthAccountRef: 'ref-e2e',
      },
      'not-a-real-codex-model',
      (id) => (id === 'openai' ? { id: 'openai', oauthProviderKey: 'openai-codex' } : undefined),
      oauthStore as OauthStore,
      resolution,
    )
    expect(handle.metadataStatus).toBe('partial')
    expect(handle.oauth).toEqual({ providerKey: 'openai-codex', tokenRef: 'ref-e2e' })
    expect(handle.apiKey).toBe('tok')
    expect(handle.api).toBe('openai-codex-responses')
    // Proves partial OAuth path no longer inherits profile.baseURL (404 regression).
    expect(resolution.auth.baseUrl).toBe('https://chatgpt.com/backend-api')
    expect((handle.model as { baseUrl?: string }).baseUrl).toBe(
      'https://chatgpt.com/backend-api',
    )
    expect((handle.model as { baseUrl?: string }).baseUrl).not.toBe(profile.baseURL)
  })

  it('headers/baseUrl from toRequestAuth appear on resolution.auth when adapter provides them', () => {
    const toRequestAuth = vi.fn(() => ({
      apiKey: 'injected-key',
      headers: { 'X-Custom-Auth': 'yes' },
      baseUrl: 'https://injected.example/v1',
    }))
    const mockAdapter: ProviderAdapter = {
      presetId: 'openai',
      authModes: ['api_key', 'oauth'],
      oauthProviderId: 'openai-codex',
      transport: 'openai-responses',
      toRequestAuth,
      resolveModel: () => ({
        provider: 'openai',
        slug: 'gpt-live',
        displayName: 'GPT Live',
        transport: 'openai-responses',
        metadataStatus: 'partial',
        source: 'live',
      }),
      login: vi.fn(),
      refresh: vi.fn(),
      fetchCatalog: vi.fn(),
    }
    vi.spyOn(registry, 'adapterForProfile').mockReturnValue(mockAdapter)

    const profile = baseProfile({
      id: 'oa-hdr',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKey: 'sk-ignored',
      authMode: 'api_key',
      models: [{ slug: 'gpt-live', name: 'GPT Live', enabled: true, capabilities: [] }],
    })
    const store = asResolving(
      new ProviderStoreAdapter({
        listWithKeys: () => [profile],
        getActive: () => profile,
      }),
    )

    expect(typeof store.resolveRuntimeModel).toBe('function')
    const resolution = store.resolveRuntimeModel('oa-hdr', 'gpt-live')!
    expect(toRequestAuth)!.toHaveBeenCalled()
    expect(resolution.auth.apiKey).toBe('injected-key')
    expect(resolution.auth.headers).toEqual({ 'X-Custom-Auth': 'yes' })
    expect(resolution.auth.baseUrl).toBe('https://injected.example/v1')
  })
})
