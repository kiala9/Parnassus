import type { EditOpCard } from './boards-view'

/** Redaction-reveal lifecycle (spec 2026-07-06) — the shared pure state
 *  machine behind the censor-bar presentation of AI edits:
 *  covering (ink bar over the old span) → revealing (new text typed onto the
 *  bar) → settled (bar fades, faint trace remains; hover pill offers the
 *  原文↔改文 view toggle). Both hosts consume this: the boards reviser ops
 *  (React spans) and, later, the editor rewrite (CM6 decorations).
 *
 *  Progress state (revealedChars ticks) is HELD by the host — ProseBoard
 *  keeps a Map<opId, RxTrace> in a ref so a board-tab remount renders
 *  already-settled traces as settled instead of replaying (reve #6). */

export type RxPhase = 'covering' | 'revealing' | 'settled'
export type RxView = 'new' | 'old'
export type RxKind = 'replace' | 'insert' | 'delete'

export type RxTrace = {
  readonly opId: string
  readonly phase: RxPhase
  /** View toggle state — pure view, never affects what text is live. */
  readonly view: RxView
  readonly kind: RxKind
  /** Revealing progress in characters of newSnippet. */
  readonly revealedChars: number
  /** Total reveal target = newSnippet length (0 for delete). */
  readonly targetChars: number
}

/** kind comes from the tool ground truth — NOT from snippet presence, which
 *  misclassifies a delete whose oldSnippet was truncated to '' (reve #4). */
const KIND_BY_TOOL: Partial<Record<EditOpCard['tool'], RxKind>> = {
  replace_range: 'replace',
  insert: 'insert',
  delete: 'delete',
}

/** Build the initial trace for an op, or null when the op must not mark the
 *  prose: finish_revision (no text change), failed/skipped (nothing kept),
 *  pending/running (nothing applied yet). Archive replay and reduced motion
 *  land directly on settled — never replay the animation. */
export function rxTraceFrom(
  card: EditOpCard,
  opts: { live: boolean; reducedMotion: boolean },
): RxTrace | null {
  const kind = KIND_BY_TOOL[card.tool]
  if (!kind) return null
  if (card.state !== 'applied') return null
  const targetChars = kind === 'delete' ? 0 : (card.newSnippet?.length ?? 0)
  const settled = !opts.live || opts.reducedMotion
  return {
    opId: card.opId,
    phase: settled ? 'settled' : 'covering',
    view: 'new',
    kind,
    revealedChars: settled ? targetChars : 0,
    targetChars,
  }
}

/** Advance the reveal by tickChars; settles once the whole newSnippet is out
 *  (delete has nothing to reveal — it settles into the ink dash immediately). */
export function rxAdvance(trace: RxTrace, tickChars: number): RxTrace {
  if (trace.phase === 'settled') return trace
  const revealed = Math.min(trace.targetChars, trace.revealedChars + Math.max(0, tickChars))
  if (revealed >= trace.targetChars) {
    return { ...trace, phase: 'settled', revealedChars: trace.targetChars }
  }
  return { ...trace, phase: 'revealing', revealedChars: revealed }
}

/** Flip 原文↔改文 on a settled trace. Pure view: accept/apply semantics are
 *  untouched by this. Non-settled traces don't toggle. */
export function rxToggleView(trace: RxTrace): RxTrace {
  if (trace.phase !== 'settled') return trace
  return { ...trace, view: trace.view === 'new' ? 'old' : 'new' }
}

/** RX-E14: batch backpressure. The serial reveal driver ticks every ~45ms;
 *  a burst of write-tool ops piles thousands of chars into the queue, and a
 *  fixed 2-chars-per-tick pace would fall minutes behind reality. Scale the
 *  tick so the WHOLE backlog drains within the lag budget — shallow queues
 *  keep the slow typewriter feel, deep ones type faster. */
const RX_BASE_TICK_CHARS = 2
const RX_LAG_BUDGET_TICKS = 133 // ≈6s at 45ms per tick

export function rxTickChars(backlogChars: number): number {
  return Math.max(RX_BASE_TICK_CHARS, Math.ceil(backlogChars / RX_LAG_BUDGET_TICKS))
}
