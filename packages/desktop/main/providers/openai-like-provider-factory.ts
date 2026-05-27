import {
  EventBus,
  PiAiAgentRuntime,
  type AgentMessage,
  type ProviderConfig,
  type ProviderStoreReadable,
  type PresetConfig,
} from '@muses/writing-core'
import type { ResolvedRoute } from '@muses/writing-contracts'
import type { ProviderProfile } from '../../shared/ipc-contract'
import { PRESET_CATALOG } from './preset-catalog'
import { broadcastApiCallLog } from './api-call-logger'

export interface ProviderTestClient {
  chat(
    messages: ReadonlyArray<AgentMessage>,
    route: ResolvedRoute,
  ): Promise<{ readonly content: string }>
}

export function createClientFromProfile(profile: ProviderProfile): ProviderTestClient {
  const runtime = new PiAiAgentRuntime(
    new SingleProfileStore(profile),
    new EventBus(),
    { apiCallLogHandler: broadcastApiCallLog },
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
    return preset ? { id: preset.id } : undefined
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
  }
}
