import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderProfile } from '../../../shared/ipc-contract'
import { resolveConnectionAuth } from './connection-auth'

const toRequestAuth = vi.fn()

vi.mock('./registry', () => ({
  adapterForProfile: vi.fn(() => ({
    presetId: 'openai',
    authModes: ['api_key', 'oauth'],
    oauthProviderId: 'openai-codex',
    transport: 'openai-responses',
    toRequestAuth,
    resolveModel: vi.fn(),
    login: vi.fn(),
    refresh: vi.fn(),
    fetchCatalog: vi.fn(),
  })),
}))

describe('resolveConnectionAuth', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    toRequestAuth.mockReturnValue({ apiKey: 'injected-from-adapter' })
  })

  it('uses adapter.toRequestAuth with oauth credentials from the injected store', () => {
    const oauthGet = vi.fn(() => ({
      refresh: 'rt',
      access: 'at',
      expires: Date.now() + 60_000,
    }))
    const profile: ProviderProfile = {
      id: 'p1',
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
      activeOauthAccountRef: 'ref-1',
      useOauth: true,
      oauthTokenRef: 'ref-1',
    }

    const auth = resolveConnectionAuth(profile, { get: oauthGet, refresh: vi.fn() } as never)
    expect(oauthGet).toHaveBeenCalledWith('ref-1')
    expect(toRequestAuth).toHaveBeenCalledWith({
      mode: 'oauth',
      credentials: expect.objectContaining({ access: 'at' }),
    })
    expect(auth.apiKey).toBe('injected-from-adapter')
  })
})
