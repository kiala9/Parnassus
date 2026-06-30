import type { RunIndexEntry, RunSessionStatus } from '@muses/writing-contracts'
import type { LiveRun, LiveRunStatus } from '../../../shared/ipc-contract' // renderer convention re-export (puma M1)

export interface RunReviewEntry {
  runId: string
  bookId: string
  chapter: number
  startedAt: number
  status: RunSessionStatus
}

// LiveRunStatus (running|blocked|done|failed) → RunSessionStatus. A blocked (gate-parked) live run
// maps to 'staged' so the run-tab shows the gate banner — mirrors use-begin-chapter takeoverTabStatus
// (:744/:801); hardcoding 'running' would distort TranscriptDivision live/staged UI (puma I1).
function mapLiveStatus(s: LiveRunStatus): RunSessionStatus {
  return s === 'blocked' ? 'staged' : s === 'done' ? 'completed' : s === 'failed' ? 'errored' : 'running'
}

export function resolveRunReviewEntry(
  runId: string,
  runs: readonly RunIndexEntry[],
  liveRuns: readonly LiveRun[],
): RunReviewEntry | null {
  const idx = runs.find((r) => r.runId === runId)
  if (idx && typeof idx.chapter === 'number') {
    return {
      runId,
      bookId: idx.bookId,
      chapter: idx.chapter,
      startedAt: idx.startedAt,
      status: idx.status, // source passthrough
    }
  }
  const live = liveRuns.find((r) => r.id === runId) // LiveRunBase.id (live-run-types.ts:31), NOT runId (momo I1)
  if (live && 'chapter' in live && typeof live.chapter === 'number' && 'bookId' in live) {
    return {
      runId,
      bookId: live.bookId,
      chapter: live.chapter,
      startedAt: live.startedAt,
      status: mapLiveStatus(live.status),
    }
  }
  return null
}
