import {
  EventBus,
  PiAiAgentRuntime,
  type AgentRuntime,
  type PresetConfig,
  type ProviderConfig,
  type ProviderStoreReadable,
} from '@muses/writing-core'
import type { MusesEvent } from '@muses/writing-contracts'
import type { ProviderProfile, PresetProvider } from '../shared/ipc-contract'
import { providerStore } from './providers/provider-store'
import { PRESET_CATALOG } from './providers/preset-catalog'
import { broadcastApiCallLog } from './providers/api-call-logger'

let _instance: PipelineHost | null = null

interface ProviderStoreAdapterSource {
  getActive(): ProviderProfile | null
  listWithKeys(): ProviderProfile[]
}

export class ProviderStoreAdapter implements ProviderStoreReadable {
  constructor(private readonly inner: ProviderStoreAdapterSource) {}

  get(id: string): ProviderConfig | undefined {
    const profile = this.findProfile(id)
    return profile ? toProviderConfig(profile) : undefined
  }

  getActive(): ProviderConfig | undefined {
    const active = this.inner.getActive()
    if (!active) return undefined
    return this.get(active.id) ?? toProviderConfig(active)
  }

  getPreset(id: string): PresetConfig | undefined {
    const preset = PRESET_CATALOG.find((candidate) => candidate.id === id)
    return preset ? toPresetConfig(preset) : undefined
  }

  private findProfile(id: string): ProviderProfile | undefined {
    return this.inner.listWithKeys().find((profile) => profile.id === id)
  }
}

export class PipelineHost {
  readonly bus = new EventBus()

  private constructor() {}

  static get(): PipelineHost {
    if (!_instance) _instance = new PipelineHost()
    return _instance
  }

  buildAgentRuntime(bus: EventBus = this.bus): AgentRuntime {
    return new PiAiAgentRuntime(
      new ProviderStoreAdapter(providerStore),
      bus,
      { apiCallLogHandler: broadcastApiCallLog },
    )
  }

  emitMockEvent(event: MusesEvent): void {
    this.bus.emit(event)
  }
}

function toProviderConfig(profile: ProviderProfile): ProviderConfig {
  const useOauth = optionalBooleanField(profile, 'useOauth')
  const oauthTokenRef = optionalStringField(profile, 'oauthTokenRef')
  return {
    id: profile.id,
    kind: profile.kind,
    ...(profile.presetId !== undefined ? { presetId: profile.presetId } : {}),
    baseURL: profile.baseURL,
    apiKeySource: profile.apiKeySource,
    ...(profile.apiKeyEnv !== undefined ? { apiKeyEnv: profile.apiKeyEnv } : {}),
    apiKey: profile.apiKey,
    ...(useOauth !== undefined ? { useOauth } : {}),
    ...(oauthTokenRef !== undefined ? { oauthTokenRef } : {}),
  }
}

function toPresetConfig(preset: PresetProvider): PresetConfig {
  const oauthProviderKey = optionalOauthProviderKey(preset)
  return {
    id: preset.id,
    ...(oauthProviderKey !== undefined ? { oauthProviderKey } : {}),
  }
}

function optionalBooleanField(value: unknown, key: string): boolean | undefined {
  const field = fieldValue(value, key)
  return typeof field === 'boolean' ? field : undefined
}

function optionalStringField(value: unknown, key: string): string | undefined {
  const field = fieldValue(value, key)
  return typeof field === 'string' ? field : undefined
}

function optionalOauthProviderKey(value: unknown): PresetConfig['oauthProviderKey'] {
  const field = fieldValue(value, 'oauthProviderKey')
  return field === 'openai-codex' ||
    field === 'github-copilot' ||
    field === 'vertex-ai'
    ? field
    : undefined
}

function fieldValue(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
