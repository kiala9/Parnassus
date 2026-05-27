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

// P5-5 T1: shim helpers (optionalBooleanField/optionalStringField/
// optionalOauthProviderKey/fieldValue/isRecord) removed — ProviderProfile
// and PresetProvider now carry the OAuth fields as explicit type members,
// so we read them directly.
function toProviderConfig(profile: ProviderProfile): ProviderConfig {
  return {
    id: profile.id,
    kind: profile.kind,
    ...(profile.presetId !== undefined ? { presetId: profile.presetId } : {}),
    baseURL: profile.baseURL,
    apiKeySource: profile.apiKeySource,
    ...(profile.apiKeyEnv !== undefined ? { apiKeyEnv: profile.apiKeyEnv } : {}),
    apiKey: profile.apiKey,
    ...(profile.useOauth !== undefined ? { useOauth: profile.useOauth } : {}),
    ...(profile.oauthTokenRef !== undefined ? { oauthTokenRef: profile.oauthTokenRef } : {}),
  }
}

function toPresetConfig(preset: PresetProvider): PresetConfig {
  return {
    id: preset.id,
    ...(preset.oauthProviderKey !== undefined ? { oauthProviderKey: preset.oauthProviderKey } : {}),
  }
}
