import { describe, it, expect, vi } from 'vitest'

vi.mock('@earendil-works/pi-ai/oauth', () => ({
  openaiCodexOAuthProvider: { login: vi.fn() },
  loginOpenAICodex: vi.fn(),
  refreshOpenAICodexToken: vi.fn(),
  anthropicOAuthProvider: { login: vi.fn() },
  loginAnthropic: vi.fn(),
  refreshAnthropicToken: vi.fn(),
}))

import { OAUTH_PROVIDERS } from './oauth-providers'

describe('OAUTH_PROVIDERS registry', () => {
  it('registers openai-codex and anthropic with login + refresh', () => {
    expect(typeof OAUTH_PROVIDERS['openai-codex']!.login).toBe('function')
    expect(typeof OAUTH_PROVIDERS['openai-codex']!.refresh).toBe('function')
    expect(typeof OAUTH_PROVIDERS['anthropic']!.login).toBe('function')
    expect(typeof OAUTH_PROVIDERS['anthropic']!.refresh).toBe('function')
  })
})
