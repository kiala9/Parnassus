/**
 * Shared streaming-segment reducer (Ship 2 — transcript 节点模型统一).
 *
 * SINGLE implementation of the streaming merge rule, consumed by both:
 *   - main:     main/ipc/session-handlers.ts runStreamingChatTurn append()
 *   - renderer: renderer/src/hooks/use-session.ts onChatStreaming buffer
 *
 * Rule: a text/thinking delta merges into the trailing segment when the kinds
 * match; otherwise it opens a new segment. A trailing toolCall/askQuestion
 * segment therefore acts as a natural merge barrier. toolCall/askQuestion
 * segments themselves travel over their own channels and never pass through
 * here.
 */

import type { ChatSegment } from './session'

export type StreamingSegmentKind = 'text' | 'thinking'

/**
 * Merge one streaming delta into the segment list. Pure: the input array and
 * its segments are never mutated (the renderer relies on fresh references for
 * React state; main simply reassigns its local array). An empty delta is a
 * no-op and returns the input contents unchanged.
 */
export function appendStreamDelta(
  segments: readonly ChatSegment[],
  kind: StreamingSegmentKind,
  delta: string,
): ChatSegment[] {
  if (!delta) return [...segments]
  const last = segments[segments.length - 1]
  if (last && last.kind === kind) {
    return [...segments.slice(0, -1), { ...last, text: last.text + delta }]
  }
  return [...segments, { kind, text: delta }]
}

/** Hard cap for a derived thinking-segment title. */
export const THINKING_TITLE_MAX_LEN = 20

/** Sentence/clause terminators a long first line is cut at. */
const CLAUSE_BREAK_RE = /[。！？!?；;，,、…—]/

/**
 * thinking title v1 — local heuristic (provider reasoning-summary wiring is a
 * later open item). First non-empty line; if that line is too long, cut at
 * the first sentence/clause boundary within range, else hard-truncate at
 * THINKING_TITLE_MAX_LEN with an ellipsis. Undefined when nothing derivable.
 */
export function deriveThinkingTitle(text: string): string | undefined {
  const line = text
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0)
  if (!line) return undefined
  if (line.length <= THINKING_TITLE_MAX_LEN) return line
  const breakAt = line.search(CLAUSE_BREAK_RE)
  if (breakAt > 0 && breakAt <= THINKING_TITLE_MAX_LEN) {
    return line.slice(0, breakAt)
  }
  return line.slice(0, THINKING_TITLE_MAX_LEN) + '…'
}

/**
 * Ship 5 layer-1: drop the TRAILING run of thinking segments — the exact
 * shape a rolled-back streaming attempt leaves behind (a rollback-eligible
 * attempt delivered only thinking deltas, and toolCall/askQuestion segments
 * act as natural barriers). Pure: returns a fresh array; input never mutated.
 * Consumed by BOTH main (session-handlers onAttemptRollback) and renderer
 * (use-session onChatStreamingRollback) — same parity rule as Ship 2.
 */
export function dropTrailingThinking(
  segments: readonly ChatSegment[],
): ChatSegment[] {
  let end = segments.length
  while (end > 0 && segments[end - 1]!.kind === 'thinking') end -= 1
  return segments.slice(0, end)
}

/**
 * Finalization pass: fill in `title` on every thinking segment that lacks one
 * and can derive one. Called where the main side closes thinking segments —
 * the mid-flight patch points and the finalize intake — never per keystroke.
 * Existing titles (e.g. a future provider-supplied one) are preserved.
 */
export function withThinkingTitles(segments: readonly ChatSegment[]): ChatSegment[] {
  return segments.map((seg) => {
    if (seg.kind !== 'thinking' || seg.title !== undefined) return seg
    const title = deriveThinkingTitle(seg.text)
    return title === undefined ? seg : { ...seg, title }
  })
}
