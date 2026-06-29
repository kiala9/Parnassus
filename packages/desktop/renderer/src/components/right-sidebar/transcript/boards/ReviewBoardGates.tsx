import React from 'react'
import { useRunGate } from '../../../../contexts/run-gate'
import { ReviewBoard } from './ReviewBoard'
import type { BoardsView } from './boards-view'

export function ReviewBoardGates({
  view,
  live,
  onJumpToProse = () => {},
}: {
  view: BoardsView
  live: boolean
  onJumpToProse?: (attemptId: string | null, line: number | null) => void
}) {
  const runGate = useRunGate()
  const { state } = runGate
  const isLive = view.runId === state.runId && live === true && state.status !== 'staged'
  const fresh = view.review.audits.filter((c) => !c.stale)
  const currentAuditSeq = fresh.length ? Math.max(...fresh.map((c) => c.seq)) : null
  const reviseGate = isLive && state.reviseGate
    ? { payload: state.reviseGate, resolveRevise: runGate.resolveRevise, currentAuditSeq, onJumpToProse }
    : undefined

  return (
    <>
      <ReviewBoard view={view} live={live} onJumpToProse={onJumpToProse} reviseGate={reviseGate} />
      {isLive && (
        <div data-testid="review-board-live-gates" className="tx-board-gates">
          {/* T7 ContinuityAuditGate · T8 StoryConflictCards · fallback picker when currentAuditSeq===null */}
        </div>
      )}
    </>
  )
}
