import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
import type { ProviderProfile } from '../../../shared/ipc-contract'
import { getOAuthProvider } from '../../oauth/oauth-providers'
import {
  buildLiveCatalogResult,
  fetchAnthropicModels,
  fetchOpenaiLikeModels,
} from '../native-catalog'
import { registryManifestCatalog } from '../model-manifest'
import {
  fetchOpenaiCodexCatalog,
  OPENAI_CODEX_CHATGPT_BACKEND_URL,
} from '../oauth-model-catalog'
import { fetchAntigravityCatalog } from '../antigravity-catalog'
import { ANTIGRAVITY_DAILY_ENDPOINT } from '../antigravity-runtime'
import type {
  AdapterLoginCallbacks,
  CatalogResult,
  ModelDescriptor,
  ProviderAdapter,
  RequestAuth,
} from './types'

function isOauthProfile(profile: ProviderProfile): boolean {
  if (profile.authMode === 'oauth') return true
  if (profile.authMode === 'api_key') return false
  return Boolean(profile.useOauth)
}

function providerKey(profile: ProviderProfile): string {
  return profile.presetId ?? profile.id
}

async function liveOpenaiLikeCatalog(
  profile: ProviderProfile,
  auth: RequestAuth,
  transport: ModelDescriptor['transport'],
  urlMode: 'official' | 'generic' = 'official',
): Promise<CatalogResult> {
  const live = await fetchOpenaiLikeModels({
    baseURL: auth.baseUrl ?? profile.baseURL,
    apiKey: auth.apiKey,
    urlMode,
  })
  return buildLiveCatalogResult({
    providerId: providerKey(profile),
    transport,
    live,
  })
}

async function liveAnthropicCatalog(
  profile: ProviderProfile,
  auth: RequestAuth,
  transport: ModelDescriptor['transport'],
): Promise<CatalogResult> {
  const live = await fetchAnthropicModels({
    baseURL: auth.baseUrl ?? profile.baseURL,
    apiKey: auth.apiKey,
    authMode: isOauthProfile(profile) ? 'oauth' : 'api_key',
  })
  return buildLiveCatalogResult({
    providerId: providerKey(profile),
    transport,
    live,
  })
}

function registryCatalog(
  profile: ProviderProfile,
  transport: ModelDescriptor['transport'],
): CatalogResult {
  const id = providerKey(profile)
  return {
    status: 'registry',
    models: registryManifestCatalog(id, transport, profile.models),
  }
}

function resolveFromProfileModels(
  profile: ProviderProfile,
  slug: string,
  transport: ModelDescriptor['transport'],
  partial: boolean,
): ModelDescriptor {
  const entry = profile.models.find((m) => m.slug === slug)
  return {
    provider: providerKey(profile),
    slug,
    displayName: entry?.name ?? slug,
    transport,
    ...(entry?.profile?.contextTokens !== undefined
      ? { contextWindow: entry.profile.contextTokens }
      : {}),
    ...(entry?.profile?.maxOutputTokens !== undefined
      ? { maxOutput: entry.profile.maxOutputTokens }
      : {}),
    ...(entry?.profile?.reasoningEfforts
      ? {
          reasoning: entry.profile.reasoningEfforts.length > 0,
          reasoningEfforts: [...entry.profile.reasoningEfforts],
        }
      : {}),
    ...(entry?.profile?.adaptiveThinking !== undefined
      ? { adaptiveThinking: entry.profile.adaptiveThinking }
      : {}),
    ...(entry?.profile?.inputModalities
      ? {
          modalities: {
            input: [...entry.profile.inputModalities],
            output: [...(entry.profile.outputModalities ?? ['text'])],
          },
        }
      : {}),
    ...(entry?.capabilities ? { capabilities: entry.capabilities } : {}),
    metadataStatus: partial || !entry ? 'partial' : 'complete',
    source: entry ? 'manifest' : 'live',
  }
}

/**
 * Unknown live model: immediately resolvable partial descriptor with fixed transport.
 * No invented reasoning/sampling support.
 */
export function resolveUnknownLiveModel(
  providerId: string,
  slug: string,
  transport: ModelDescriptor['transport'],
): ModelDescriptor {
  return {
    provider: providerId,
    slug,
    displayName: slug,
    transport,
    metadataStatus: 'partial',
    source: 'live',
  }
}

