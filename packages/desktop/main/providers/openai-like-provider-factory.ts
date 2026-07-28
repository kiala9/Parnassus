import {
  EventBus,
  PiAiAgentRuntime,
  type AgentMessage,
  type OauthStore,
  type ProviderConfig,
  type ProviderStoreReadable,
  type PresetConfig,
  type RuntimeModelDescriptor,
  type RuntimeModelResolution,
} from '@muses/writing-core'
import type { ResolvedRoute } from '@muses/writing-contracts'
import type { ProviderProfile } from '../../shared/ipc-contract'
import { PRESET_CATALOG } from './preset-catalog'
import { broadcastApiCallLog } from './api-call-logger'
import { buildRuntimeModelResolution } from './adapter/runtime-resolution'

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
    new SingleProfileStore(profile, oauthStore),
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

export class SingleProfileStore implements ProviderStoreReadable {
  constructor(
    private readonly profile: ProviderProfile,
    private readonly oauthStore?: OauthStore,
  ) {}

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
    providerId: string,
    modelSlug: string,
  ): RuntimeModelDescriptor | undefined {
    const full = this.resolveRuntimeModel(providerId, modelSlug)
    if (!full) return undefined
    return {
      transport: full.transport,
      metadataStatus: full.metadataStatus,
      ...(full.displayName !== undefined ? { displayName: full.displayName } : {}),
      ...(full.contextWindow !== undefined ? { contextWindow: full.contextWindow } : {}),
      ...(full.maxOutput !== undefined ? { maxOutput: full.maxOutput } : {}),
      ...(full.reasoning !== undefined ? { reasoning: full.reasoning } : {}),
      ...(full.reasoningEfforts ? { reasoningEfforts: [...full.reasoningEfforts] } : {}),
      ...(full.adaptiveThinking !== undefined
        ? { adaptiveThinking: full.adaptiveThinking }
        : {}),
    }
  }

  resolveRuntimeModel(
    _providerId: string,
    modelSlug: string,
    opts?: { readonly oauthStore?: OauthStore },
  ): RuntimeModelResolution | undefined {
    return buildRuntimeModelResolution(
      this.profile,
      modelSlug,
      opts?.oauthStore ?? this.oauthStore,
    )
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
