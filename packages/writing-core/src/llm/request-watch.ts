// LLM hardening T2: per-request watch state machine (spec §3.1-3.2).
//
// Pure logic, no timers and no IO — the caller (pi-runner, T4) owns the
// AbortControllers and sleeps; this module only answers "what is the next
// deadline?" and "given this failure, retry or fail?". Injected `now`
// makes every path testable with a fake clock.
//
// IRON RULE: there is no *generic* mid-stream idle kill. Writer / planner /
// reviser pre-sentinel silence is bounded only by the hard cap (+ TTFB /
// settle). The sole exception is an opt-in per-agent `outputIdleMs`
// (Architect today): non-empty text/thinking deltas refresh that quiet
// ceiling during the streaming phase only; settle-phase tokens never move
// any deadline; non-stream complete() must omit outputIdleMs from config.

import { agentOutputContract } from '@muses/writing-contracts'

export type WatchPhase =
  | 'idle'
  | 'connecting'
  | 'streaming'
  | 'settling'
  | 'retrying'
  | 'done'
  | 'failed'

export type FailureClass =
  | 'transient'
  | 'expensive-timeout'
  | 'permanent'
  | 'auth'
  | 'content-filter'

export interface WatchConfig {
  readonly ttfbMs: number
  readonly hardCapMs: number
  readonly settleMs: number
  /** Streaming-only quiet ceiling; omit for agents without output-idle. */
  readonly outputIdleMs?: number
  readonly maxTransient: number
  readonly maxExpensive: number
  readonly backoffBaseMs: number
  readonly backoffCapMs: number
}

export type WatchDecision =
  | { kind: 'retry'; class: FailureClass; attempt: number; delayMs: number }
  | { kind: 'fail'; class: FailureClass; reason: string }

export type DeadlineReason = 'ttfb' | 'hard-cap' | 'settle-cap' | 'output-idle'

export interface WatchDeadline {
  readonly atMs: number
  readonly reason: DeadlineReason
}

export interface RequestWatch {
  /** Initial entry AND retry re-entry (retrying → connecting; attempt was
   * already incremented by the retry decision in onFailure). Rebuilds the
   * TTFB deadline relative to the new start time. */
  start(): void
  firstByte(): void
  /** Anchors the settle deadline to the FIRST call; later calls are no-ops. */
  sentinelSeen(): void
  /** Any stream frame — bookkeeping only, never moves a deadline. */
  event(): void
  /**
   * Non-empty text/thinking delta during streaming. Refreshes output-idle
   * when configured; no-op in settle / when outputIdleMs is absent.
   */
  outputActivity(): void
  /** Terminal success — clears deadlines. */
  succeed(): void
  nextDeadline(): WatchDeadline | null
  /** Classify + budget bookkeeping. 429 Retry-After overrides the delay. */
  onFailure(e: unknown): WatchDecision
  snapshot(): { phase: WatchPhase; attempt: number }
}

/** Typed rejection for deadline expiry — lands in the existing dispatch catch. */
export class WatchTimeoutError extends Error {
  override readonly name = 'WatchTimeoutError'
  constructor(readonly reason: DeadlineReason) {
    super(`llm request watch deadline exceeded: ${reason}`)
  }
}

// Constants table (boss-ratified, spec §3.1-3.2). Per-agent hard caps below.
export const DEFAULT_WATCH_CONFIG: Omit<WatchConfig, 'hardCapMs'> = {
  ttfbMs: 90_000,
  settleMs: 15_000,
  maxTransient: 5,
  maxExpensive: 1,
  backoffBaseMs: 2_000,
  backoffCapMs: 60_000,
}

export function hardCapForAgent(agent: string): number {
  return agentOutputContract(agent).hardCapMs
}

export function outputIdleMsForAgent(agent: string): number | undefined {
  return agentOutputContract(agent).outputIdleMs
}

export function isAbortError(e: unknown): boolean {
  return e instanceof Error && e.name === 'AbortError'
}

/** Ship4 B1 (E16①): provider content-moderation rejection signatures.
 *  Extensible match table — one entry per provider family:
 *  - DataInspectionFailed: 火山方舟 (Volcengine Ark) input/output moderation
 *  - content_filter / content-filter: OpenAI-compat finish_reason & error code
 *  - ContentPolicyViolation: OpenAI policy errors
 *  - output blocked/filtered: Azure OpenAI-style moderation wording */
export const CONTENT_FILTER_PATTERNS: readonly RegExp[] = [
  /datainspectionfailed/i,
  /content.?filter/i,
  /contentpolicyviolation/i,
  /output.*\b(blocked|filtered)\b/i,
]

export function classifyFailure(e: unknown): FailureClass {
  if (isAbortError(e)) return 'permanent' // user abort — never retried (T4 rethrows before health emission)
  if (e instanceof WatchTimeoutError) {
    // Pre-first-byte is queueing/connection time — cheap to retry.
    // Hard-cap / settle-cap / output-idle expiry means tokens were likely consumed.
    return e.reason === 'ttfb' ? 'transient' : 'expensive-timeout'
  }
  const message = e instanceof Error ? e.message : String(e)
  if (
    /\b401\b|unauthor|invalid[_ -]?token|expired|authentication token|token has been invalidated/i.test(
      message,
    )
  ) return 'auth'
  if (/\b429\b|rate.?limit/i.test(message)) return 'transient'
  // Before the 5xx/network buckets: moderation rejections ride 400-class
  // responses, and the generic patterns above must win first (a 401 whose
  // body mentions filtering is still auth).
  if (CONTENT_FILTER_PATTERNS.some((p) => p.test(message))) return 'content-filter'
  if (
    /\b5\d\d\b|bad gateway|service unavailable|internal server error|server[_ -]?error/i.test(
      message,
    )
  ) {
    return 'transient'
  }
  // Ship 5 layer-1: confirmed mid-body SSE termination. Undici aborts a cut
  // response-body read with `TypeError: terminated`; pi-ai flattens it to the
  // bare message (pi-runner re-wraps it as `PiAiProviderError: terminated`).
  // pi-ai retries only the connect phase, so the watch must own this retry.
  // Match ONLY the exact signature — prose containing "terminated" stays
  // fail-closed (permanent).
  if (/^(?:[\w$]*Error:\s*)?terminated$/i.test(message.trim())) {
    return 'transient'
  }
  if (
    /econnrefused|econnreset|etimedout|eai_again|epipe|socket hang up|fetch failed|network|und_err/i.test(
      message,
    )
  ) {
    return 'transient'
  }
  // Other 4xx and anything unrecognized: fail fast and visibly (manual retry
  // via existing affordances) rather than risk re-spending tokens on retries.
  return 'permanent'
}

