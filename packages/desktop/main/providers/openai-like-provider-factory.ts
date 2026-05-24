/**
 * Convert a ProviderProfile into a configured OpenAILikeClient instance.
 * The factory is the ONLY place where decrypted API keys leave the
 * ProviderStore boundary — all other code paths see redacted profiles.
 */

import { OpenAILikeClient } from '@muses/writing-core'
import type { ProviderProfile } from '../../shared/ipc-contract'

export function createClientFromProfile(profile: ProviderProfile): OpenAILikeClient {
  return new OpenAILikeClient({
    baseURL: profile.baseURL,
    apiKey: profile.apiKey,
  })
}
