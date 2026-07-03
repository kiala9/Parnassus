import type { RunIndexEntry } from '@muses/writing-contracts'
import type { StagedChapterRun } from '../components/canvas/BeginChapterButton'

/**
 * SP-K field bug (2026-07-03): a month-old parked run at ch17 hijacked the
 * begin-chapter default on a book already at ch29 — its chapter had long
 * since been COMPLETED by a later run. A staged run is only a resume target
 * while nothing newer has completed its chapter; superseded ones stay
 * reachable in the kanban/History but must not drive the main-entry default.
 */
export function selectResumableStagedRuns(
  runs: readonly RunIndexEntry[],
  bookId: string | undefined,
): StagedChapterRun[] {
  if (!bookId) return []
  const completedAt = new Map<number, number>()
  for (const r of runs) {
    if (r.status !== 'completed' || r.bookId !== bookId) continue
    const prev = completedAt.get(r.chapter)
    if (prev === undefined || r.startedAt > prev) completedAt.set(r.chapter, r.startedAt)
  }
  return runs
    .filter((r) => r.status === 'staged' && r.bookId === bookId)
    .filter((r) => {
      const latestCompleted = completedAt.get(r.chapter)
      return latestCompleted === undefined || latestCompleted <= r.startedAt
    })
    .map((r) => ({
      runId: r.runId,
      bookId: r.bookId,
      chapter: r.chapter,
      recoverable: r.staged?.recoverable ?? false,
    }))
}
