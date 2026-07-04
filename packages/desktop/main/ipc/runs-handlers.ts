/**
 * runs:list / runs:read - read ports over the RunArchiveStore for 3b/3c.
 */
import type { DraftStore, RunArchiveStore } from '@muses/writing-core'
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract.js'

/** Synthetic planner-preview runs use this runId prefix so they can be opened
 *  on demand from the chat consent card (via runs:read) yet stay OUT of the
 *  chapter-write run history. */
export const PLANNING_RUN_PREFIX = 'planrun-'

export function handleRunsList(store: RunArchiveStore): IpcResponse['runs:list'] {
  return [...store.list()].filter((e) => !e.runId.startsWith(PLANNING_RUN_PREFIX))
}

export function handleRunsRead(
  store: RunArchiveStore,
  input: IpcRequest['runs:read'],
): IpcResponse['runs:read'] {
  return {
    meta: store.readMeta(input.runId),
    events: [...store.readEvents(input.runId)],
  }
}

/**
 * Statuses a run may be purged from. Purge is a pure tombstone op (delete
 * checkpoint artifacts + flip status to `purged`); it never touches a live
 * pipeline. So besides `staged`, it is also safe for a terminal-and-stranded
 * run — one that WAS staged at a gate but got flipped to `aborted`/`errored`
 * by the (prod-broken) takeover path (止血): such a run is dead weight locking
 * a chapter slot and must be purgeable so the user can free it. A live
 * `running` run (could still write artifacts) and a `completed` run (the real
 * output) stay protected.
 */
const PURGEABLE_STATUSES: ReadonlySet<string> = new Set([
  'staged',
  'aborted',
  'errored',
])

export function handlePurgeStagedRun(
  store: RunArchiveStore,
  input: IpcRequest['pipeline:purge-staged-run'],
  draftStore?: DraftStore,
): IpcResponse['pipeline:purge-staged-run'] {
  const meta = store.readMeta(input.runId)
  if (!PURGEABLE_STATUSES.has(meta.status)) {
    throw new Error(
      `pipeline:purge-staged-run: only staged or terminal stranded runs can be purged ` +
        `(status=${meta.status}; live running and completed runs are protected)`,
    )
  }
  // Ship 1 T1.3: purging the staged run also removes its materialized partial
  // attempt — otherwise the aborted half-draft leaks as an orphaned node in
  // the chapter's draft history. Best-effort: cleanup failure never blocks the
  // purge itself (the attempt may already be gone).
  const partialAttemptId = meta.staged?.partialAttemptId
  if (partialAttemptId && draftStore) {
    try {
      draftStore.removeAttempt(meta.chapter, partialAttemptId)
    } catch (error) {
      console.warn('[pipeline] purge: failed to remove partial attempt:', {
        runId: input.runId,
        partialAttemptId,
        error,
      })
    }
  }
  const result = store.purgeRun(input.runId)
  const after = store.readMeta(input.runId)
  if (after.status !== 'purged') {
    throw new Error('pipeline:purge-staged-run: purge did not tombstone run')
  }
  return result
}
