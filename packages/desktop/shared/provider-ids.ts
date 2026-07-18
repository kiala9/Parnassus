/**
 * P9 Provider Core — distinct identifier namespaces.
 * Do not conflate preset / OAuth provider / transport ids.
 */

export type ProviderOauthId =
  | 'openai-codex'
  | 'anthropic'
  | 'xai'
  | 'google-antigravity'

/** Builtin presets that own a dedicated ProviderAdapter in Task 1A. */
export type CoreProviderPresetId = 'openai' | 'anthropic' | 'xai' | 'antigravity'

/** Request/stream transport ids used by ModelDescriptor + model handles. */
export type ProviderTransportId =
  | 'openai-chat'
  | 'openai-responses'
  | 'anthropic-messages'
  | 'google-gemini-cli'

export type ProviderAuthMode = 'api_key' | 'oauth'

export const CORE_PROVIDER_PRESET_IDS = [
  'openai',
  'anthropic',
  'xai',
  'antigravity',
] as const satisfies ReadonlyArray<CoreProviderPresetId>

export const PROVIDER_OAUTH_IDS = [
  'openai-codex',
  'anthropic',
  'xai',
  'google-antigravity',
] as const satisfies ReadonlyArray<ProviderOauthId>

export const PROVIDER_TRANSPORT_IDS = [
  'openai-chat',
  'openai-responses',
  'anthropic-messages',
  'google-gemini-cli',
] as const satisfies ReadonlyArray<ProviderTransportId>
