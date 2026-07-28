import { describe, it, expect, vi } from 'vitest'
import { getModelHandle } from './model-handle.js'
import type { ProviderConfig, PresetConfig } from './model-handle.js'

vi.mock('@earendil-works/pi-ai', () => ({
  getModel: vi.fn((provider, slug) => {
    if (provider === 'openai' && slug === 'gpt-5') {
      return {
        id: 'gpt-5',
        name: 'GPT-5',
        api: 'openai-responses',
        provider: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        cost: { input: 1, output: 4, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 400000,
        maxTokens: 16384,
        reasoning: true,
        input: ['text'],
      }
    }
    if (provider === 'openai-codex' && slug === 'gpt-5') {
      return {
        id: 'gpt-5',
        name: 'GPT-5 (Codex)',
        api: 'openai-codex-responses',
        provider: 'openai-codex',
        baseUrl: 'https://chatgpt.com/backend-api',
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 400000,
        maxTokens: 16384,
        reasoning: true,
        input: ['text'],
      }
    }
    if (provider === 'anthropic' && slug === 'claude-sonnet') {
      return {
        id: 'claude-sonnet', name: 'Claude Sonnet', api: 'anthropic-messages',
        provider: 'anthropic', baseUrl: 'https://api.anthropic.com',
        cost: { input: 3, output: 15, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 200000, maxTokens: 8192, reasoning: true, input: ['text', 'image'],
      }
    }
    if (provider === 'opencode-go' && slug === 'deepseek-v4-pro') {
      return {
        id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', api: 'openai-completions',
        provider: 'opencode-go', baseUrl: 'https://opencode.ai/zen/go/v1',
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 200000, maxTokens: 8192, reasoning: true, input: ['text'],
        thinkingLevelMap: { minimal: null, low: null, medium: null, high: 'high', xhigh: 'max' },
      }
    }
    return undefined
  }),
}))

const presets: readonly PresetConfig[] = [
  { id: 'openai', oauthProviderKey: 'openai-codex' },
  { id: 'anthropic', oauthProviderKey: 'anthropic' },
  { id: 'xai', oauthProviderKey: 'xai' },
  { id: 'deepseek' },
  { id: 'opencode-go' },
]
const presetLookup = (id: string) => presets.find(p => p.id === id)

describe('getModelHandle', () => {
  it('1. preset openai + known slug gpt-5 -> piGetModel hit, overridden properties', () => {
    const profile: ProviderConfig = {
      id: 'p1',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://my-proxy.example/v1',
      apiKeySource: 'manual',
      apiKey: 'sk-test-manual',
    }
    const result = getModelHandle(profile, 'gpt-5', presetLookup)
    expect(result.modelSlug).toBe('gpt-5')
    expect(result.api).toBe('openai-completions')
    expect(result.apiKey).toBe('sk-test-manual')
    expect(result.model).toMatchObject({
      id: 'gpt-5',
      name: 'GPT-5',
      api: 'openai-completions', // forced override
      provider: 'openai',
      baseUrl: 'https://my-proxy.example/v1', // overridden
      reasoning: true,
    })
  })

  it('2. preset deepseek + unknown slug gpt-5 -> piGetModel returns undefined, manually constructed', () => {
    const profile: ProviderConfig = {
      id: 'p2',
      kind: 'preset',
      presetId: 'deepseek',
      baseURL: 'https://api.deepseek.com/v1',
      apiKeySource: 'manual',
      apiKey: 'sk-deepseek',
    }
    const result = getModelHandle(profile, 'gpt-5', presetLookup)
    expect(result.modelSlug).toBe('gpt-5')
    expect(result.api).toBe('openai-completions')
    expect(result.apiKey).toBe('sk-deepseek')
    expect(result.model).toMatchObject({
      id: 'gpt-5',
      name: 'gpt-5',
      api: 'openai-completions',
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    })
  })

  it('3. preset openai + env apiKey -> resolved from process.env', () => {
    process.env.TEST_API_KEY = 'sk-from-env'
    const profile: ProviderConfig = {
      id: 'p1',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'env',
      apiKeyEnv: 'TEST_API_KEY',
      apiKey: '',
    }
    const result = getModelHandle(profile, 'gpt-5', presetLookup)
    expect(result.apiKey).toBe('sk-from-env')
    delete process.env.TEST_API_KEY
  })

  it('4. custom kind + manual apiKey -> piGetModel skipped, manual Model constructed', () => {
    const profile: ProviderConfig = {
      id: 'p3',
      kind: 'custom',
      baseURL: 'https://custom-proxy.example/v1',
      apiKeySource: 'manual',
      apiKey: 'sk-custom',
    }
    const result = getModelHandle(profile, 'some-custom-model', presetLookup)
    expect(result.modelSlug).toBe('some-custom-model')
    expect(result.api).toBe('openai-completions')
    expect(result.apiKey).toBe('sk-custom')
    expect(result.model).toMatchObject({
      id: 'some-custom-model',
      name: 'some-custom-model',
      api: 'openai-completions',
      provider: 'custom',
      baseUrl: 'https://custom-proxy.example/v1',
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    })
  })

  // Ship4 B4 (E22): custom-provider transport dialect selector. Optional +
  // additive: absent transport keeps the openai-chat behaviour verbatim.
  it('4a. custom + transport anthropic -> anthropic-messages with profile baseUrl', () => {
    const profile: ProviderConfig = {
      id: 'p3',
      kind: 'custom',
      baseURL: 'https://claude-proxy.example',
      apiKeySource: 'manual',
      apiKey: 'sk-ant-custom',
      transport: 'anthropic',
    }
    const result = getModelHandle(profile, 'claude-fable-5', presetLookup)
    expect(result.api).toBe('anthropic-messages')
    expect(result.model).toMatchObject({
      id: 'claude-fable-5',
      api: 'anthropic-messages',
      baseUrl: 'https://claude-proxy.example',
    })
    expect(result.apiKey).toBe('sk-ant-custom')
  })

  it('4b. custom + transport openai-responses -> openai-responses', () => {
    const profile: ProviderConfig = {
      id: 'p3',
      kind: 'custom',
      baseURL: 'https://responses-proxy.example/v1',
      apiKeySource: 'manual',
      apiKey: 'sk-custom',
      transport: 'openai-responses',
    }
    const result = getModelHandle(profile, 'gpt-5', presetLookup)
    expect(result.api).toBe('openai-responses')
    expect(result.model).toMatchObject({ api: 'openai-responses', baseUrl: 'https://responses-proxy.example/v1' })
  })

  it('4c. custom + transport openai-chat (or absent) -> openai-completions regression', () => {
    const base: ProviderConfig = {
      id: 'p3',
      kind: 'custom',
      baseURL: 'https://custom-proxy.example/v1',
      apiKeySource: 'manual',
      apiKey: 'sk-custom',
    }
    expect(getModelHandle(base, 'm', presetLookup).api).toBe('openai-completions')
    expect(
      getModelHandle({ ...base, transport: 'openai-chat' }, 'm', presetLookup).api,
    ).toBe('openai-completions')
  })

  it('4d. preset profile ignores transport (registry owns the dialect)', () => {
    const profile: ProviderConfig = {
      id: 'p1',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: 'sk',
      transport: 'anthropic',
    }
    const result = getModelHandle(profile, 'gpt-5', presetLookup)
    expect(result.api).not.toBe('anthropic-messages')
  })

  // P5-5 T6: OAuth Codex dispatch. Tests 5-9 cover all branches of
  // the OAuth path defensively.
  it('5. useOauth + oauthTokenRef + preset.oauthProviderKey + oauthStore -> OAuth dispatch via openai-codex-responses', () => {
    const profile: ProviderConfig = {
      id: 'p1',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: '',
      useOauth: true,
      oauthTokenRef: 'ref-token-123',
    }
    const store = {
      get: vi.fn(() => ({
        refresh: 'rt',
        access: 'at-bearer-xyz',
        expires: Date.now() + 3600_000,
      })),
    }
    const result = getModelHandle(profile, 'gpt-5', presetLookup, store)
    expect(result.api).toBe('openai-codex-responses')
    expect(result.apiKey).toBe('at-bearer-xyz')
    expect(result.oauth).toEqual({ providerKey: 'openai-codex', tokenRef: 'ref-token-123' })
    expect(result.model).toMatchObject({
      api: 'openai-codex-responses',
      provider: 'openai-codex',
      baseUrl: 'https://chatgpt.com/backend-api',
    })
    expect(store.get).toHaveBeenCalledWith('ref-token-123')
  })

  it('6. useOauth=true + preset without oauthProviderKey -> falls through to API-key path', () => {
    const profile: ProviderConfig = {
      id: 'p2',
      kind: 'preset',
      presetId: 'deepseek',
      baseURL: 'https://api.deepseek.com/v1',
      apiKeySource: 'manual',
      apiKey: 'sk-deepseek',
      useOauth: true,
      oauthTokenRef: 'ref-token-123',
    }
    const result = getModelHandle(profile, 'gpt-5', presetLookup)
    expect(result.api).toBe('openai-completions')
    expect(result.apiKey).toBe('sk-deepseek')
    expect(result.oauth).toBeUndefined()
  })

  it('7. useOauth + token + preset OAuth + no oauthStore -> throws OAuthMissingStore', () => {
    const profile: ProviderConfig = {
      id: 'p1',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: '',
      useOauth: true,
      oauthTokenRef: 'ref-token-123',
    }
    expect(() => getModelHandle(profile, 'gpt-5', presetLookup)).toThrow(/OAuthMissingStore/)
  })

  it('7b. authMode=oauth without activeOauthAccountRef/oauthTokenRef hard-fails (no API-key fallthrough)', () => {
    const profile: ProviderConfig = {
      id: 'p1',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: 'sk-should-not-use',
      authMode: 'oauth',
    }
    const store = {
      get: vi.fn(() => ({
        refresh: 'rt',
        access: 'at',
        expires: Date.now() + 3600_000,
      })),
    }
    expect(() => getModelHandle(profile, 'gpt-5', presetLookup, store)).toThrow(
      /OAuthMissingAccountRef/,
    )
    expect(store.get).not.toHaveBeenCalled()
  })

  it('8. useOauth + token + preset OAuth + store has no entry -> throws OAuthMissingToken', () => {
    const profile: ProviderConfig = {
      id: 'p1',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: '',
      useOauth: true,
      oauthTokenRef: 'ref-missing',
    }
    const store = { get: vi.fn(() => undefined) }
    expect(() => getModelHandle(profile, 'gpt-5', presetLookup, store)).toThrow(/OAuthMissingToken/)
  })

  it('9. useOauth + token + preset OAuth + unknown slug -> partial fixed-transport model (no OAuthUnknownModel)', () => {
    const profile: ProviderConfig = {
      id: 'p1',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: '',
      useOauth: true,
      oauthTokenRef: 'ref-1',
    }
    const store = {
      get: vi.fn(() => ({ refresh: 'r', access: 'a', expires: Date.now() + 3600_000 })),
    }
    const result = getModelHandle(profile, 'not-a-real-codex-model', presetLookup, store)
    expect(result.api).toBe('openai-codex-responses')
    expect(result.apiKey).toBe('a')
    expect(result.oauth).toEqual({ providerKey: 'openai-codex', tokenRef: 'ref-1' })
    expect(result.model).toMatchObject({
      id: 'not-a-real-codex-model',
      api: 'openai-codex-responses',
      provider: 'openai-codex',
      reasoning: false,
    })
    expect(result.metadataStatus).toBe('partial')
  })

  it('10. anthropic OAuth profile -> anthropic-messages api + access token + oauth meta', () => {
    const profile: ProviderConfig = {
      id: 'anthropic', kind: 'preset', presetId: 'anthropic',
      baseURL: 'https://api.anthropic.com', apiKeySource: 'manual', apiKey: '',
      useOauth: true, oauthTokenRef: 'ref-an',
    }
    const store = { get: vi.fn(() => ({ refresh: 'r', access: 'sk-ant-oat-XXX', expires: Date.now() + 3600_000 })) }
    const result = getModelHandle(profile, 'claude-sonnet', presetLookup, store)
    expect(result.api).toBe('anthropic-messages')
    expect(result.apiKey).toBe('sk-ant-oat-XXX')
    expect(result.oauth).toEqual({ providerKey: 'anthropic', tokenRef: 'ref-an' })
  })

  it('11. anthropic API-key profile -> anthropic-messages api (NOT openai-completions)', () => {
    const profile: ProviderConfig = {
      id: 'anthropic', kind: 'preset', presetId: 'anthropic',
      baseURL: 'https://api.anthropic.com', apiKeySource: 'manual', apiKey: 'sk-ant-api-YYY',
    }
    const result = getModelHandle(profile, 'claude-sonnet', presetLookup)
    expect(result.api).toBe('anthropic-messages')
    expect(result.apiKey).toBe('sk-ant-api-YYY')
    expect(result.oauth).toBeUndefined()
    expect(result.model).toMatchObject({ api: 'anthropic-messages', provider: 'anthropic' })
  })

  it('12. applies the reasoning override to an opencode-go deepseek-v4 handle', () => {
    const profile: ProviderConfig = {
      id: 'p-ocg', kind: 'preset', presetId: 'opencode-go',
      baseURL: 'https://opencode.ai/zen/go/v1', apiKeySource: 'manual', apiKey: 'sk-x',
    }
    const handle = getModelHandle(profile, 'deepseek-v4-pro', presetLookup)
    expect((handle.model as { thinkingLevelMap?: Record<string, unknown> }).thinkingLevelMap).toEqual({
      minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'max',
    })
  })

  it('13. API-key xAI uses 5th-arg RuntimeModelDescriptor transport openai-responses (not completions fallthrough)', () => {
    const profile: ProviderConfig = {
      id: 'xai-1',
      kind: 'preset',
      presetId: 'xai',
      baseURL: 'https://api.x.ai/v1',
      apiKeySource: 'manual',
      apiKey: 'xai-key',
    }
    const result = getModelHandle(profile, 'grok-unknown-live', presetLookup, undefined, {
      transport: 'openai-responses',
      metadataStatus: 'partial',
    })
    expect(result.api).toBe('openai-responses')
    expect(result.metadataStatus).toBe('partial')
    expect(result.model).toMatchObject({ api: 'openai-responses', id: 'grok-unknown-live' })
  })

  it.each([
    [
      'grok-4.20-multi-agent',
      { minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh' },
    ],
    [
      'grok-4.5',
      { minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: null },
    ],
  ] as const)('13b. API-key xAI manifest model %s applies its reasoning effort map', (slug, expectedMap) => {
    const profile: ProviderConfig = {
      id: 'xai',
      kind: 'preset',
      presetId: 'xai',
      baseURL: 'https://api.x.ai/v1',
      apiKeySource: 'manual',
      apiKey: 'xai-key',
    }
    const result = getModelHandle(profile, slug, presetLookup, undefined, {
      api: 'openai-responses',
      provider: 'xai',
      transport: 'openai-responses',
      metadataStatus: 'complete',
      source: 'manifest',
      displayName: slug,
      contextWindow: 500000,
      reasoning: true,
      auth: { apiKey: 'xai-key', baseUrl: 'https://api.x.ai/v1' },
    })

    expect(result.api).toBe('openai-responses')
    expect(result.metadataStatus).toBe('complete')
    expect((result.model as { thinkingLevelMap?: Record<string, string | null> }).thinkingLevelMap)
      .toEqual(expectedMap)
  })

  it('14. OAuth openai-codex remaps descriptor transport openai-responses → openai-codex-responses', () => {
    const profile: ProviderConfig = {
      id: 'p1',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: '',
      authMode: 'oauth',
      activeOauthAccountRef: 'ref-1',
    }
    const store = {
      get: vi.fn(() => ({ refresh: 'r', access: 'a', expires: Date.now() + 3600_000 })),
    }
    const result = getModelHandle(profile, 'not-a-real-codex-model', presetLookup, store, {
      transport: 'openai-responses',
      metadataStatus: 'partial',
    })
    expect(result.api).toBe('openai-codex-responses')
    expect(result.oauth?.providerKey).toBe('openai-codex')
  })

  it('15. API-key path rejects runtimeDescriptor transport google-gemini-cli (OAuth-only)', () => {
    const profile: ProviderConfig = {
      id: 'ag-1',
      kind: 'preset',
      presetId: 'antigravity',
      baseURL: 'https://cloudcode-pa.googleapis.com',
      apiKeySource: 'manual',
      apiKey: '',
      authMode: 'api_key',
    }
    expect(() =>
      getModelHandle(profile, 'gemini-cli-model', presetLookup, undefined, {
        transport: 'google-gemini-cli',
        metadataStatus: 'partial',
      }),
    ).toThrow(/OAuthRequired|unsupported/i)
  })

  it('16. API-key openai + descriptor openai-responses must NOT remap to openai-codex-responses', () => {
    const profile: ProviderConfig = {
      id: 'p1',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: 'sk-test',
      authMode: 'api_key',
    }
    const result = getModelHandle(profile, 'gpt-unknown-live', presetLookup, undefined, {
      transport: 'openai-responses',
      metadataStatus: 'partial',
    })
    expect(result.api).toBe('openai-responses')
    expect(result.oauth).toBeUndefined()
  })

  /**
   * F2 RED (writing-core): RuntimeModelResolution 5th arg must supply
   * auth.apiKey / api so getModelHandle never touches OauthStore.get /
   * formatOauthRequestApiKey. Cast `as never` until the type lands.
   */
  it('17. RuntimeModelResolution 5th arg uses resolution.auth.apiKey and resolution.api (skips OauthStore.get / formatOauthRequestApiKey)', () => {
    const profile: ProviderConfig = {
      id: 'ag-1',
      kind: 'preset',
      presetId: 'antigravity',
      baseURL: 'https://cloudcode-pa.googleapis.com',
      apiKeySource: 'manual',
      apiKey: '',
      authMode: 'oauth',
      activeOauthAccountRef: 'ref-ag',
    }
    const presetsWithAg: readonly PresetConfig[] = [
      ...presets,
      { id: 'antigravity', oauthProviderKey: 'google-antigravity' },
    ]
    const lookup = (id: string) => presetsWithAg.find((p) => p.id === id)
    const store = {
      get: vi.fn(() => {
        throw new Error('legacy credential path must not run')
      }),
      refresh: vi.fn(),
    }
    const resolution = {
      api: 'google-gemini-cli' as const,
      provider: 'google-antigravity',
      transport: 'google-gemini-cli' as const,
      metadataStatus: 'partial' as const,
      source: 'live' as const,
      auth: {
        apiKey: JSON.stringify({
          token: 'preformatted-token',
          projectId: 'proj-from-desktop',
        }),
        headers: { 'X-From-Adapter': '1' },
        baseUrl: 'https://injected-from-adapter.example',
      },
      oauth: {
        providerKey: 'google-antigravity' as const,
        tokenRef: 'ref-ag',
      },
    }

    const result = getModelHandle(
      {
        ...profile,
        baseURL: 'https://legacy-wrong.example',
      },
      'gemini-cli-model',
      lookup,
      store,
      resolution,
    )
    expect(store.get).not.toHaveBeenCalled()
    expect(result.api).toBe('google-gemini-cli')
    expect(result.apiKey).toBe(resolution.auth.apiKey)
    expect(result.metadataStatus).toBe('partial')
    expect(result.omitUnknownOptions).toBe(true)
    expect(result.headers).toEqual({ 'X-From-Adapter': '1' })
    expect(result.requestBaseUrl).toBe('https://injected-from-adapter.example')
    expect((result.model as { baseUrl?: string }).baseUrl).toBe(
      'https://injected-from-adapter.example',
    )
  })

  it('17a. Anthropic live reasoning metadata survives RuntimeModelResolution → ModelHandle', () => {
    const result = getModelHandle(
      {
        id: 'anthropic-live',
        kind: 'preset',
        presetId: 'anthropic',
        baseURL: 'https://api.anthropic.com',
        apiKeySource: 'manual',
        apiKey: 'sk-ant-test',
        authMode: 'api_key',
      },
      'claude-opus-5',
      presetLookup,
      undefined,
      {
        api: 'anthropic-messages',
        provider: 'anthropic',
        transport: 'anthropic-messages',
        metadataStatus: 'complete',
        source: 'live',
        displayName: 'Claude Opus 5',
        contextWindow: 1000000,
        maxOutput: 128000,
        reasoning: true,
        reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        adaptiveThinking: true,
        auth: {
          apiKey: 'sk-ant-test',
          baseUrl: 'https://api.anthropic.com',
        },
      },
    )

    expect(result.model).toMatchObject({
      id: 'claude-opus-5',
      reasoning: true,
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      adaptiveThinking: true,
      contextWindow: 1000000,
      maxTokens: 128000,
    })
  })

  it('17b. API-key OpenAI preset+partial sets omitUnknownOptions; custom does not', () => {
    const presetPartial = {
      api: 'openai-responses' as const,
      provider: 'openai',
      transport: 'openai-responses' as const,
      metadataStatus: 'partial' as const,
      source: 'live' as const,
      auth: { apiKey: 'sk-preset' },
    }
    const presetHandle = getModelHandle(
      {
        id: 'oa',
        kind: 'preset',
        presetId: 'openai',
        baseURL: 'https://api.openai.com/v1',
        apiKeySource: 'manual',
        apiKey: 'sk-preset',
        authMode: 'api_key',
      },
      'not-a-real-openai-model',
      presetLookup,
      undefined,
      presetPartial,
    )
    expect(presetHandle.omitUnknownOptions).toBe(true)
    expect(presetHandle.api).toBe('openai-responses')

    const customPartial = {
      ...presetPartial,
      provider: 'custom',
      auth: { apiKey: 'sk-custom', headers: { 'X-Proxy': '1' } },
    }
    const customHandle = getModelHandle(
      {
        id: 'custom-1',
        kind: 'custom',
        baseURL: 'https://proxy.example/v1',
        apiKeySource: 'manual',
        apiKey: 'sk-custom',
        authMode: 'api_key',
      },
      'proxy-model',
      presetLookup,
      undefined,
      customPartial,
    )
    expect(customHandle.omitUnknownOptions).toBeUndefined()
    expect(customHandle.headers).toEqual({ 'X-Proxy': '1' })
  })

  it('17c. formatRequestAuth from resolution survives on ModelHandle (regression lock)', () => {
    const formatRequestAuth = vi.fn((credentials: { access: string }) => ({
      apiKey: `fmt:${credentials.access}`,
      headers: { Authorization: 'Bearer fmt' },
    }))
    const resolution = {
      api: 'openai-codex-responses' as const,
      provider: 'openai-codex',
      transport: 'openai-responses' as const,
      metadataStatus: 'partial' as const,
      source: 'live' as const,
      auth: { apiKey: 'tok-old' },
      oauth: { providerKey: 'openai-codex' as const, tokenRef: 'ref-fmt' },
      formatRequestAuth,
    }
    const handle = getModelHandle(
      {
        id: 'oa',
        kind: 'preset',
        presetId: 'openai',
        baseURL: 'https://api.openai.com/v1',
        apiKeySource: 'manual',
        apiKey: '',
        authMode: 'oauth',
        activeOauthAccountRef: 'ref-fmt',
      },
      'not-a-real-codex-model',
      presetLookup,
      { get: vi.fn(), refresh: vi.fn() },
      resolution,
    )
    expect(typeof handle.formatRequestAuth).toBe('function')
    expect(handle.formatRequestAuth!({
      refresh: 'r',
      access: 'fresh',
      expires: Date.now() + 1000,
    })).toEqual({
      apiKey: 'fmt:fresh',
      headers: { Authorization: 'Bearer fmt' },
    })
    expect(formatRequestAuth).toHaveBeenCalledOnce()
  })

  it('17d. full RuntimeModelResolution OAuth openai-codex keeps the pi ChatGPT backend, not the api_key-mode profile baseURL (404 regression)', () => {
    const profile: ProviderConfig = {
      id: 'oa-codex',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: '',
      authMode: 'oauth',
      activeOauthAccountRef: 'ref-codex',
    }
    const store = { get: vi.fn(), refresh: vi.fn() }
    // Adapter does NOT supply auth.baseUrl for OAuth Codex; before the fix the
    // full-resolution branch fell through to profile.baseURL (api.openai.com/v1)
    // and POSTed /v1/codex/responses -> 404 instead of chatgpt.com/backend-api.
    const resolution = {
      api: 'openai-codex-responses' as const,
      provider: 'openai-codex',
      transport: 'openai-responses' as const,
      metadataStatus: 'complete' as const,
      source: 'live' as const,
      auth: { apiKey: 'oauth-access-token' },
      oauth: { providerKey: 'openai-codex' as const, tokenRef: 'ref-codex' },
    }

    const result = getModelHandle(profile, 'gpt-5', presetLookup, store, resolution)

    expect(result.api).toBe('openai-codex-responses')
    expect((result.model as { baseUrl?: string }).baseUrl).toBe('https://chatgpt.com/backend-api')
    expect((result.model as { baseUrl?: string }).baseUrl).not.toBe('https://api.openai.com/v1')
  })

  it('17e. full RuntimeModelResolution OAuth openai-codex still honors an explicit adapter auth.baseUrl', () => {
    const profile: ProviderConfig = {
      id: 'oa-codex-2',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: '',
      authMode: 'oauth',
      activeOauthAccountRef: 'ref-codex-2',
    }
    const store = { get: vi.fn(), refresh: vi.fn() }
    const resolution = {
      api: 'openai-codex-responses' as const,
      provider: 'openai-codex',
      transport: 'openai-responses' as const,
      metadataStatus: 'complete' as const,
      source: 'live' as const,
      auth: { apiKey: 'oauth-access-token', baseUrl: 'https://explicit-adapter.example/backend' },
      oauth: { providerKey: 'openai-codex' as const, tokenRef: 'ref-codex-2' },
    }

    const result = getModelHandle(profile, 'gpt-5', presetLookup, store, resolution)
    expect((result.model as { baseUrl?: string }).baseUrl).toBe('https://explicit-adapter.example/backend')
  })
})
