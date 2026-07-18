/**
 * Resolve request auth for connection / model tests through ProviderAdapter
 * + an injected OauthStore (no global singleton).
 */
import type { OauthStore } from '../../oauth/oauth-store'
import type { ProviderProfile } from '../../../shared/ipc-contract'
import { adapterForProfile } from './registry'
import type { RequestAuth } from './types'

function isOauthEnabled(profile: ProviderProfile): boolean {
  if (profile.authMode === 'oauth') return true
  if (profile.authMode === 'api_key') return false
  return Boolean(profile.useOauth)
}

function oauthRefOf(profile: ProviderProfile): string | undefined {
  return profile.activeOauthAccountRef ?? profile.oauthTokenRef
}

export function resolveConnectionAuth(
  profile: ProviderProfile,
  oauthStore: OauthStore | undefined,
): RequestAuth {
  const adapter = adapterForProfile(profile)
  const ref = oauthRefOf(profile)
  if (isOauthEnabled(profile)) {
    if (!ref) {
      throw new Error('OAuthMissingAccountRef: authMode oauth requires activeOauthAccountRef')
    }
    if (!oauthStore) {
      throw new Error('OAuthMissingStore: connection test requires OauthStore for OAuth profile')
    }
    const credentials = oauthStore.get(ref)
    if (!credentials) {
      throw new Error(`OAuthMissingToken: no credentials for ${ref}`)
    }
    return adapter.toRequestAuth({ mode: 'oauth', credentials })
  }

  const apiKey =
    profile.apiKeySource === 'env'
      ? (profile.apiKeyEnv ? process.env[profile.apiKeyEnv] ?? '' : '')
      : profile.apiKey
  return adapter.toRequestAuth({ mode: 'api_key', apiKey })
}
