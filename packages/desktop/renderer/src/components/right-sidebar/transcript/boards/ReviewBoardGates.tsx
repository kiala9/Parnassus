import { useRunGateFor } from '../../../../contexts/run-gate-store'
import { GateTriptych } from './GateTriptych'
import { ReviewBoard } from './ReviewBoard'
import type { BoardsView } from './boards-view'
import type { ActivityState } from './activity-state'
import { ReviseGatePicker } from './ReviseGatePicker'
import { shouldRenderContinuityGate } from '../../../canvas/continuity-gate-visibility'
import { ContinuityAuditGate } from '../../../canvas/ContinuityAuditGate'
import {
  isContinuityAuditFailurePending,
  shouldRenderStoryConflictCards,
} from '../../../canvas/story-conflict-visibility'
import { StoryConflictCards } from '../../../canvas/StoryConflictCards'

export function ReviewBoardGates({
  view,
  live,
  onJumpToProse = () => {},
  activity,
}: {
  view: BoardsView
  live: boolean
  onJumpToProse?: (attemptId: string | null, line: number | null) => void
  /** TBO Ship2 B5: threaded to ReviewBoard's activity bar. */
  activity?: ActivityState | null
}) {
  const runGate = useRunGateFor(view.runId)
  const {
    state,
    rewrittenConflicts,
    resolveStoryConflict,
    dismissStoryConflict,
    revokeStoryConflict,
  } = runGate
  // SP-D: gates render for ANY run the board shows (staged/completed included),
  // not just the single live running run. `present` = the per-runId store has a
  // slice for view.runId; per-gate visibility (reviseGate presence /
  // shouldRender*) does the rest. Completed runs have cleared gates → naturally
  // read-only; staged runs are hydrated from gateSurface → resolvable in place.
  // `live` prop retained for ReviewBoard's own (non-gate) rendering.
  const showGates = runGate.present

  const fresh = view.review.audits.filter((c) => !c.stale)
  const currentAuditSeq = fresh.length ? Math.max(...fresh.map((c) => c.seq)) : null
  const reviseGate =
    showGates && state.reviseGate
      ? {
          payload: state.reviseGate,
          resolveRevise: runGate.resolveRevise,
          currentAuditSeq,
          onJumpToProse,
          continuityGatePending: state.continuityGate != null && state.continuityGate.pending != null,
        }
      : undefined

  const renderFallbackPicker = showGates && state.reviseGate && currentAuditSeq === null

  const renderContinuityGate =
    showGates &&
    state.continuityGate &&
    shouldRenderContinuityGate({
      status: state.status,
      phase: state.phase,
      pending: state.continuityGate.pending,
    })

  // SP-D (luga F2 fix (a)): staged story-conflict is a BOARD-only concern —
  // handle it here rather than in the shared shouldRenderStoryConflictCards
  // helper, which the legacy drawer also consumes (the drawer's staged state
  // keeps residual storyConflictWarnings, so allowing 'staged' in the shared
  // helper regressed the drawer). The board's staged slice carries a hydrated
  // conflict surface (from gateSurface); show it directly.
  const stagedConflicts =
    state.status === 'staged' && (state.storyConflictWarnings?.length ?? 0) > 0
  const renderStoryConflictCards =
    showGates &&
    (stagedConflicts ||
      shouldRenderStoryConflictCards({
        status: state.status,
        continuityGatePending: state.continuityGate?.pending,
        hasWarnings: (state.storyConflictWarnings?.length ?? 0) > 0,
        continuityAuditDue: state.continuityAuditDue,
        continuityAuditFailed: isContinuityAuditFailurePending(state.continuityGate?.pending),
      }))

  return (
    <>
      {/* TBO Ship5 T1: 裁决台三联卡 — read-only gate dashboard (kole ②:
          runGate state handed down as a prop, no second useRunGateFor). */}
      <GateTriptych view={view} state={showGates ? state : null} live={live} />
      <ReviewBoard view={view} live={live} onJumpToProse={onJumpToProse} reviseGate={reviseGate} activity={activity ?? null} />
      {showGates && (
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
              availableActions={state.reviseGate!.availableActions}
              lengthValidation={state.reviseGate!.lengthValidation}
              smallCa={state.reviseGate!.smallCa}
              continuityGatePending={state.continuityGate != null && state.continuityGate.pending != null}
            />
          )}
          {renderContinuityGate && (
            <div data-vdk-anchor="continuity">
            <ContinuityAuditGate
              runId={state.runId || ''}
              chapter={state.chapter || 1}
              phase={state.continuityGate!.phase}
              pending={state.continuityGate!.pending}
              {...(state.continuityGate!.lengthValidation !== undefined
                ? { lengthValidation: state.continuityGate!.lengthValidation }
                : {})}
              {...(state.continuityGate!.delegatedContinuityIssueIds !== undefined
                ? { delegatedContinuityIssueIds: state.continuityGate!.delegatedContinuityIssueIds }
                : {})}
            />
            </div>
          )}
          {renderStoryConflictCards && (
            <div data-vdk-anchor="conflict">
            <StoryConflictCards
              warnings={state.storyConflictWarnings}
              decisions={state.storyConflictDecisions}
              {...(rewrittenConflicts ? { rewrittenConflicts } : {})}
              onResolve={resolveStoryConflict}
              onDismiss={dismissStoryConflict}
              onRevoke={revokeStoryConflict}
            />
            </div>
          )}
        </div>
      )}
    </>
  )
}
