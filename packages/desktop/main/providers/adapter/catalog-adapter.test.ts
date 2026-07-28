import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProviderProfile } from '../../../shared/ipc-contract'
import {
  createAnthropicAdapter,
  createAntigravityAdapter,
  createOpenaiAdapter,
  createXaiAdapter,
  resolveUnknownLiveModel,
} from './adapters'

afterEach(() => {
  vi.restoreAllMocks()
})

function openaiApiKeyProfile(over: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    id: 'oa-1',
    label: 'OpenAI',
    kind: 'preset',
    presetId: 'openai',
    baseURL: 'https://api.openai.com/v1',
    apiKeySource: 'manual',
    apiKey: 'sk-test',
    models: [{ slug: 'gpt-5', name: 'GPT-5', enabled: true }],
    temperature: 0.7,
    isEnabled: true,
    authMode: 'api_key',
    ...over,
  }
}

describe('adapter fetchCatalog Task 1B paths', () => {
  it('OpenAI-like malformed JSON falls back via protocol when manifest exists', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{broken', { status: 200 })),
    )
    const catalog = await createOpenaiAdapter().fetchCatalog(openaiApiKeyProfile(), {
      apiKey: 'sk-test',
    })
    expect(catalog.status).toBe('fallback')
    if (catalog.status === 'fallback') {
      expect(catalog.errorCategory).toBe('protocol')
      expect(catalog.models.some((m) => m.slug === 'gpt-5')).toBe(true)
    }
  })

  it('OpenAI API-key uses Bearer live and never leaks manifest-only', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: [{ id: 'gpt-5' }, { id: 'brand-new' }] }), {
            status: 200,
          }),
      ),
    )
    const catalog = await createOpenaiAdapter().fetchCatalog(openaiApiKeyProfile(), {
      apiKey: 'sk-test',
    })
    expect(catalog.status).toBe('live')
    expect(catalog.models.map((m) => m.slug).sort()).toEqual(['brand-new', 'gpt-5'].sort())
    expect(catalog.models.some((m) => m.slug === 'gpt-5-mini')).toBe(false)
    const unknown = catalog.models.find((m) => m.slug === 'brand-new')!
    expect(unknown.metadataStatus).toBe('partial')
    expect(unknown.source).toBe('live')
    expect(unknown.transport).toBe('openai-responses')
  })

  it('OpenAI OAuth uses the account-aware Codex catalog and excludes hidden/obsolete rows', async () => {
    const accountId = 'acct-test'
    const token = [
      Buffer.from('{}').toString('base64url'),
      Buffer.from(JSON.stringify({
        'https://api.openai.com/auth': { chatgpt_account_id: accountId },
      })).toString('base64url'),
      'signature',
    ].join('.')
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({
        models: [
          {
            slug: 'gpt-5.6-sol',
            display_name: 'GPT-5.6 Sol',
            visibility: 'list',
            context_window: 272000,
            input_modalities: ['text', 'image'],
            supported_reasoning_levels: [
              { effort: 'low', description: 'Low' },
              { effort: 'medium', description: 'Medium' },
              { effort: 'max', description: 'Max' },
            ],
          },
          {
            slug: 'gpt-5.1',
            display_name: 'GPT-5.1',
            visibility: 'list',
            supported_reasoning_levels: [],
          },
          {
            slug: 'codex-auto-review',
            display_name: 'Auto review',
            visibility: 'none',
            supported_reasoning_levels: [],
          },
        ],
      }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchSpy)
    const profile = openaiApiKeyProfile({
      authMode: 'oauth',
      useOauth: true,
      activeOauthAccountRef: 'ref-1',
      oauthTokenRef: 'ref-1',
      apiKey: '',
    })
    const catalog = await createOpenaiAdapter().fetchCatalog(profile, {
      apiKey: token,
      baseUrl: 'https://chatgpt.com/backend-api',
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://chatgpt.com/backend-api/codex/models?client_version=0.144.1',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: `Bearer ${token}`,
          'chatgpt-account-id': accountId,
          originator: 'pi',
        }),
      }),
    )
    expect(catalog.status).toBe('live')
    expect(catalog.models.map((model) => model.slug)).toEqual(['gpt-5.6-sol'])
    expect(catalog.models[0]).toMatchObject({
      displayName: 'GPT-5.6 Sol',
      source: 'live',
      metadataStatus: 'complete',
      contextWindow: 272000,
      reasoningEfforts: ['low', 'medium', 'max'],
      modalities: { input: ['text', 'image'], output: ['text'] },
    })
  })

  it('OpenAI OAuth catalog failure uses current fallback without pinned-registry residue', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('upstream unavailable', { status: 503 })),
    )
    const profile = openaiApiKeyProfile({
      authMode: 'oauth',
      useOauth: true,
      activeOauthAccountRef: 'ref-1',
      oauthTokenRef: 'ref-1',
      apiKey: '',
    })

    const catalog = await createOpenaiAdapter().fetchCatalog(profile, {
      apiKey: 'oauth-access',
      baseUrl: 'https://chatgpt.com/backend-api',
    })

    expect(catalog.status).toBe('fallback')
    expect(catalog.models.some((model) => model.slug === 'gpt-5.6-sol')).toBe(true)
    expect(catalog.models.some((model) => model.slug === 'gpt-5.1')).toBe(false)
    expect(catalog.models.some((model) => model.slug === 'gpt-5.2-codex')).toBe(false)
  })

  it('Anthropic OAuth uses the account live catalog instead of the pinned registry', async () => {
    const fetchSpy = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              { id: 'claude-sonnet-5' },
              { id: 'claude-haiku-4-5' },
            ],
            has_more: false,
          }),
          { status: 200 },
        ),
    )
    vi.stubGlobal('fetch', fetchSpy)
    const profile: ProviderProfile = {
      id: 'anthropic-oauth',
      label: 'Anthropic',
      kind: 'preset',
      presetId: 'anthropic',
      baseURL: 'https://api.anthropic.com',
      apiKeySource: 'manual',
      apiKey: '',
      models: [{ slug: 'claude-3-opus-latest', name: 'Registry residue', enabled: true }],
      temperature: 0.7,
      isEnabled: true,
      authMode: 'oauth',
      activeOauthAccountRef: 'ref-anthropic',
      useOauth: true,
      oauthTokenRef: 'ref-anthropic',
    }

    const catalog = await createAnthropicAdapter().fetchCatalog(profile, {
      apiKey: 'sk-ant-oat-live',
    })

    expect(catalog.status).toBe('live')
    expect(catalog.models.map((model) => model.slug)).toEqual([
      'claude-sonnet-5',
      'claude-haiku-4-5',
    ])
    expect(catalog.models.some((model) => model.slug === 'claude-3-opus-latest')).toBe(false)
    const request = fetchSpy.mock.calls[0] as unknown as [string, RequestInit]
    expect(request[0]).toBe('https://api.anthropic.com/v1/models')
    expect(request[1].headers).toEqual(
      expect.objectContaining({
        Authorization: 'Bearer sk-ant-oat-live',
        'x-app': 'cli',
      }),
    )
  })

  it('xAI API-key live failure with quota wording → fallback + quota category', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('insufficient_quota', { status: 429 })),
    )
    const profile: ProviderProfile = {
      id: 'xai-1',
      label: 'xAI',
      kind: 'preset',
      presetId: 'xai',
      baseURL: 'https://api.x.ai/v1',
      apiKeySource: 'manual',
      apiKey: 'xai-key',
      models: [],
      temperature: 0.7,
      isEnabled: true,
      authMode: 'api_key',
    }
    const catalog = await createXaiAdapter().fetchCatalog(profile, { apiKey: 'xai-key' })
    expect(catalog.status).toBe('fallback')
    if (catalog.status === 'fallback') {
      expect(catalog.errorCategory).toBe('quota')
      expect(catalog.warnings.length).toBeGreaterThan(0)
      expect(catalog.models.every((m) => m.source === 'manifest')).toBe(true)
      expect(catalog.models.some((m) => m.slug === 'grok-3')).toBe(true)
      expect(catalog.models.some((m) => m.slug === 'grok-4.20-multi-agent')).toBe(true)
      expect(catalog.models.some((m) => m.slug === 'grok-4.5')).toBe(true)
    }
  })

  it('xAI OAuth registry catalog fills priority models missing from pinned pi-ai', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const profile: ProviderProfile = {
      id: 'xai-oauth',
      label: 'xAI',
      kind: 'preset',
      presetId: 'xai',
      baseURL: 'https://api.x.ai/v1',
      apiKeySource: 'manual',
      apiKey: '',
      models: [],
      temperature: 0.7,
      isEnabled: true,
      authMode: 'oauth',
      activeOauthAccountRef: 'ref-xai',
      useOauth: true,
      oauthTokenRef: 'ref-xai',
    }
    const catalog = await createXaiAdapter().fetchCatalog(profile, { apiKey: 'oauth-token' })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(catalog.status).toBe('registry')
    expect(catalog.models.find((m) => m.slug === 'grok-4.20-multi-agent')).toMatchObject({
      transport: 'openai-responses',
      metadataStatus: 'complete',
      reasoning: true,
      contextWindow: 1000000,
    })
    expect(catalog.models.find((m) => m.slug === 'grok-4.5')).toMatchObject({
      transport: 'openai-responses',
      metadataStatus: 'complete',
      reasoning: true,
      contextWindow: 500000,
    })
  })

  it.todo(
    'PENDING: xAI OAuth replaces the pinned registry with an exact account-aware live catalog',
  )

  it('xAI API-key generic 429 without quota wording → rate-limit fallback', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Too Many Requests', { status: 429 })),
    )
    const profile: ProviderProfile = {
      id: 'xai-1',
      label: 'xAI',
      kind: 'preset',
      presetId: 'xai',
      baseURL: 'https://api.x.ai/v1',
      apiKeySource: 'manual',
      apiKey: 'xai-key',
      models: [],
      temperature: 0.7,
      isEnabled: true,
      authMode: 'api_key',
    }
    const catalog = await createXaiAdapter().fetchCatalog(profile, { apiKey: 'xai-key' })
    expect(catalog.status).toBe('fallback')
    if (catalog.status === 'fallback') {
      expect(catalog.errorCategory).toBe('rate-limit')
    }
  })

  it('custom proxy does not inject /v1 into base URL', async () => {
    const fetchSpy = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: [{ id: 'proxy-model' }] }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchSpy)
    const { adapterForProfile } = await import('./registry')
    const profile: ProviderProfile = {
      id: 'custom-proxy',
      label: 'Proxy',
      kind: 'custom',
      baseURL: 'https://proxy.example/api/openai',
      apiKeySource: 'manual',
      apiKey: 'sk',
      models: [],
      temperature: 0.7,
      isEnabled: true,
    }
    await adapterForProfile(profile).fetchCatalog(profile, { apiKey: 'sk' })
    const url = (fetchSpy.mock.calls[0] as unknown as [string])[0]
    expect(url).toBe('https://proxy.example/api/openai/models')
    expect(url).not.toContain('/v1/')
  })

  it('Antigravity uses current account runtime IDs and never imports the generic Google registry', async () => {
    const fetchSpy = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            models: {
              'gemini-3.6-flash-high': {
                displayName: 'Gemini 3.6 Flash (High)',
                supportsThinking: true,
                supportsImages: true,
                maxTokens: 1048576,
                maxOutputTokens: 65536,
              },
              'claude-sonnet-4-6': {
                displayName: 'Claude Sonnet 4.6 (Thinking)',
                supportsThinking: true,
                maxTokens: 200000,
                maxOutputTokens: 64000,
              },
              MODEL_PLACEHOLDER_CHAT: {
                displayName: 'Placeholder',
              },
            },
          }),
          { status: 200 },
        ),
    )
    vi.stubGlobal('fetch', fetchSpy)
    const profile: ProviderProfile = {
      id: 'ag-1',
      label: 'Antigravity',
      kind: 'preset',
      presetId: 'antigravity',
      baseURL: 'https://daily-cloudcode-pa.sandbox.googleapis.com',
      apiKeySource: 'manual',
      apiKey: '',
      models: [
        { slug: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', enabled: true },
        { slug: 'user-extra', name: 'Extra', enabled: true },
      ],
      temperature: 0.7,
      isEnabled: true,
      authMode: 'oauth',
      useOauth: true,
      activeOauthAccountRef: 'ref-ag',
      oauthTokenRef: 'ref-ag',
    }
    const catalog = await createAntigravityAdapter().fetchCatalog(profile, {
      apiKey: JSON.stringify({ token: 't', projectId: 'p' }),
      projectId: 'p',
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(catalog.status).toBe('live')
    expect(catalog.models.every((m) => m.transport === 'google-gemini-cli')).toBe(true)
    expect(catalog.models.map((m) => m.slug)).toEqual([
      'gemini-3.6-flash-high',
      'claude-sonnet-4-6',
    ])
    expect(catalog.models.some((m) => m.slug === 'gemini-2.5-pro')).toBe(false)
    expect(catalog.models.some((m) => m.slug === 'user-extra')).toBe(false)
    const call = fetchSpy.mock.calls[0] as unknown as [string, RequestInit]
    expect(call[0]).toBe(
      'https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels',
    )
    expect(call[1]).toEqual(
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer t',
          'X-Goog-Api-Client': expect.any(String),
        }),
        body: JSON.stringify({ project: 'p' }),
      }),
    )
  })

  it('unknown live model is partial fixed-transport resolvable', () => {
    const d = resolveUnknownLiveModel('xai', 'grok-unknown-live', 'openai-responses')
    expect(d.metadataStatus).toBe('partial')
    expect(d.source).toBe('live')
    expect(d.transport).toBe('openai-responses')
    expect(d.reasoning).toBeUndefined()
    expect(createXaiAdapter().resolveModel(
      {
        id: 'xai-1',
        label: 'xAI',
        kind: 'preset',
        presetId: 'xai',
        baseURL: 'https://api.x.ai/v1',
        apiKeySource: 'manual',
        apiKey: 'k',
        models: [],
        temperature: 0.7,
        isEnabled: true,
      },
      'grok-unknown-live',
    )).toMatchObject({
      slug: 'grok-unknown-live',
      metadataStatus: 'partial',
      source: 'live',
      transport: 'openai-responses',
    })
  })
})
