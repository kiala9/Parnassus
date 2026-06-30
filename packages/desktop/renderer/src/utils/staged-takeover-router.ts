import type { RunIndexEntry } from '@muses/writing-contracts'

/**
 * Phases where a staged run is parked at a DECISION GATE (revise decision or
 * continuity acceptance) holding a good audited draft.
 *
 * 止血 reversed (2026-06-30): these were once diverted away from takeover on the
 * belief that re-entering destructively re-ran the pipeline. That belief (E2)
 * was falsified — takeover HALTS at the gate and re-emits the revise gate (4
 * real-pipeline integration tests + a teeth proof), and the chapter-count
 * ghost-snapshot bug that mis-targeted "继续" is fixed (138f41c4/64b71c84).
 * surface could never restore decisions (a staged snapshot can't accept gate
 * resolutions), so "恢复决策" routed to surface was a dead no-op. Gate-phase
 * runs now take over like resumable ones. This predicate is retained to
 * document the gate phases (and to allow re-introducing a diversion if a real
 * regression ever resurfaces).
 */
export function isGateTakeoverPhase(phase: string | undefined): boolean {
  return phase === 'awaiting_decisions' || phase === 'awaiting_continuity_acceptance'
}

export interface StagedRunSurface {
  runId: string
  bookId: string
  chapter: number
  startedAt: number
}

export interface StagedResumeDeps {
  /** All known runs; used to look up the staged run + its gate phase. */
  runs: ReadonlyArray<RunIndexEntry>
  /** Book the composer is scoped to; staged runs are matched by book + chapter. */
  bookId: string | undefined
  /** Normal resumable path (writing / revising) — the existing takeover flow. */
  takeover: (chapter: number) => void | Promise<void>
  /** Gate-phase escape: surface the staged run so its purge banner is reachable
   *  WITHOUT launching the (prod-broken) takeover. */
  surface: (run: StagedRunSurface) => void
}

/** Find the staged run for `chapter` within the current book. Mirrors the
 *  begin-chapter button's book-scoping; the `runs` list is sorted newest-first
 *  upstream, so the first match is the latest staged run for the chapter. */
export function findStagedRunForChapter(
  runs: ReadonlyArray<RunIndexEntry>,
  chapter: number,
  bookId: string | undefined,
): RunIndexEntry | undefined {
  if (bookId === undefined) return undefined
  return runs.find(
    (r) => r.status === 'staged' && r.chapter === chapter && r.bookId === bookId,
  )
}

/**
 * Route the composer "继续第X章" / staged-banner "恢复(决策)" action for a chapter.
 * All staged runs — including gate-phase ones — take over: takeover halts at the
 * gate and re-emits the live revise gate, which is the only way to restore
 * decisions. `surface` is retained on the deps as a vestigial seam (no longer
 * called) so a diversion can be reinstated without re-threading the wiring.
 */
export async function routeStagedResume(
  chapter: number,
  deps: StagedResumeDeps,
): Promise<void> {
  await deps.takeover(chapter)
}
