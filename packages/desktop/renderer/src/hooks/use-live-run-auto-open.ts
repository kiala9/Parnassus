import { useEffect, useRef } from 'react'
import type { RunIndexEntry } from '@muses/writing-contracts'
import type { RunState, RunStatus } from './use-begin-chapter'
import { useRunTabsContext } from './use-run-tabs'

function toRunTabStatus(status: RunStatus): RunIndexEntry['status'] | null {
  switch (status) {
    case 'running':
    case 'awaiting-revise-decision':
    case 'aborting':
      return 'running'
    case 'completed':
    case 'aborted':
    case 'errored':
    case 'staged':
      return status
    case 'idle':
      return null
  }
}

export function useLiveRunAutoOpen(
  current: Pick<RunState, 'runId' | 'chapter' | 'status'>,
  bookId: string,
): void {
  const { openRun, patchRun } = useRunTabsContext()
  const opened = useRef<Set<string>>(new Set())

  useEffect(() => {
    if (!current.runId || current.chapter == null) return
    if (opened.current.has(current.runId)) return
    const status = toRunTabStatus(current.status)
    if (!status) return
    opened.current.add(current.runId)
    openRun({
      runId: current.runId,
      bookId,
      chapter: current.chapter,
      startedAt: Date.now(),
      status,
    })
  }, [bookId, current.chapter, current.runId, current.status, openRun])

  useEffect(() => {
    if (!current.runId) return
    const status = toRunTabStatus(current.status)
    if (!status) return
    patchRun(current.runId, { status })
  }, [current.runId, current.status, patchRun])
}
