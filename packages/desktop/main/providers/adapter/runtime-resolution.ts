/**
 * Desktop-owned runtime model resolution: adapter.resolveModel +
 * adapter.toRequestAuth → exact pi api/provider + request auth for writing-core.
 */
import { getModel as piGetModel } from '@earendil-works/pi-ai'
import type { OauthCredentials, RuntimeModelResolution } from '@muses/writing-core'
import type { OauthStore } from '../../oauth/oauth-store'
import type { ProviderProfile } from '../../../shared/ipc-contract'
import { listManifestDescriptors } from '../model-manifest'
import { resolveConnectionAuth } from './connection-auth'
import { adapterForProfile } from './registry'
import type { ModelDescriptor, ProviderAdapter, RequestAuth } from './types'

type LooseGetModel = (provider: string, modelId: string) => { api?: string } | undefined
const looseGetModel = piGetModel as unknown as LooseGetModel

type OauthProviderKey = NonNullable<RuntimeModelResolution['oauth']>['providerKey']

export function mapDescriptorToRuntimeApi(
  descriptor: ModelDescriptor,
  oauthProviderId?: string,
): RuntimeModelResolution['api'] {
  if (oauthProviderId === 'openai-codex' && descriptor.transport === 'openai-responses') {
    return 'openai-codex-responses'
  }
  if (descriptor.transport === 'openai-chat') return 'openai-completions'
  return descriptor.transport
}

export function mapDescriptorToPiProvider(
  descriptor: ModelDescriptor,
  profile: ProviderProfile,
  oauthProviderId?: string,
): string {
  if (oauthProviderId === 'google-antigravity') return 'google-antigravity'
  if (oauthProviderId === 'openai-codex') return 'openai-codex'
  if (oauthProviderId) return oauthProviderId
  return profile.presetId ?? profile.id
}

/**
 * Overlay checked-in metadata before consulting pi-ai. A pinned-registry miss
 * must not downgrade a model that the versioned manifest explicitly knows:
 * that would make getModelHandle treat newly released models as unknown and
 * strip their reasoning/sampling options at dispatch.
 */
export function enrichDescriptorRegistryStatus(
  adapter: ProviderAdapter,
  profile: ProviderProfile,
  slug: string,
  descriptor: ModelDescriptor,
): ModelDescriptor {
  const manifest =
    profile.kind === 'preset' && profile.presetId
      ? listManifestDescriptors(profile.presetId).find((candidate) => candidate.slug === slug)
      : undefined
  const enriched = manifest
    ? {
        ...manifest,
        ...descriptor,
        provider: descriptor.provider,
        transport: descriptor.transport,
        displayName:
          descriptor.displayName === slug ? manifest.displayName : descriptor.displayName,
        metadataStatus: 'complete' as const,
      }
    : descriptor
  const lookupKey = (() => {
    const isOauth =
      profile.authMode === 'oauth'
      || (profile.authMode !== 'api_key' && Boolean(profile.useOauth))
    if (isOauth && adapter.oauthProviderId) return adapter.oauthProviderId
    if (profile.kind === 'preset' && profile.presetId) return profile.presetId
    return profile.id
  })()
  const piHit = looseGetModel(lookupKey, slug)
  if (piHit) {
    return {
      ...enriched,
      metadataStatus: 'complete',
      source: 'registry',
    }
  }
  if (manifest) return enriched
  // Account-aware/live catalog entries are stamped complete when persisted.
  // A pinned pi-ai miss must not downgrade that explicitly upstream-owned
  // metadata; legacy/manual entries without the stamp remain honest partials.
  const persistedEntry = profile.models.find((model) => model.slug === slug)
  if (persistedEntry?.metadataStatus === 'complete') return descriptor
  return {
    ...enriched,
    metadataStatus: 'partial',
    source: 'live',
  }
}

export function buildRuntimeModelResolution(
  profile: ProviderProfile,
  modelSlug: string,
  oauthStore?: Pick<OauthStore, 'get' | 'refresh'> | undefined,
): RuntimeModelResolution {
  const adapter = adapterForProfile(profile)
  const auth: RequestAuth = resolveConnectionAuth(
    profile,
    oauthStore as OauthStore | undefined,
  )
  const raw = adapter.resolveModel(profile, modelSlug, auth)
  const descriptor = enrichDescriptorRegistryStatus(adapter, profile, modelSlug, raw)

  // Codex / Antigravity oauthProviderId remaps are OAuth-only. Passing them
  // for API-key OpenAI incorrectly yields openai-codex-responses (#94463).
  const isOauth =
    profile.authMode === 'oauth'
    || (profile.authMode !== 'api_key' && Boolean(profile.useOauth))
  const oauthProviderId = isOauth ? adapter.oauthProviderId : undefined
  const api = mapDescriptorToRuntimeApi(descriptor, oauthProviderId)
  const provider = mapDescriptorToPiProvider(descriptor, profile, oauthProviderId)
  const tokenRef = profile.activeOauthAccountRef ?? profile.oauthTokenRef

  const formatRequestAuth = (credentials: OauthCredentials) => {
    if (!adapter.oauthProviderId) {
      throw new Error('formatRequestAuth requires an OAuth adapter')
    }
    const next = adapter.toRequestAuth({ mode: 'oauth', credentials })
    return {
      apiKey: next.apiKey,
      ...(next.headers ? { headers: next.headers } : {}),
      ...(next.baseUrl ? { baseUrl: next.baseUrl } : {}),
    }
  }

  return {
    api,
    provider,
    transport: descriptor.transport,
    metadataStatus: descriptor.metadataStatus,
    source: descriptor.source,
    displayName: descriptor.displayName,
    ...(descriptor.contextWindow !== undefined ? { contextWindow: descriptor.contextWindow } : {}),
    ...(descriptor.maxOutput !== undefined ? { maxOutput: descriptor.maxOutput } : {}),
    ...(descriptor.reasoning !== undefined ? { reasoning: descriptor.reasoning } : {}),
    ...(descriptor.reasoningEfforts
      ? { reasoningEfforts: [...descriptor.reasoningEfforts] }
      : {}),
    ...(descriptor.adaptiveThinking !== undefined
      ? { adaptiveThinking: descriptor.adaptiveThinking }
      : {}),
    auth: {
      apiKey: auth.apiKey,
      ...(auth.headers ? { headers: auth.headers } : {}),
      ...(auth.baseUrl ? { baseUrl: auth.baseUrl } : {}),
      ...(auth.projectId ? { projectId: auth.projectId } : {}),
    },
    ...(isOauth && tokenRef && adapter.oauthProviderId
      ? {
          oauth: {
            providerKey: adapter.oauthProviderId as OauthProviderKey,
            tokenRef,
          },
          formatRequestAuth,
        }
      : {}),
  }
}
