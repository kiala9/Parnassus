import type { Pipeline } from '@muses/writing-core'
import type { LiveRunRegistry } from './live-run-registry.js'

export interface PipelineLocatorDeps {
  readonly liveRuns: LiveRunRegistry
  readonly resolveBookRoot: (bookId: string) => string | null
  readonly getCurrentBook: () => { pipeline: Pipeline; bookId: string; bookRoot: string } | null
  readonly readArchiveMetaBookId: (bookRoot: string, runId: string) => string | undefined
  /**
   * SP-K T4: materialize the run's book in the BACKGROUND (instance cache) —
   * must NOT switch the current book. Replaces the SP-D open-and-switch dep.
   */
  readonly materializeBookInstance: (bookRoot: string) => Promise<{ pipeline: Pipeline; bookId: string }>
}

export class PipelineLocatorError extends Error {
  constructor(reason: string) {
    super(`pipeline locator: ${reason}`)
    this.name = 'PipelineLocatorError'
    Object.setPrototypeOf(this, PipelineLocatorError.prototype)
  }
}

/**
 * SP-D Task 2: Locate the pipeline for a run, rehydrating from archive if the
 * run's book is not currently open.
 *
 * Flow:
 * 1. Check the registry side-table (`pipelineFor`). Hit → return.
 * 2. Miss → find bookId:
 *    a. Registry card (primary — staged runs with pending gates are still in the registry).
 *    b. Current book's archive (`readArchiveMetaBookId` on the current book root).
 * 3. If the book is currently open and bookId matches → return that pipeline.
 * 4. Cross-book: resolve bookRoot → verify run in archive → materialize the
 *    book in the background (SP-K T4: no focus switch).
 *
 * NoSilentFallback: never falls back to `getCurrent()` when the run belongs to
 * a different book. Throws `PipelineLocatorError` if the book or archive cannot
 * be found.
 */
export async function pipelineForOrRehydrate(
  deps: PipelineLocatorDeps,
  runId: string,
): Promise<{ pipeline: Pipeline; bookId: string }> {
  const bound = deps.liveRuns.pipelineFor(runId)
  if (bound) return bound

  const current = deps.getCurrentBook()

  const card = deps.liveRuns.list().runs.find((r) => r.id === runId)
  let bookId: string | undefined = card?.bookId

  if (!bookId && current) {
    bookId = deps.readArchiveMetaBookId(current.bookRoot, runId)
  }

  if (!bookId) {
    throw new PipelineLocatorError(
      `cannot determine bookId for run ${runId} (not in registry, not in current archive)`,
    )
  }

  if (current && current.bookId === bookId) {
    return { pipeline: current.pipeline, bookId }
  }

  const bookRoot = deps.resolveBookRoot(bookId)
  if (!bookRoot) {
    throw new PipelineLocatorError(
      `cannot resolve book root for book ${bookId} (run ${runId})`,
    )
  }

  const archiveBookId = deps.readArchiveMetaBookId(bookRoot, runId)
  if (!archiveBookId) {
    throw new PipelineLocatorError(
      `run ${runId} not found in archive at ${bookRoot} (book ${bookId})`,
    )
  }

  return deps.materializeBookInstance(bookRoot)
}
