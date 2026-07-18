import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
import type { ProviderProfile } from '../../../shared/ipc-contract'
import { fetchUpstreamModels } from '../model-fetcher'
import { getOAuthProvider } from '../../oauth/oauth-providers'
import type {
  AdapterLoginCallbacks,
  ModelDescriptor,
  ProviderAdapter,
  RequestAuth,
} from './types'

async function catalogFromFetcher(
  profile: ProviderProfile,
  auth: RequestAuth,
  transport: ModelDescriptor['transport'],
): Promise<ModelDescriptor[]> {
  const result = await fetchUpstreamModels({
    ...profile,
    apiKeySource: 'manual',
    apiKey: auth.apiKey,
    ...(auth.baseUrl ? { baseURL: auth.baseUrl } : {}),
  })
  if (!result.ok) {
    throw new Error(result.error)
  }
  return result.slugs.map((slug) => ({
    provider: profile.presetId ?? profile.id,
    slug,
    displayName: slug,
    transport,
    metadataStatus: 'partial' as const,
    source: 'live' as const,
  }))
}

function resolveFromProfileModels(
  profile: ProviderProfile,
  slug: string,
  transport: ModelDescriptor['transport'],
  partial: boolean,
): ModelDescriptor {
  const entry = profile.models.find((m) => m.slug === slug)
  return {
    provider: profile.presetId ?? profile.id,
    slug,
    displayName: entry?.name ?? slug,
    transport,
    ...(entry?.profile?.contextTokens !== undefined
      ? { contextWindow: entry.profile.contextTokens }
      : {}),
    ...(entry?.capabilities ? { capabilities: entry.capabilities } : {}),
    metadataStatus: partial || !entry ? 'partial' : 'complete',
    source: entry ? 'manifest' : 'live',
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
    // xAI device-code uses AdapterLoginCallbacks.notify; OauthFlow without
    // notify still falls back to onAuth inside loginXai.
    ...(callbacks.notify ? { notify: callbacks.notify } : {}),
  } as Parameters<ReturnType<typeof getOAuthProvider>['login']>[0])
}

function piOauthRefresh(
  key: 'openai-codex' | 'anthropic' | 'xai' | 'google-antigravity',
  credentials: OAuthCredentials,
): Promise<OAuthCredentials> {
  return getOAuthProvider(key).refresh(credentials)
}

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
      return { apiKey: input.credentials.access }
    },
    fetchCatalog: (profile, auth) => catalogFromFetcher(profile, auth, transport),
    resolveModel: (profile, slug) => resolveFromProfileModels(profile, slug, transport, false),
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
    fetchCatalog: (profile, auth) => catalogFromFetcher(profile, auth, transport),
    resolveModel: (profile, slug) => resolveFromProfileModels(profile, slug, transport, false),
  }
}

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
      if (input.mode === 'api_key') return { apiKey: input.apiKey }
      return { apiKey: input.credentials.access }
    },
    fetchCatalog: (profile, auth) => catalogFromFetcher(profile, auth, transport),
    resolveModel: (profile, slug) => resolveFromProfileModels(profile, slug, transport, true),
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
      }
    },
    async fetchCatalog(profile) {
      return profile.models
        .filter((m) => m.enabled)
        .map((m) => ({
          provider: 'antigravity',
          slug: m.slug,
          displayName: m.name,
          transport,
          metadataStatus: 'partial' as const,
          source: 'manifest' as const,
          ...(m.capabilities ? { capabilities: m.capabilities } : {}),
        }))
    },
    resolveModel: (profile, slug) => resolveFromProfileModels(profile, slug, transport, true),
  }
}

export function createGenericOpenaiChatAdapter(presetId: string): ProviderAdapter {
  const transport = 'openai-chat' as const
  return {
    presetId,
    authModes: ['api_key'],
    transport,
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
    fetchCatalog: (profile, auth) =>
      catalogFromFetcher(profile, auth, transportForCustomProfile(profile)),
    resolveModel: (profile, slug) =>
      resolveFromProfileModels(profile, slug, transportForCustomProfile(profile), true),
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
