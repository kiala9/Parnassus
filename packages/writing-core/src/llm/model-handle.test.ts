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
})
