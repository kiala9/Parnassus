/**
 * P9 Provider Core — ProviderAdapter boundary.
 * Catalog/ModelDescriptor types live in shared/catalog-types.ts (SSOT).
 */
import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
import type { ProviderProfile } from '../../../shared/ipc-contract'
import type {
  CatalogResult,
  ModelDescriptor,
} from '../../../shared/catalog-types'
import type {
  CoreProviderPresetId,
  ProviderAuthMode,
  ProviderOauthId,
  ProviderTransportId,
} from '../../../shared/provider-ids'

export type {
  CoreProviderPresetId,
  ProviderAuthMode,
  ProviderOauthId,
  ProviderTransportId,
} from '../../../shared/provider-ids'

export type {
  CatalogErrorCategory,
  CatalogFetchStatus,
  CatalogResult,
  ModelDescriptor,
  ModelModality,
  ProviderFetchModelsResponse,
} from '../../../shared/catalog-types'

export interface RequestAuth {
  /** Bearer token, API key, or Antigravity JSON `{token,projectId}`. */
  readonly apiKey: string
  readonly headers?: Readonly<Record<string, string>>
  readonly baseUrl?: string
  /** Antigravity / Cloud Code Assist project id when known. */
  readonly projectId?: string
}

/** Login callback surface shared with OauthFlow / pi-ai oauth providers. */
export interface AdapterLoginCallbacks {
  onAuth: (info: { url: string; instructions?: string }) => void
  onPrompt: (prompt: { message: string }) => Promise<string>
  onProgress?: (message: string) => void
  onManualCodeInput?: () => Promise<string>
  /** xAI device-code progress (optional; adapters may also map to onAuth). */
  notify?: (event: {
    type: 'device_code'
    userCode: string
    verificationUri: string
    intervalSeconds?: number
    expiresInSeconds?: number
  }) => void
  signal?: AbortSignal
}

export interface ProviderAdapter {
  readonly presetId: CoreProviderPresetId | string
  readonly authModes: ReadonlyArray<ProviderAuthMode>
  readonly oauthProviderId?: ProviderOauthId
  /** Fixed transport for this adapter's OAuth / default request path. */
  readonly transport: ProviderTransportId
  login(callbacks: AdapterLoginCallbacks): Promise<OAuthCredentials>
  refresh(credentials: OAuthCredentials): Promise<OAuthCredentials>
  toRequestAuth(
    input:
      | { readonly mode: 'api_key'; readonly apiKey: string }
      | { readonly mode: 'oauth'; readonly credentials: OAuthCredentials },
  ): RequestAuth
  fetchCatalog(profile: ProviderProfile, auth: RequestAuth): Promise<CatalogResult>
  resolveModel(
    profile: ProviderProfile,
    slug: string,
    auth?: RequestAuth,
  ): ModelDescriptor
}
