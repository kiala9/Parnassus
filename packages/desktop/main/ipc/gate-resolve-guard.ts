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

/**
 * SP-D round-3: read the FULL RunMeta (cross-book). Wraps readMeta so a
 * missing/unknown runId yields undefined rather than throwing — the authority
 * predicate then rejects with GateActionAuthorityError (NoSilentFallback).
 */
export function readRunMetaBookIdFull(
  store: { readMeta(runId: string): RunMeta },
  runId: string,
): RunMeta | undefined {
  try {
    return store.readMeta(runId)
  } catch {
    return undefined
  }
}

export interface GateAuthorityDeps extends PipelineLocatorDeps {
  readonly liveRuns: LiveRunRegistry
  /** Read full RunMeta from the TARGET run's book archive (cross-book aware). */
  readonly readArchiveMeta: (bookRoot: string, runId: string) => RunMeta | undefined
  readonly pendingReviseGateRunIds: ReadonlySet<string>
  readonly pendingContinuityGateRunIds: ReadonlySet<string>
}

/**
 * Result of a successful authority check — the located pipeline + bookId +
 * the target run's meta. Handlers use this `pipeline` for mutate/broadcast
 *全程 (no getCurrent() recapture).
 */
export interface GateAuthorityResult {
  readonly pipeline: Pipeline
  readonly bookId: string
  readonly bookRoot: string | null
  readonly meta: RunMeta | undefined
}

/**
 * SP-D round-3: Authority predicate replacing `assertGateActionLive`.
 *
 * Flow (lightweight-first to avoid opening a book for a run that will be
 * rejected — piko point ⑤):
 * 1. Determine the run's bookId:
 *    a. Registry side-table (`pipelineFor`) — if bound, that gives pipeline +
 *       bookId directly (heavy step already done).
 *    b. Registry card (`liveRuns.list().runs[id].bookId`) — lightweight.
 *    c. Current book's archive (`readArchiveMetaBookId(current.bookRoot, runId)`)
 *       — only if the run is in the current book.
 * 2. Read the target run's full meta via `readArchiveMeta(bookRoot, runId)`
 *    (cross-book: opens a fresh archive reader for the target book root; does
 *    NOT open the pipeline).
 * 3. Invariant checks (lightweight — no pipeline opened):
 *    - completed/purged → read-only (reject).
 *    - has pending gate: live resolver OR staged gateSurface in meta.
 *    - bookId from meta matches the determined bookId.
 * 4. Locate the pipeline (`pipelineForOrRehydrate` — may open/rehydrate the
 *    target book; this is the heavy step, done only after invariants pass).
 * 5. Return `GateAuthorityResult { pipeline, bookId, meta }` for the handler.
 *
 * NoSilentFallback: if bookId cannot be determined, meta cannot be read for a
 * staged run, or the pipeline cannot be located → reject (never getCurrent()).
 */
export async function assertGateActionAuthority(
  deps: GateAuthorityDeps,
  runId: string,
): Promise<GateAuthorityResult> {
  const hasLiveResolver =
    deps.pendingReviseGateRunIds.has(runId)
    || deps.pendingContinuityGateRunIds.has(runId)

  // Step 1a: bound pipeline in side-table → we have pipeline + bookId already.
  const bound = deps.liveRuns.pipelineFor(runId)

  // Step 1b/1c: determine bookId (lightweight) for meta reading.
  let bookId: string | undefined = bound?.bookId
  if (!bookId) {
    const card = deps.liveRuns.list().runs.find((r) => r.id === runId)
    bookId = card?.bookId
  }
  let bookRoot: string | null = null
  if (!bookId) {
    // Not in registry card — try the current book's archive.
    const current = deps.getCurrentBook()
    if (current) {
      const currentArchiveBookId = deps.readArchiveMetaBookId(current.bookRoot, runId)
      if (currentArchiveBookId) {
        bookId = currentArchiveBookId
        bookRoot = current.bookRoot
      }
    }
  } else {
    bookRoot = deps.resolveBookRoot(bookId)
  }

  // Step 2: read target run's full meta (cross-book aware).
  let meta: RunMeta | undefined
  if (bookRoot) {
    meta = deps.readArchiveMeta(bookRoot, runId)
  } else if (bookId) {
    // bookId known but bookRoot not yet resolved — resolve to read meta.
    const root = deps.resolveBookRoot(bookId)
    if (root) {
      meta = deps.readArchiveMeta(root, runId)
      bookRoot = root
    }
  }

  // Step 3a — Invariant 1 (FIRST, before pending-gate check): completed/purged
  // runs are read-only — reject even if a stale live resolver is still
  // registered (e.g. after a book switch) or if a stale gateSurface lingers.
  // This must precede the pending-gate check so a completed run without a
  // gateSurface is rejected as "read-only", not "no pending gate".
  if (meta && (meta.status === 'completed' || meta.status === 'purged')) {
    throw new GateActionAuthorityError(
      `run ${runId} is ${meta.status} — gate is read-only`,
    )
  }

  // Step 3b — Invariant 2: bookId from meta must match the determined bookId.
  if (meta && bookId && meta.bookId !== bookId) {
    throw new GateActionAuthorityError(
      `book mismatch: meta bookId ${meta.bookId} ≠ resolved bookId ${bookId} (run ${runId})`,
    )
  }

  // Step 3c — pending-gate check: a live resolver OR a staged gateSurface.
  // For live runs (no meta on disk yet), meta is undefined — that's OK, the
  // live resolver + bound pipeline are the authority. For staged runs, meta
  // must be readable with a gateSurface; if not, reject (NoSilentFallback).
  const hasStagedGateSurface = meta?.staged?.gateSurface !== undefined
  if (!hasLiveResolver && !hasStagedGateSurface) {
    throw new GateActionAuthorityError(
      `run ${runId} has no pending gate (no live resolver, no staged gateSurface)`,
    )
  }

  // Step 4: locate the pipeline (heavy — may open/rehydrate the target book).
  let pipeline: Pipeline | undefined = bound?.pipeline
  let locatedBookId = bound?.bookId
  if (!pipeline) {
    const located = await pipelineForOrRehydrate(deps, runId).catch(() => undefined)
    if (!located) {
      throw new GateActionAuthorityError(
        `no pipeline bound or rehydratable for run ${runId}`,
      )
    }
    pipeline = located.pipeline
    locatedBookId = located.bookId
  }

  // Invariant 2 (post-locate): bookId from located pipeline must match meta.
  if (meta && locatedBookId && meta.bookId !== locatedBookId) {
    throw new GateActionAuthorityError(
      `book mismatch: meta bookId ${meta.bookId} ≠ pipeline bookId ${locatedBookId} (run ${runId})`,
    )
  }

  return {
    pipeline,
    bookId: locatedBookId ?? bookId ?? '',
    bookRoot,
    meta,
  }
}