function transportForCustomProfile(
  profile: ProviderProfile,
): ModelDescriptor['transport'] {
  if (profile.transport === 'anthropic') return 'anthropic-messages'
  if (profile.transport === 'openai-responses') return 'openai-responses'
  return 'openai-chat'
}

function piOauthLogin(
  key: 'openai-codex' | 'anthropic' | 'xai' | 'google-antigravity',
  callbacks: AdapterLoginCallbacks,
): Promise<OAuthCredentials> {
  return getOAuthProvider(key).login({
    onAuth: callbacks.onAuth,
    onPrompt: callbacks.onPrompt,
    onProgress: callbacks.onProgress,
    onManualCodeInput: callbacks.onManualCodeInput,
    signal: callbacks.signal,
    ...(callbacks.notify ? { notify: callbacks.notify } : {}),
  } as Parameters<ReturnType<typeof getOAuthProvider>['login']>[0])
}

function piOauthRefresh(
  key: 'openai-codex' | 'anthropic' | 'xai' | 'google-antigravity',
  credentials: OAuthCredentials,
): Promise<OAuthCredentials> {
  return getOAuthProvider(key).refresh(credentials)
}

export { OPENAI_CODEX_CHATGPT_BACKEND_URL }

export function createOpenaiAdapter(): ProviderAdapter {
  const transport = 'openai-responses' as const
  return {
    presetId: 'openai',
    authModes: ['api_key', 'oauth'],
    oauthProviderId: 'openai-codex',
    transport,
    login: (callbacks) => piOauthLogin('openai-codex', callbacks),
    refresh: (credentials) => piOauthRefresh('openai-codex', credentials),
    toRequestAuth(input): RequestAuth {
      if (input.mode === 'api_key') return { apiKey: input.apiKey }
      // OAuth Codex: pin ChatGPT backend so partial/unknown slugs never inherit
      // profile.baseURL (Platform API) when building ModelHandle.baseUrl.
      return {
        apiKey: input.credentials.access,
        baseUrl: OPENAI_CODEX_CHATGPT_BACKEND_URL,
      }
    },
    async fetchCatalog(profile, auth) {
      // ChatGPT OAuth exposes an account-aware Codex catalog. Its visibility
      // field, not pi-ai's generated registry, owns the selectable model set.
      if (isOauthProfile(profile)) {
        return fetchOpenaiCodexCatalog({
          apiKey: auth.apiKey,
          baseURL: auth.baseUrl ?? OPENAI_CODEX_CHATGPT_BACKEND_URL,
        })
      }
      return liveOpenaiLikeCatalog(profile, auth, transport)
    },
    resolveModel: (profile, slug) => {
      const entry = profile.models.find((m) => m.slug === slug)
      if (!entry) return resolveUnknownLiveModel(providerKey(profile), slug, transport)
      return resolveFromProfileModels(profile, slug, transport, false)
    },
  }
}

export function createAnthropicAdapter(): ProviderAdapter {
  const transport = 'anthropic-messages' as const
  return {
    presetId: 'anthropic',
    authModes: ['api_key', 'oauth'],
    oauthProviderId: 'anthropic',
    transport,
    login: (callbacks) => piOauthLogin('anthropic', callbacks),
    refresh: (credentials) => piOauthRefresh('anthropic', credentials),
    toRequestAuth(input): RequestAuth {
      if (input.mode === 'api_key') return { apiKey: input.apiKey }
      return { apiKey: input.credentials.access }
    },
    async fetchCatalog(profile, auth) {
      return liveAnthropicCatalog(profile, auth, transport)
    },
    resolveModel: (profile, slug) => {
      const entry = profile.models.find((m) => m.slug === slug)
      if (!entry) return resolveUnknownLiveModel(providerKey(profile), slug, transport)
      return resolveFromProfileModels(profile, slug, transport, false)
    },
  }
}

/** Official xAI Responses endpoint — adapter seam pins this (not profile.baseURL). */
export const XAI_OFFICIAL_BASE_URL = 'https://api.x.ai/v1'

