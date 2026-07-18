import { describe, it, expect, vi } from 'vitest'

vi.mock('@earendil-works/pi-ai/oauth', () => ({
  openaiCodexOAuthProvider: { login: vi.fn() },
  loginOpenAICodex: vi.fn(),
  refreshOpenAICodexToken: vi.fn(async (refresh: string) => ({
    refresh: `${refresh}-rot`,
    access: 'oa-a',
    expires: Date.now() + 3600_000,
  })),
  anthropicOAuthProvider: { login: vi.fn() },
  loginAnthropic: vi.fn(),
  refreshAnthropicToken: vi.fn(async (refresh: string) => ({
    refresh: `${refresh}-rot`,
    access: 'an-a',
    expires: Date.now() + 3600_000,
  })),
}))

vi.mock('../providers/adapter/compat/xai/xai-oauth', () => ({
  loginXai: vi.fn(),
  refreshXaiToken: vi.fn(async (refresh: string) => ({
    refresh: `${refresh}-rot`,
    access: 'xai-a',
    expires: Date.now() + 3600_000,
  })),
}))

vi.mock('../providers/adapter/compat/antigravity/antigravity-oauth', () => ({
  loginAntigravity: vi.fn(),
  refreshAntigravityToken: vi.fn(async (refresh: string, projectId: string) => ({
    refresh: `${refresh}-rot`,
    access: 'ag-a',
    expires: Date.now() + 3600_000,
    projectId,
  })),
}))

import { OAUTH_PROVIDERS, getOAuthProvider } from './oauth-providers'

describe('OAUTH_PROVIDERS registry (P9 2A four-provider)', () => {
  it('registers OpenAI / Anthropic / xAI / Antigravity login+refresh; Vertex unmapped', async () => {
    for (const key of ['openai-codex', 'anthropic', 'xai', 'google-antigravity'] as const) {
      expect(typeof OAUTH_PROVIDERS[key]!.login).toBe('function')
      expect(typeof OAUTH_PROVIDERS[key]!.refresh).toBe('function')
    }
    expect(OAUTH_PROVIDERS['vertex-ai']).toBeUndefined()
    expect(() => getOAuthProvider('vertex-ai')).toThrow(/OAuthUnsupportedProvider/)

    await expect(
      OAUTH_PROVIDERS['openai-codex']!.refresh({
        refresh: 'r1',
        access: 'a1',
        expires: 1,
      }),
    ).resolves.toMatchObject({ access: 'oa-a', refresh: 'r1-rot' })
    await expect(
      OAUTH_PROVIDERS.anthropic!.refresh({ refresh: 'r1', access: 'a1', expires: 1 }),
    ).resolves.toMatchObject({ access: 'an-a' })
    await expect(
      OAUTH_PROVIDERS.xai!.refresh({ refresh: 'r1', access: 'a1', expires: 1 }),
    ).resolves.toMatchObject({ access: 'xai-a', refresh: 'r1-rot' })
    await expect(
      OAUTH_PROVIDERS['google-antigravity']!.refresh({
        refresh: 'r1',
        access: 'a1',
        expires: 1,
        projectId: 'proj',
      }),
    ).resolves.toMatchObject({ access: 'ag-a', projectId: 'proj' })
  })
})
