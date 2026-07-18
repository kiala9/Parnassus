/**
 * OAuth provider registry — maps an OAuthProviderKey to login + refresh.
 * Path A (pi-ai 0.74.2): openai-codex + anthropic.
 * Compat bridge: xai + google-antigravity (local ports, not a second pi registry).
 * vertex-ai / github-copilot remain deferred and must not map to Antigravity.
 */
import {
  openaiCodexOAuthProvider,
  refreshOpenAICodexToken,
  anthropicOAuthProvider,
  refreshAnthropicToken,
  type OAuthCredentials,
} from '@earendil-works/pi-ai/oauth'
import type { OAuthProviderKey } from '../../shared/ipc-contract'
import { loginXai, refreshXaiToken } from '../providers/adapter/compat/xai/xai-oauth'
import {
  loginAntigravity,
  refreshAntigravityToken,
} from '../providers/adapter/compat/antigravity/antigravity-oauth'

/** Callback shape pi-ai's OAuth providers accept (onAuth / onPrompt / etc). */
export type OAuthLoginCallbacks = Parameters<typeof openaiCodexOAuthProvider.login>[0]

export interface OAuthProviderEntry {
  login: (cb: OAuthLoginCallbacks) => Promise<OAuthCredentials>
  /** Full credentials in — adapters/store preserve extra fields (e.g. projectId). */
  refresh: (credentials: OAuthCredentials) => Promise<OAuthCredentials>
}

export const OAUTH_PROVIDERS: Partial<Record<OAuthProviderKey, OAuthProviderEntry>> = {
  'openai-codex': {
    login: (cb) => openaiCodexOAuthProvider.login(cb),
    refresh: async (credentials) => refreshOpenAICodexToken(credentials.refresh),
  },
  anthropic: {
    login: (cb) => anthropicOAuthProvider.login(cb),
    refresh: async (credentials) => refreshAnthropicToken(credentials.refresh),
  },
  xai: {
    login: (cb) => loginXai(cb),
    refresh: async (credentials) => refreshXaiToken(credentials.refresh),
  },
  'google-antigravity': {
    login: (cb) => loginAntigravity(cb),
    refresh: async (credentials) => {
      const projectId = typeof credentials.projectId === 'string' ? credentials.projectId : ''
      if (!projectId) throw new Error('Antigravity credentials missing projectId')
      return refreshAntigravityToken(credentials.refresh, projectId)
    },
  },
}

/** Resolve an entry or throw a clear error for unsupported keys. */
export function getOAuthProvider(key: OAuthProviderKey): OAuthProviderEntry {
  const entry = OAUTH_PROVIDERS[key]
  if (!entry) throw new Error(`OAuthUnsupportedProvider: no OAuth implementation for '${key}'`)
  return entry
}