export function createXaiAdapter(): ProviderAdapter {
  const transport = 'openai-responses' as const
  return {
    presetId: 'xai',
    authModes: ['api_key', 'oauth'],
    oauthProviderId: 'xai',
    transport,
    login: (callbacks) => piOauthLogin('xai', callbacks),
    refresh: (credentials) => piOauthRefresh('xai', credentials),
    toRequestAuth(input): RequestAuth {
      // Oracle / research rail must receive validated official baseUrl (bozo #97942).
      if (input.mode === 'api_key') {
        return { apiKey: input.apiKey, baseUrl: XAI_OFFICIAL_BASE_URL }
      }
      return { apiKey: input.credentials.access, baseUrl: XAI_OFFICIAL_BASE_URL }
    },
    async fetchCatalog(profile, auth) {
      // PENDING(xai-oauth-live-catalog): replace the pinned registry path with
      // an account-aware live catalog once a verified xAI OAuth model-list
      // endpoint/contract is available. API-key accounts already use /v1/models.
      if (isOauthProfile(profile)) return registryCatalog(profile, transport)
      return liveOpenaiLikeCatalog(profile, auth, transport)
    },
    resolveModel: (profile, slug) => {
      const entry = profile.models.find((m) => m.slug === slug)
      if (!entry) return resolveUnknownLiveModel(providerKey(profile), slug, transport)
      return resolveFromProfileModels(profile, slug, transport, true)
    },
  }
}

export function createAntigravityAdapter(): ProviderAdapter {
  const transport = 'google-gemini-cli' as const
  return {
    presetId: 'antigravity',
    authModes: ['oauth'],
    oauthProviderId: 'google-antigravity',
    transport,
    login: (callbacks) => piOauthLogin('google-antigravity', callbacks),
    refresh: (credentials) => piOauthRefresh('google-antigravity', credentials),
    toRequestAuth(input): RequestAuth {
      if (input.mode === 'api_key') {
        throw new Error('AntigravityOAuthOnly: api_key auth is not accepted')
      }
      const projectId =
        typeof input.credentials.projectId === 'string' ? input.credentials.projectId : undefined
      if (!projectId) throw new Error('Antigravity credentials missing projectId')
      return {
        apiKey: JSON.stringify({ token: input.credentials.access, projectId }),
        projectId,
        baseUrl: ANTIGRAVITY_DAILY_ENDPOINT,
      }
    },
    async fetchCatalog(profile, auth) {
      return fetchAntigravityCatalog({
        apiKey: auth.apiKey,
        ...(auth.projectId ? { projectId: auth.projectId } : {}),
        baseURL: auth.baseUrl ?? profile.baseURL,
      })
    },
    resolveModel: (profile, slug) => {
      const entry = profile.models.find((m) => m.slug === slug)
      if (!entry) return resolveUnknownLiveModel(providerKey(profile), slug, transport)
      return resolveFromProfileModels(profile, slug, transport, true)
    },
  }
}

export function createGenericOpenaiChatAdapter(presetId: string): ProviderAdapter {
  const defaultTransport = 'openai-chat' as const
  return {
    presetId,
    authModes: ['api_key'],
    transport: defaultTransport,
    async login() {
      throw new Error(`AdapterOAuthUnsupported: preset '${presetId}' has no OAuth`)
    },
    async refresh() {
      throw new Error(`AdapterOAuthUnsupported: preset '${presetId}' has no OAuth`)
    },
    toRequestAuth(input): RequestAuth {
      if (input.mode === 'oauth') {
        throw new Error(`AdapterOAuthUnsupported: preset '${presetId}' has no OAuth`)
      }
      return { apiKey: input.apiKey }
    },
    async fetchCatalog(profile, auth) {
      const transport = transportForCustomProfile(profile)
      // Custom/proxy: OpenAI-like live fetch without forced /v1; preserve transport.
      return liveOpenaiLikeCatalog(profile, auth, transport, 'generic')
    },
    resolveModel: (profile, slug) => {
      const transport = transportForCustomProfile(profile)
      const entry = profile.models.find((m) => m.slug === slug)
      if (!entry) return resolveUnknownLiveModel(providerKey(profile), slug, transport)
      return resolveFromProfileModels(profile, slug, transport, true)
    },
  }
}

/** Resolve adapter that owns a given OAuth provider key. */
export function adapterForOauthProvider(key: string): ProviderAdapter {
  switch (key) {
    case 'openai-codex':
      return createOpenaiAdapter()
    case 'anthropic':
      return createAnthropicAdapter()
    case 'xai':
      return createXaiAdapter()
    case 'google-antigravity':
      return createAntigravityAdapter()
    default:
      throw new Error(`AdapterOAuthUnsupported: no adapter for oauth provider '${key}'`)
  }
}
