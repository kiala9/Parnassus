import { useRunGate } from '../../../../contexts/run-gate'
import { ReviewBoard } from './ReviewBoard'
import type { BoardsView } from './boards-view'
import { ReviseGatePicker } from './ReviseGatePicker'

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

  const renderFallbackPicker = isLive && state.reviseGate && currentAuditSeq === null

  return (
    <>
      <ReviewBoard view={view} live={live} onJumpToProse={onJumpToProse} reviseGate={reviseGate} />
      {isLive && (
        <div data-testid="review-board-live-gates" className="tx-board-gates">
          {renderFallbackPicker && (
            <ReviseGatePicker
              runId={view.runId}
              auditReport={state.reviseGate!.auditReport}
              reviseIssues={state.reviseGate!.reviseIssues}
              againstAttemptId={null}
              resolveRevise={runGate.resolveRevise}
              onJumpToProse={onJumpToProse}
              issues={[]}
            />
          )}
        </div>
      )}
    </>
  )
}
