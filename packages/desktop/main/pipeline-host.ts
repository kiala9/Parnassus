import {
  EventBus,
  PiAiAgentRuntime,
  type AgentRuntime,
  type OauthStore,
  type PresetConfig,
  type ProviderConfig,
  type ProviderStoreReadable,
  type RuntimeModelDescriptor,
  type RuntimeModelResolution,
} from '@muses/writing-core'
import type { MusesEvent } from '@muses/writing-contracts'
import type { ProviderProfile, PresetProvider } from '../shared/ipc-contract'
import { providerStore } from './providers/provider-store'
import { PRESET_CATALOG } from './providers/preset-catalog'
import { broadcastApiCallLog } from './providers/api-call-logger'
import { adapterForProfile } from './providers/adapter/registry'
import { buildRuntimeModelResolution } from './providers/adapter/runtime-resolution'

let _instance: PipelineHost | null = null

interface ProviderStoreAdapterSource {
  getActive(): ProviderProfile | null
  listWithKeys(): ProviderProfile[]
}

export class ProviderStoreAdapter implements ProviderStoreReadable {
  constructor(
    private readonly inner: ProviderStoreAdapterSource,
    private readonly oauthStore?: OauthStore,
  ) {}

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
    }
  }

  resolveRuntimeModel(
    providerId: string,
    modelSlug: string,
    opts?: { readonly oauthStore?: OauthStore },
  ): RuntimeModelResolution | undefined {
    const profile = this.findProfile(providerId)
    if (!profile) return undefined
    return buildRuntimeModelResolution(
      profile,
      modelSlug,
      opts?.oauthStore ?? this.oauthStore,
    )
  }

  private findProfile(id: string): ProviderProfile | undefined {
    return this.inner.listWithKeys().find((profile) => profile.id === id)
  }
}

export class PipelineHost {
  readonly bus = new EventBus()
  /** P5-5 T8: set via setOauthStore at app boot — wires the real
   *  OauthStore singleton into every AgentRuntime built afterwards. */
  private oauthStore: OauthStore | undefined = undefined

  private constructor() {}

  static get(): PipelineHost {
    if (!_instance) _instance = new PipelineHost()
    return _instance
  }

  /** P5-5 T8: register the global OauthStore singleton (called once at
   *  app boot from main/index.ts after wireOauthHandlers). */
  setOauthStore(store: OauthStore): void {
    this.oauthStore = store
  }

  buildAgentRuntime(bus: EventBus = this.bus): AgentRuntime {
    return new PiAiAgentRuntime(
      new ProviderStoreAdapter(providerStore, this.oauthStore),
      bus,
      {
        apiCallLogHandler: broadcastApiCallLog,
        ...(this.oauthStore ? { oauthStore: this.oauthStore } : {}),
      },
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
    ...(profile.authMode !== undefined ? { authMode: profile.authMode } : {}),
    ...(profile.activeOauthAccountRef !== undefined
      ? { activeOauthAccountRef: profile.activeOauthAccountRef }
      : {}),
    ...(profile.useOauth !== undefined ? { useOauth: profile.useOauth } : {}),
    ...(profile.oauthTokenRef !== undefined ? { oauthTokenRef: profile.oauthTokenRef } : {}),
    // Ship4 B4: dialect selector — this adapter is a known drop-the-new-field
    // hazard, keep every ProviderConfig field explicit here.
    ...(profile.transport !== undefined ? { transport: profile.transport } : {}),
  }
}

function toPresetConfig(preset: PresetProvider): PresetConfig {
  return {
    id: preset.id,
    ...(preset.oauthProviderKey !== undefined ? { oauthProviderKey: preset.oauthProviderKey } : {}),
  }
}
