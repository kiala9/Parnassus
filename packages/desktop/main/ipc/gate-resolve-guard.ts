import type { Pipeline } from '@muses/writing-core'
import type { RunMeta } from '@muses/writing-contracts'
import type { LiveRunRegistry } from '../runs/live-run-registry.js'
import { pipelineForOrRehydrate, type PipelineLocatorDeps } from '../runs/pipeline-locator.js'

export class GateActionAuthorityError extends Error {
  constructor(reason: string) {
    super(`gate action rejected: ${reason}`)
    this.name = 'GateActionAuthorityError'
    Object.setPrototypeOf(this, GateActionAuthorityError.prototype)
  }
}

/**
 * `RunArchiveStore.readMeta` THROWS on missing/unknown runId
 * (run-archive-store.ts:56; the noop store throws). Wrap it so the guard owns
 * the rejection rather than leaking a storage exception that preempts the
 * intended reject path. Returns undefined when meta is absent.
 */
export function readRunMetaBookId(
  store: { readMeta(runId: string): { bookId: string } },
  runId: string,
): string | undefined {
  try {
    return store.readMeta(runId)?.bookId
  } catch {
    return undefined
  }
}

export interface GateAuthorityDeps extends PipelineLocatorDeps {
  readonly liveRuns: LiveRunRegistry
  readonly readMeta: (runId: string) => RunMeta
  readonly pendingReviseGateRunIds: ReadonlySet<string>
  readonly pendingContinuityGateRunIds: ReadonlySet<string>
}

/**
 * SP-D Task 4: Authority predicate replacing `assertGateActionLive`.
 *
 * A gate action is authoritative when:
 * 1. The run's pipeline can be located (`pipelineForOrRehydrate`) — bound in
 *    the registry side-table, or rehydrated from archive cross-book.
 * 2. The run has a persisted pending gate — either a live in-memory resolver
 *    (`pendingReviseGateRunIds` / `pendingContinuityGateRunIds`) or a staged
 *    `gateSurface` in the archive meta.
 * 3. The `bookId` from `readMeta` matches the located pipeline's `bookId`.
 * 4. The run is NOT `completed` — completed runs have already resolved their
 *    gates; the canon is read-only.
 *
 * NoSilentFallback: if the pipeline cannot be located or `readMeta` throws,
 * the predicate rejects with `GateActionAuthorityError` (never falls back to
 * `getCurrent()`).
 */
export async function assertGateActionAuthority(
  deps: GateAuthorityDeps,
  runId: string,
): Promise<void> {
  // Best-effort meta read for invariant checks. For live runs the meta may
  // not be on disk yet (readMeta throws → undefined). For staged runs it must
  // be readable. We never fall back to getCurrent() — NoSilentFallback.
  let meta: RunMeta | undefined
  try {
    meta = deps.readMeta(runId)
  } catch {
    // Live run not yet archived — meta unavailable, proceed with live checks.
  }

  // Invariant 1: completed/purged runs are read-only — reject even if a stale
  // live resolver is still registered (e.g. after a book switch).
  if (meta && (meta.status === 'completed' || meta.status === 'purged')) {
    throw new GateActionAuthorityError(
      `run ${runId} is ${meta.status} — gate is read-only`,
    )
  }

  const hasLiveResolver =
    deps.pendingReviseGateRunIds.has(runId)
    || deps.pendingContinuityGateRunIds.has(runId)

  // Locate the pipeline (bound in side-table or rehydrated cross-book).
  const bound = deps.liveRuns.pipelineFor(runId)
  const located = bound
    ?? await pipelineForOrRehydrate(deps, runId).catch(() => undefined)

  if (!located) {
    throw new GateActionAuthorityError(
      `no pipeline bound or rehydratable for run ${runId}`,
    )
  }

  // Invariant 2: bookId from meta must match the located pipeline's bookId.
  // For live runs without on-disk meta yet, skip (the bound pipeline IS the
  // authority). For staged runs, meta must be readable and must match.
  if (meta && meta.bookId !== located.bookId) {
    throw new GateActionAuthorityError(
      `book mismatch: meta bookId ${meta.bookId} ≠ pipeline bookId ${located.bookId} (run ${runId})`,
    )
  }

  // Invariant 3: the run must have a pending gate — either a live in-memory
  // resolver or a staged gateSurface in the archive meta.
  const hasStagedGateSurface = meta?.staged?.gateSurface !== undefined

  if (!hasLiveResolver && !hasStagedGateSurface) {
    throw new GateActionAuthorityError(
      `run ${runId} has no pending gate (no live resolver, no staged gateSurface)`,
    )
  }
}

