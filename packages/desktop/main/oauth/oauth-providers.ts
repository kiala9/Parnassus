/**
 * OAuth provider registry — maps an OAuthProviderKey to its pi-ai
 * login + refresh functions. De-hardcodes the Codex-specific calls in
 * oauth-flow.ts (login) and oauth-store.ts (refresh) so additional
 * pi-ai-native OAuth providers (anthropic) plug in declaratively.
 */
import {
  openaiCodexOAuthProvider,
  refreshOpenAICodexToken,
  anthropicOAuthProvider,
  refreshAnthropicToken,
  type OAuthCredentials,
} from '@earendil-works/pi-ai/oauth'
import type { OAuthProviderKey } from '../../shared/ipc-contract'

/** Callback shape pi-ai's OAuth providers accept (onAuth / onPrompt / etc). */
export type OAuthLoginCallbacks = Parameters<typeof openaiCodexOAuthProvider.login>[0]

export interface OAuthProviderEntry {
  login: (cb: OAuthLoginCallbacks) => Promise<OAuthCredentials>
  refresh: (refreshToken: string) => Promise<OAuthCredentials>
}

// Only providers with a real pi-ai OAuth implementation are present.
// github-copilot / vertex-ai stay in the OAuthProviderKey union for
// schema stability but are intentionally absent here.
export const OAUTH_PROVIDERS: Partial<Record<OAuthProviderKey, OAuthProviderEntry>> = {
  'openai-codex': {
    login: (cb) => openaiCodexOAuthProvider.login(cb),
    refresh: refreshOpenAICodexToken,
  },
  anthropic: {
    login: (cb) => anthropicOAuthProvider.login(cb),
    refresh: refreshAnthropicToken,
  },
}

/** Resolve an entry or throw a clear error for unsupported keys. */
export function getOAuthProvider(key: OAuthProviderKey): OAuthProviderEntry {
  const entry = OAUTH_PROVIDERS[key]
  if (!entry) throw new Error(`OAuthUnsupportedProvider: no pi-ai OAuth implementation for '${key}'`)
  return entry
}
