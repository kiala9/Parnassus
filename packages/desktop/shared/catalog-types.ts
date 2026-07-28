/**
 * P9 Provider Core catalog SSOT — shared by adapter, main, and IPC.
 * Do not duplicate these shapes in adapter/types or hand-copy into IPC responses.
 */
import type { ProviderTransportId } from './provider-ids'
import type { ReasoningEffort } from './session'

export type { ProviderTransportId } from './provider-ids'

export type CatalogErrorCategory =
  | 'auth'
  | 'quota'
  | 'permission'
  | 'rate-limit'
  | 'network'
  | 'protocol'
  | 'unsupported'

export type CatalogFetchStatus = 'live' | 'registry' | 'fallback' | 'failure'

export type ModelModality = 'text' | 'image' | 'audio' | 'video' | 'pdf'

export interface ModelDescriptor {
  readonly provider: string
  readonly slug: string
  readonly displayName: string
  readonly transport: ProviderTransportId
  readonly contextWindow?: number
  readonly maxOutput?: number
  readonly reasoning?: boolean
  readonly reasoningEfforts?: readonly ReasoningEffort[]
  /** Upstream explicitly supports `thinking: { type: "adaptive" }`. */
  readonly adaptiveThinking?: boolean
  readonly modalities?: {
    readonly input: ReadonlyArray<ModelModality>
    readonly output: ReadonlyArray<ModelModality>
  }
  readonly capabilities?: readonly string[]
  readonly metadataStatus: 'complete' | 'partial'
  readonly source: 'live' | 'manifest' | 'registry'
}

/**
 * Discriminated catalog result from ProviderAdapter.fetchCatalog.
 * - live: successful upstream list (IDs = exact availability set)
 * - registry: controlled provider registry path when no live list is available
 * - fallback: live failed; manifest descriptors + classified error
 * - failure: no usable descriptors
 */
export type CatalogResult =
  | {
      readonly status: 'live'
      readonly models: readonly ModelDescriptor[]
      readonly warnings?: readonly string[]
      readonly latencyMs?: number
    }
  | {
      readonly status: 'registry'
      readonly models: readonly ModelDescriptor[]
      readonly warnings?: readonly string[]
      readonly latencyMs?: number
    }
  | {
      readonly status: 'fallback'
      readonly models: readonly ModelDescriptor[]
      readonly warnings: readonly string[]
      readonly errorCategory: CatalogErrorCategory
      readonly error: string
      readonly latencyMs?: number
    }
  | {
      readonly status: 'failure'
      readonly models: readonly ModelDescriptor[]
      readonly warnings?: readonly string[]
      readonly errorCategory: CatalogErrorCategory
      readonly error: string
      readonly latencyMs?: number
    }

/** IPC `provider:fetch-models` response — same descriptors as CatalogResult. */
export interface ProviderFetchModelsResponse {
  readonly ok: boolean
  /** UI-compat slug list (preserved). */
  readonly models?: ReadonlyArray<{ readonly slug: string; readonly alreadyAdded: boolean }>
  /** Full typed descriptors (no lossy projection). */
  readonly descriptors?: readonly ModelDescriptor[]
  readonly status?: CatalogFetchStatus
  readonly warnings?: readonly string[]
  readonly errorCategory?: CatalogErrorCategory
  readonly error?: string
  readonly latencyMs: number
}
