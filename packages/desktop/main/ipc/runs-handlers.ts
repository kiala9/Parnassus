/**
 * runs:list / runs:read - read ports over the RunArchiveStore for 3b/3c.
 */
import type { RunArchiveStore } from '@muses/writing-core'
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

export function handlePurgeStagedRun(
  store: RunArchiveStore,
  input: IpcRequest['pipeline:purge-staged-run'],
): IpcResponse['pipeline:purge-staged-run'] {
  const meta = store.readMeta(input.runId)
  if (meta.status !== 'staged') {
    throw new Error('pipeline:purge-staged-run: only staged runs can be purged')
  }
  const result = store.purgeRun(input.runId)
  const after = store.readMeta(input.runId)
  if (after.status !== 'purged') {
    throw new Error('pipeline:purge-staged-run: purge did not tombstone run')
  }
  return result
}
