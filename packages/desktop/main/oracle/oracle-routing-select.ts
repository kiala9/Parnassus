/**
 * Pure Router-parity selection for Oracle explicit agents.oracle routes.
 * Kept free of electron-store so unit tests can import without side effects.
 */
import type { ReasoningEffort } from '@muses/writing-contracts'

export interface OracleRoutingModelSlice {
  readonly primary?: boolean
  readonly provider: string
  readonly model?: string
  readonly temperature?: number
  readonly maxTokens?: number | undefined
  readonly retries?:
    | { max: number; on: 'parse-error' | 'timeout' | 'rate-limit' | 'any' }
    | undefined
  readonly reasoningEffort?: ReasoningEffort | undefined
}

export interface OracleRoutingConfigSlice {
  readonly agents?: {
    readonly oracle?: {
      readonly models?: ReadonlyArray<OracleRoutingModelSlice>
    }
  }
  readonly defaults?: {
    readonly temperature?: number
    readonly maxTokens?: number
  }
}

export interface ExplicitOracleRoutingEntry {
  readonly provider: string
  readonly model?: string
  readonly temperature?: number
  readonly maxTokens?: number
  readonly retries?: { max: number; on: 'parse-error' | 'timeout' | 'rate-limit' | 'any' }
  readonly reasoningEffort?: ReasoningEffort
}

/**
 * Explicit agents.oracle only when a model is marked primary (#100047 / #100083).
 * No primary → undefined (fall through to xAI / OAuth / global).
 * maxTokens inherits cfg.defaults.maxTokens when ModelRoute omits it.
 * Carries retries + reasoningEffort onto the ResolvedRoute path.
 */
export function selectExplicitOracleRouting(
  cfg: OracleRoutingConfigSlice,
): ExplicitOracleRoutingEntry | undefined {
  const primary = cfg.agents?.oracle?.models?.find((m) => m.primary)
  if (!primary?.provider) return undefined
  const inheritedMax =
    typeof primary.maxTokens === 'number'
      ? primary.maxTokens
      : typeof cfg.defaults?.maxTokens === 'number'
        ? cfg.defaults.maxTokens
        : undefined
  return {
    provider: primary.provider,
    ...(primary.model ? { model: primary.model } : {}),
    ...(typeof primary.temperature === 'number'
      ? { temperature: primary.temperature }
      : typeof cfg.defaults?.temperature === 'number'
        ? { temperature: cfg.defaults.temperature }
        : {}),
    ...(inheritedMax !== undefined ? { maxTokens: inheritedMax } : {}),
    ...(primary.retries ? { retries: primary.retries } : {}),
    ...(primary.reasoningEffort !== undefined
      ? { reasoningEffort: primary.reasoningEffort }
      : {}),
  }
}
