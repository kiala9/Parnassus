import type { RunIndexEntry } from '@muses/writing-contracts'

/**
 * Phases where a staged run is parked at a DECISION GATE (revise decision or
 * continuity acceptance) holding a good audited draft. Re-entering these via
 * the production takeover path re-runs the pipeline destructively — it burns
 * cost and flips the run `staged → running → aborted`, stranding the draft and
 * locking the chapter slot. So the composer "继续" must NOT take over a
 * gate-phase staged run; it must surface the run for cleanup instead (止血).
 *
 * Non-gate phases (writing / revising / auditing …) remain resumable and keep
 * the normal takeover path.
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
 * Route the composer "继续第X章" / staged-banner "恢复" action for a chapter.
 * Gate-phase staged runs are surfaced (so the user can purge/clean the slot);
 * everything else keeps the existing takeover path unchanged.
 */
export async function routeStagedResume(
  chapter: number,
  deps: StagedResumeDeps,
): Promise<void> {
  const staged = findStagedRunForChapter(deps.runs, chapter, deps.bookId)
  if (staged && isGateTakeoverPhase(staged.staged?.phase)) {
    deps.surface({
      runId: staged.runId,
      bookId: staged.bookId,
      chapter: staged.chapter,
      startedAt: staged.startedAt,
    })
    return
  }
  await deps.takeover(chapter)
}
