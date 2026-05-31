/**
 * runs:list / runs:read - read ports over the RunArchiveStore for 3b/3c.
 */
import type { RunArchiveStore } from '@muses/writing-core'
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract.js'

export function handleRunsList(store: RunArchiveStore): IpcResponse['runs:list'] {
  return [...store.list()]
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
