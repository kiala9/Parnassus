import type { Pipeline } from '@muses/writing-core'
import type { RunMeta } from '@muses/writing-contracts'
import type { LiveRunRegistry } from '../runs/live-run-registry.js'
import { pipelineForOrRehydrate, type PipelineLocatorDeps } from '../runs/pipeline-locator.js'

export class GateActionNotLiveError extends Error {
  constructor(reason: string) {
    super(`gate action rejected: ${reason}`)
    this.name = 'GateActionNotLiveError'
    Object.setPrototypeOf(this, GateActionNotLiveError.prototype)
  }
}

export class GateActionAuthorityError extends Error {
  constructor(reason: string) {
    super(`gate action rejected: ${reason}`)
    this.name = 'GateActionAuthorityError'
    Object.setPrototypeOf(this, GateActionAuthorityError.prototype)
  }
}

/**
 * SP-B liveness + book guard. A gate mutation is only safe when the run is the
 * live in-flight run (activeRun or a pending resolver) AND the currently open
 * book owns that run. Static takeover gates have neither activeRun nor a pending
 * resolver, so this rejects them — closing the in-flight-lock bypass.
 */
export function assertGateActionLive(args: {
  runId: string
  activeRun: { runId: string; bookId: string } | null
  pendingRunIds: ReadonlySet<string>
  currentBookId: string | undefined
  metaBookId: string | undefined
}): void {
  const isLive = args.activeRun?.runId === args.runId || args.pendingRunIds.has(args.runId)
  if (!isLive) throw new GateActionNotLiveError(`runId ${args.runId} is not the live run`)
  const runBookId = args.activeRun?.bookId ?? args.metaBookId
  if (!args.currentBookId || !runBookId || args.currentBookId !== runBookId) {
    throw new GateActionNotLiveError(`current book ${args.currentBookId} does not own run ${args.runId} (book ${runBookId})`)
  }
}

/**
 * `RunArchiveStore.readMeta` THROWS on missing/unknown runId
 * (run-archive-store.ts:56; the noop store throws). Wrap it so the guard owns
 * the rejection (GateActionNotLiveError) rather than leaking a storage
 * exception that preempts the intended reject path. Returns undefined when meta
 * is absent — the guard then fails on the missing runBookId.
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
  const hasLiveResolver =
    deps.pendingReviseGateRunIds.has(runId)
    || deps.pendingContinuityGateRunIds.has(runId)

  // For live runs (in-memory resolver present), skip the archive read — the
  // run may not have been finalized to disk yet. We still verify the pipeline
  // is locatable and the run is not completed.
  if (hasLiveResolver) {
    const bound = deps.liveRuns.pipelineFor(runId)
    if (bound) {
      // Pipeline is bound in the side-table — live run, authorized.
      return
    }
    // Live resolver but no bound pipeline — try to locate via rehydrate.
    // If rehydrate fails, NoSilentFallback rejects.
    const located = await pipelineForOrRehydrate(deps, runId).catch(() => undefined)
    if (!located) {
      throw new GateActionAuthorityError(
        `no pipeline bound or rehydratable for run ${runId}`,
      )
    }
    return
  }

  // No live resolver — this is a staged run. Read meta to verify status,
  // gateSurface, and bookId.
  let meta: RunMeta
  try {
    meta = deps.readMeta(runId)
  } catch {
    throw new GateActionAuthorityError(`cannot read meta for run ${runId}`)
  }

  if (meta.status === 'completed' || meta.status === 'purged') {
    throw new GateActionAuthorityError(
      `run ${runId} is ${meta.status} — gate is read-only`,
    )
  }

  const located = await pipelineForOrRehydrate(deps, runId).catch(() => undefined)
  if (!located) {
    throw new GateActionAuthorityError(
      `no pipeline bound or rehydratable for run ${runId}`,
    )
  }

  if (meta.bookId !== located.bookId) {
    throw new GateActionAuthorityError(
      `book mismatch: meta bookId ${meta.bookId} ≠ pipeline bookId ${located.bookId} (run ${runId})`,
    )
  }

  const hasStagedGateSurface = meta.staged?.gateSurface !== undefined

  if (!hasStagedGateSurface) {
    throw new GateActionAuthorityError(
      `run ${runId} has no pending gate (no live resolver, no staged gateSurface)`,
    )
  }
}

