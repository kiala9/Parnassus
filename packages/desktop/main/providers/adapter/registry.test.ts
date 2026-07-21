import { describe, expect, it } from 'vitest'
import {
  CORE_PROVIDER_PRESET_IDS,
  PROVIDER_OAUTH_IDS,
  PROVIDER_TRANSPORT_IDS,
} from '../../../shared/provider-ids'
import { getProviderAdapter, listProviderAdapters } from './registry'

describe('provider adapter registry', () => {
  it('selects adapters by preset and never confuses preset/OAuth/transport ids', () => {
    const openai = getProviderAdapter('openai')
    const anthropic = getProviderAdapter('anthropic')
    const xai = getProviderAdapter('xai')
    const antigravity = getProviderAdapter('antigravity')

    expect(openai.presetId).toBe('openai')
    expect(openai.oauthProviderId).toBe('openai-codex')
    expect(openai.transport).toBe('openai-responses')

    expect(anthropic.presetId).toBe('anthropic')
    expect(anthropic.oauthProviderId).toBe('anthropic')
    expect(anthropic.transport).toBe('anthropic-messages')

    expect(xai.presetId).toBe('xai')
    expect(xai.oauthProviderId).toBe('xai')
    expect(xai.transport).toBe('openai-responses')

    expect(antigravity.presetId).toBe('antigravity')
    expect(antigravity.oauthProviderId).toBe('google-antigravity')
    expect(antigravity.transport).toBe('google-gemini-cli')

    // Cross-namespace: oauth ids are not valid preset selectors.
    expect(() => getProviderAdapter('openai-codex' as 'openai')).toThrow()
    expect(() => getProviderAdapter('google-gemini-cli' as 'openai')).toThrow()
    expect(() => getProviderAdapter('google-antigravity' as 'openai')).toThrow()

    const listed = listProviderAdapters()
    expect(listed.map((a) => a.presetId).sort()).toEqual([...CORE_PROVIDER_PRESET_IDS].sort())

    // Some strings legitimately appear in multiple namespaces (e.g. preset
    // `anthropic` / oauth `anthropic`, preset `xai` / oauth `xai`) — selection
    // is by *role*, not by globally unique strings.
    expect(PROVIDER_OAUTH_IDS).toContain('openai-codex')
    expect(PROVIDER_OAUTH_IDS).toContain('xai')
    expect(PROVIDER_OAUTH_IDS).toContain('google-antigravity')
    expect(PROVIDER_TRANSPORT_IDS).toContain('google-gemini-cli')
    expect(PROVIDER_TRANSPORT_IDS).not.toContain('openai-codex' as never)
    expect(CORE_PROVIDER_PRESET_IDS).toContain('antigravity')
    expect(PROVIDER_OAUTH_IDS).not.toContain('antigravity' as never)
  })

  it('Antigravity toRequestAuth rejects api_key mode (oauth-only)', () => {
    const antigravity = getProviderAdapter('antigravity')
    expect(() =>
      antigravity.toRequestAuth({ mode: 'api_key', apiKey: 'should-not-accept' }),
    ).toThrow(/api[_ ]?key|oauth.?only|Antigravity/i)
  })

  it('xAI toRequestAuth returns official validated baseUrl (Oracle adapter seam)', () => {
    const xai = getProviderAdapter('xai')
    const auth = xai.toRequestAuth({ mode: 'api_key', apiKey: 'sk-test' })
    expect(auth.baseUrl).toBe('https://api.x.ai/v1')
  })

  it('OpenAI OAuth toRequestAuth pins ChatGPT backend; api_key omits baseUrl', () => {
    const openai = getProviderAdapter('openai')
    const apiKeyAuth = openai.toRequestAuth({ mode: 'api_key', apiKey: 'sk-test' })
    expect(apiKeyAuth).toEqual({ apiKey: 'sk-test' })
    expect(apiKeyAuth.baseUrl).toBeUndefined()

    const oauthAuth = openai.toRequestAuth({
      mode: 'oauth',
      credentials: {
        refresh: 'r',
        access: 'tok',
        expires: Date.now() + 3600_000,
      },
    })
    expect(oauthAuth.apiKey).toBe('tok')
    expect(oauthAuth.baseUrl).toBe('https://chatgpt.com/backend-api')
  })
})