/** Extract a Retry-After hint in ms from an error, if any (seconds granularity). */
function retryAfterMsFrom(e: unknown): number | undefined {
  if (typeof e !== 'object' || e === null) return undefined
  const err = e as {
    retryAfterMs?: unknown
    headers?: Record<string, unknown> | undefined
    message?: unknown
  }
  if (typeof err.retryAfterMs === 'number' && err.retryAfterMs >= 0) {
    return err.retryAfterMs
  }
  const header = err.headers?.['retry-after']
  if (typeof header === 'string' && /^\d+$/.test(header.trim())) {
    return Number(header.trim()) * 1_000
  }
  if (typeof err.message === 'string') {
    const m = /retry.?after[:\s]+(\d+)/i.exec(err.message)
    if (m) return Number(m[1]) * 1_000
  }
  return undefined
}

export function createRequestWatch(
  cfg: WatchConfig,
  now: () => number,
): RequestWatch {
  let phase: WatchPhase = 'idle'
  let attempt = 1
  let attemptStartedAt = 0
  let settleAnchorAt: number | undefined
  let lastOutputAt: number | undefined
  let transientFailures = 0
  let expensiveFailures = 0
  let authFailures = 0

  const backoffDelay = (nthRetry: number): number =>
    Math.min(cfg.backoffBaseMs * 2 ** (nthRetry - 1), cfg.backoffCapMs)

  return {
    start(): void {
      phase = 'connecting'
      attemptStartedAt = now()
      settleAnchorAt = undefined
      lastOutputAt = undefined
    },
    firstByte(): void {
      phase = 'streaming'
      if (cfg.outputIdleMs !== undefined) {
        lastOutputAt = now()
      }
    },
    sentinelSeen(): void {
      if (settleAnchorAt !== undefined) return // anchored to the FIRST sighting
      settleAnchorAt = now()
      phase = 'settling'
    },
    event(): void {
      // Bookkeeping only. Deliberately does NOT touch any deadline — a
      // trailing thinking frame must never extend the settle cap, and
      // `start` / tool frames must not refresh output-idle.
    },
    outputActivity(): void {
      if (phase !== 'streaming') return
      if (cfg.outputIdleMs === undefined) return
      lastOutputAt = now()
    },
    succeed(): void {
      phase = 'done'
    },
    nextDeadline(): WatchDeadline | null {
      switch (phase) {
        case 'connecting':
          return { atMs: attemptStartedAt + cfg.ttfbMs, reason: 'ttfb' }
        case 'streaming': {
          const hardCap: WatchDeadline = {
            atMs: attemptStartedAt + cfg.hardCapMs,
            reason: 'hard-cap',
          }
          if (
            cfg.outputIdleMs !== undefined
            && lastOutputAt !== undefined
          ) {
            const outputIdle: WatchDeadline = {
              atMs: lastOutputAt + cfg.outputIdleMs,
              reason: 'output-idle',
            }
            return outputIdle.atMs <= hardCap.atMs ? outputIdle : hardCap
          }
          return hardCap
        }
        case 'settling':
          return { atMs: (settleAnchorAt ?? now()) + cfg.settleMs, reason: 'settle-cap' }
        default:
          return null
      }
    },
    onFailure(e: unknown): WatchDecision {
      const cls = classifyFailure(e)
      const reason = e instanceof Error ? e.message : String(e)

      const fail = (): WatchDecision => {
        phase = 'failed'
        return { kind: 'fail', class: cls, reason }
      }
      const retry = (delayMs: number): WatchDecision => {
        phase = 'retrying'
        attempt += 1
        return { kind: 'retry', class: cls, attempt, delayMs }
      }

      if (isAbortError(e)) return fail()

      switch (cls) {
        case 'permanent':
          return fail()
        case 'content-filter':
          // Never retried at the watch level — same prompt, same verdict.
          // The dispatch layer owns the one-shot provider reroute (B2).
          return fail()
        case 'auth': {
          authFailures += 1
          // One refresh → one retry (the T4 executor performs the actual
          // oauthStore.refresh(); the watch only grants the attempt).
          return authFailures > 1 ? fail() : retry(0)
        }
        case 'expensive-timeout': {
          expensiveFailures += 1
          return expensiveFailures > cfg.maxExpensive ? fail() : retry(backoffDelay(1))
        }
        case 'transient': {
          transientFailures += 1
          if (transientFailures >= cfg.maxTransient) return fail()
          const delay = retryAfterMsFrom(e) ?? backoffDelay(transientFailures)
          return retry(delay)
        }
      }
    },
    snapshot(): { phase: WatchPhase; attempt: number } {
      return { phase, attempt }
    },
  }
}
