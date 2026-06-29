import { useRunGate } from '../../../../contexts/run-gate'
import { ReviewBoard } from './ReviewBoard'
import type { BoardsView } from './boards-view'
import { ReviseGatePicker } from './ReviseGatePicker'
import { shouldRenderContinuityGate } from '../../../canvas/continuity-gate-visibility'
import { ContinuityAuditGate } from '../../../canvas/ContinuityAuditGate'
import {
  isContinuityAuditFailurePending,
  shouldRenderStoryConflictCards,
} from '../../../canvas/story-conflict-visibility'
import { StoryConflictCards } from '../../../canvas/StoryConflictCards'
import { useBoardsMode } from '../../../../contexts/boards-mode'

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
  const {
    state,
    rewrittenConflicts,
    resolveStoryConflict,
    dismissStoryConflict,
    revokeStoryConflict,
  } = runGate
  const boardsMode = useBoardsMode()
  const isLive =
    boardsMode &&
    view.runId === state.runId &&
    live === true &&
    state.status !== 'staged'

  const fresh = view.review.audits.filter((c) => !c.stale)
  const currentAuditSeq = fresh.length ? Math.max(...fresh.map((c) => c.seq)) : null
  const reviseGate =
    isLive && state.reviseGate
      ? {
          payload: state.reviseGate,
          resolveRevise: runGate.resolveRevise,
          currentAuditSeq,
          onJumpToProse,
          continuityGatePending: state.continuityGate != null && state.continuityGate.pending != null,
        }
      : undefined

  const renderFallbackPicker = isLive && state.reviseGate && currentAuditSeq === null

  const renderContinuityGate =
    isLive &&
    state.continuityGate &&
    shouldRenderContinuityGate({
      status: state.status,
      phase: state.phase,
      pending: state.continuityGate.pending,
    })

  const renderStoryConflictCards =
    isLive &&
    shouldRenderStoryConflictCards({
      status: state.status,
      continuityGatePending: state.continuityGate?.pending,
      hasWarnings: (state.storyConflictWarnings?.length ?? 0) > 0,
      continuityAuditDue: state.continuityAuditDue,
      continuityAuditFailed: isContinuityAuditFailurePending(state.continuityGate?.pending),
    })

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
              continuitySettled={state.reviseGate!.continuitySettled}
              smallCa={state.reviseGate!.smallCa}
              continuityGatePending={state.continuityGate != null && state.continuityGate.pending != null}
            />
          )}
          {renderContinuityGate && (
            <ContinuityAuditGate
              runId={state.runId || ''}
              chapter={state.chapter || 1}
              phase={state.continuityGate!.phase}
              pending={state.continuityGate!.pending}
              {...(state.continuityGate!.delegatedContinuityIssueIds !== undefined
                ? { delegatedContinuityIssueIds: state.continuityGate!.delegatedContinuityIssueIds }
                : {})}
            />
          )}
          {renderStoryConflictCards && (
            <StoryConflictCards
              warnings={state.storyConflictWarnings}
              decisions={state.storyConflictDecisions}
              {...(rewrittenConflicts ? { rewrittenConflicts } : {})}
              onResolve={resolveStoryConflict}
              onDismiss={dismissStoryConflict}
              onRevoke={revokeStoryConflict}
            />
          )}
        </div>
      )}
    </>
  )
}
