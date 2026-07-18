import {
  EventBus,
  PiAiAgentRuntime,
  type AgentMessage,
  type OauthStore,
  type ProviderConfig,
  type ProviderStoreReadable,
  type PresetConfig,
  type RuntimeModelDescriptor,
} from '@muses/writing-core'
import type { ResolvedRoute } from '@muses/writing-contracts'
import type { ProviderProfile } from '../../shared/ipc-contract'
import { PRESET_CATALOG } from './preset-catalog'
import { broadcastApiCallLog } from './api-call-logger'
import { adapterForProfile } from './adapter/registry'

export interface ProviderTestClient {
  chat(
    messages: ReadonlyArray<AgentMessage>,
    route: ResolvedRoute,
  ): Promise<{ readonly content: string }>
}

export function createClientFromProfile(
  profile: ProviderProfile,
  oauthStore?: OauthStore,
): ProviderTestClient {
  const runtime = new PiAiAgentRuntime(
    new SingleProfileStore(profile),
    new EventBus(),
    {
      apiCallLogHandler: broadcastApiCallLog,
      ...(oauthStore ? { oauthStore } : {}),
    },
  )
  return {
    async chat(messages, route) {
      const result = await runtime.execute({
        agent: 'chat',
        stage: 'chat',
        bookId: 'provider-test',
        messages,
        route: {
          ...route,
          provider: profile.id,
        },
      })
      return { content: result.content }
    },
  }
}

class SingleProfileStore implements ProviderStoreReadable {
  constructor(private readonly profile: ProviderProfile) {}

  get(id: string): ProviderConfig | undefined {
    return id === this.profile.id ? toProviderConfig(this.profile) : undefined
  }

  getActive(): ProviderConfig | undefined {
    return toProviderConfig(this.profile)
  }

  getPreset(id: string): PresetConfig | undefined {
    const preset = PRESET_CATALOG.find((candidate) => candidate.id === id)
    if (!preset) return undefined
    return {
      id: preset.id,
      ...(preset.oauthProviderKey ? { oauthProviderKey: preset.oauthProviderKey } : {}),
    }
  }

  resolveModelDescriptor(
    _providerId: string,
    modelSlug: string,
  ): RuntimeModelDescriptor | undefined {
    const descriptor = adapterForProfile(this.profile).resolveModel(this.profile, modelSlug)
    return {
      transport: descriptor.transport,
      metadataStatus: descriptor.metadataStatus,
      ...(descriptor.displayName !== undefined ? { displayName: descriptor.displayName } : {}),
      ...(descriptor.contextWindow !== undefined ? { contextWindow: descriptor.contextWindow } : {}),
      ...(descriptor.maxOutput !== undefined ? { maxOutput: descriptor.maxOutput } : {}),
      ...(descriptor.reasoning !== undefined ? { reasoning: descriptor.reasoning } : {}),
    }
  }
}

function toProviderConfig(profile: ProviderProfile): ProviderConfig {
  return {
    id: profile.id,
    kind: profile.kind,
    ...(profile.presetId !== undefined ? { presetId: profile.presetId } : {}),
    baseURL: profile.baseURL,
    apiKeySource: profile.apiKeySource,
    ...(profile.apiKeyEnv !== undefined ? { apiKeyEnv: profile.apiKeyEnv } : {}),
    apiKey: profile.apiKey,
    ...(profile.authMode !== undefined ? { authMode: profile.authMode } : {}),
    ...(profile.activeOauthAccountRef !== undefined
      ? { activeOauthAccountRef: profile.activeOauthAccountRef }
      : {}),
    ...(profile.useOauth !== undefined ? { useOauth: profile.useOauth } : {}),
    ...(profile.oauthTokenRef !== undefined ? { oauthTokenRef: profile.oauthTokenRef } : {}),
    ...(profile.transport !== undefined ? { transport: profile.transport } : {}),
  }
}
