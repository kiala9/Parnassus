import {
  EventBus,
  PiAiAgentRuntime,
  type AgentRuntime,
  type AgentRuntimeRequest,
  type AgentRuntimeResult,
  type AgentRuntimeStreamCallbacks,
  type OauthStore,
  type PresetConfig,
  type ProviderConfig,
  type ProviderStoreReadable,
  type RuntimeModelDescriptor,
  type RuntimeModelResolution,
} from '@muses/writing-core'
import type { MusesEvent, ResolvedRoute } from '@muses/writing-contracts'
import type { ProviderProfile, PresetProvider } from '../shared/ipc-contract'
import { providerStore } from './providers/provider-store'
import { PRESET_CATALOG } from './providers/preset-catalog'
import { broadcastApiCallLog } from './providers/api-call-logger'
import { buildRuntimeModelResolution } from './providers/adapter/runtime-resolution'

let _instance: PipelineHost | null = null

/** Stable error `code` thrown when a registered book is blocked for generation. */
export const GENERATION_BLOCKED_CODE = 'generation_blocked' as const

export interface BookGenerationReadinessBlocker {
  readonly code: string
  readonly message: string
}

/**
 * Book-scoped generation readiness for PipelineHost runtime guard.
 * Unregistered bookIds are intentionally allowed (Oracle scratch / no-book).
 */
export type BookGenerationReadiness =
  | { readonly status: 'complete' }
  | {
      readonly status: 'blocked'
      readonly blockers: readonly BookGenerationReadinessBlocker[]
    }

export interface GenerationBlockedError extends Error {
  readonly code: typeof GENERATION_BLOCKED_CODE
  readonly bookId: string
  readonly blockers: readonly BookGenerationReadinessBlocker[]
}

function isBookGenerationReadinessBlocker(
  value: unknown,
): value is BookGenerationReadinessBlocker {
  if (typeof value !== 'object' || value === null) return false
  const blocker = value as Record<string, unknown>
  return typeof blocker.code === 'string' && typeof blocker.message === 'string'
}

/**
 * Narrow book-scoped generation blocked errors.
 * Codex readiness may also use `code: 'generation_blocked'` without bookId/
 * blockers — those must NOT match (avoid false positives at desktop boundary).
 */
export function isBookGenerationBlockedError(
  error: unknown,
): error is GenerationBlockedError {
  if (!(error instanceof Error)) return false
  const candidate = error as Error & Record<string, unknown>
  if (candidate.code !== GENERATION_BLOCKED_CODE) return false
  if (typeof candidate.bookId !== 'string' || candidate.bookId.length === 0) {
    return false
  }
  if (!Array.isArray(candidate.blockers)) return false
  return candidate.blockers.every(isBookGenerationReadinessBlocker)
}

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
      ...(full.reasoningEfforts ? { reasoningEfforts: [...full.reasoningEfforts] } : {}),
      ...(full.adaptiveThinking !== undefined
        ? { adaptiveThinking: full.adaptiveThinking }
        : {}),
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

  /**
   * Live bookId → readiness. Looked up on every execute/stream — never
   * snapshotted into a built runtime (so set/update/clear is visible immediately).
   */
  private readonly generationReadinessByBookId = new Map<
    string,
    BookGenerationReadiness
  >()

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

  /**
   * Resolve a Composer-selected model through the same adapter-owned path used
   * by PiAiAgentRuntime. Keeping capability gating on this resolution prevents
   * a newly fetched OAuth model from working at dispatch time while being
   * incorrectly treated as tool-less by a stale pinned pi-ai registry.
   */
  resolveRuntimeModel(
    providerId: string,
    modelSlug: string,
  ): RuntimeModelResolution | undefined {
    return new ProviderStoreAdapter(providerStore, this.oauthStore)
      .resolveRuntimeModel(providerId, modelSlug)
  }

  /**
   * Register or replace generation readiness for a book.
   * BookManager (later) will set `blocked` on load, then `complete` after ensure.
   */
  setBookGenerationReadiness(
    bookId: string,
    readiness: BookGenerationReadiness,
  ): void {
    this.generationReadinessByBookId.set(bookId, readiness)
  }

  /** Alias of set — upsert readiness for an already-registered or new bookId. */
  updateBookGenerationReadiness(
    bookId: string,
    readiness: BookGenerationReadiness,
  ): void {
    this.setBookGenerationReadiness(bookId, readiness)
  }

  /** Remove readiness entry → unknown bookId semantics (allow / scratch). */
  clearBookGenerationReadiness(bookId: string): void {
    this.generationReadinessByBookId.delete(bookId)
  }

  buildAgentRuntime(bus: EventBus = this.bus): AgentRuntime {
    const inner = new PiAiAgentRuntime(
      new ProviderStoreAdapter(providerStore, this.oauthStore),
      bus,
      {
        apiCallLogHandler: broadcastApiCallLog,
        ...(this.oauthStore ? { oauthStore: this.oauthStore } : {}),
      },
    )
    return this.wrapWithGenerationReadinessGuard(inner)
  }

  emitMockEvent(event: MusesEvent): void {
    this.bus.emit(event)
  }

  /**
   * Live registry check — public seam for BookManager / IPC preflight.
   * Unregistered → allow. complete → allow. blocked → throw generation_blocked
   * (same typed GenerationBlockedError as the runtime wrapper).
   */
  assertBookGenerationReady(bookId: string): void {
    const readiness = this.generationReadinessByBookId.get(bookId)
    if (!readiness) return
    if (readiness.status === 'complete') return

    const blockers = readiness.blockers
    const detail = blockers
      .map((b) => `${b.code}: ${b.message}`)
      .join('; ')
    const error = new Error(
      detail.length > 0
        ? `generation_blocked: book "${bookId}" is not ready for generation (${detail})`
        : `generation_blocked: book "${bookId}" is not ready for generation`,
    ) as GenerationBlockedError
    Object.assign(error, {
      code: GENERATION_BLOCKED_CODE,
      bookId,
      blockers,
    })
    throw error
  }

  private wrapWithGenerationReadinessGuard(inner: AgentRuntime): AgentRuntime {
    // Capture host (not readiness map snapshot) so set/update/clear is live.
    const host = this
    const guarded: AgentRuntime = {
      async execute(req: AgentRuntimeRequest): Promise<AgentRuntimeResult> {
        host.assertBookGenerationReady(req.bookId)
        return inner.execute(req)
      },
      async stream(
        req: AgentRuntimeRequest,
        callbacks: AgentRuntimeStreamCallbacks,
      ): Promise<AgentRuntimeResult> {
        host.assertBookGenerationReady(req.bookId)
        return inner.stream(req, callbacks)
      },
    }
    if (typeof inner.cachePricing === 'function') {
      // Method-call form keeps `this` bound to the PiAi runtime instance.
      guarded.cachePricing = (route: ResolvedRoute) => inner.cachePricing!(route)
    }
    return guarded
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
