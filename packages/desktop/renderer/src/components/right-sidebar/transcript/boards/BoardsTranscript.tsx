import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type MutableRefObject } from 'react'
import type { RunStagedInfo } from '@muses/writing-contracts'
import { BoardStrip } from './BoardStrip'
import { PlanBoard } from './PlanBoard'
import { ProseBoard, type ProseScrollTarget } from './ProseBoard'
import { ReviewBoardGates } from './ReviewBoardGates'
import { CAMERA_INITIAL, cameraReduce } from './camera-state'
import type { BoardsView, StageBlock } from './boards-view'
import { FaultTicker, type FaultAction } from './FaultTicker'
import { LiveTicker } from './LiveTicker'
import { LlmHealthChip } from './LlmHealthChip'
import { useActivityState } from './use-activity-state'
import { RunFaultModal } from './RunFaultModal'
import { isTakeoverGatePhase } from './fault-labels'

function pad4(value: number): string {
  return String(value).padStart(4, '0')
}

/** TBO Ship2 B9: content-growth signal for one board's stage blocks — visible
 *  text plus thinking chars (thinking renders on plan/review boards too, so
 *  pure-thinking periods must keep the pane following). */
function blocksSignal(blocks: StageBlock[]): number {
  return blocks.reduce(
    (n, b) => n + b.textLines.reduce((m, line) => m + line.length + 1, 0) + b.thinkingTokens,
    0,
  )
}

function statusLabel(status: string): string {
  const map: Record<string, string> = {
    running: '运行中',
    completed: '已完成',
    aborted: '已中止',
    errored: '出错',
    staged: '已暂存',
    purged: '已清除',
  }
  return map[status] ?? status
}

/** Staged-run action handlers owned by TranscriptDivision (IPC + busy state);
 *  the boards shell decides which of them surface where (ticker ≤2 + 详情,
 *  modal foot = full set). */
export interface FaultRunControls {
  resume: () => void
  release: () => void
  retry: () => void
  purge: () => void
  resuming: boolean
  releasing: boolean
  retrying: boolean
  purging: boolean
}

export interface FaultSurfaceInfo {
  count: number
  kind: 'staged' | 'errored'
  /** True while the run is currently staged/errored (beacon pulses); false =
   *  recovered history (chip goes is-quiet). */
  active: boolean
}

function buildFaultActions(
  staged: RunStagedInfo | undefined,
  controls: FaultRunControls | undefined,
): FaultAction[] {
  if (!staged || !controls) return []
  const gateRecovery = staged.recoverable && isTakeoverGatePhase(staged.phase)
  const actions: FaultAction[] = []
  if (gateRecovery || staged.availableActions.includes('resume')) {
    actions.push({
      key: 'resume',
      label: gateRecovery
        ? (controls.resuming ? '恢复中' : '恢复决策')
        : (controls.resuming ? '继续中' : '继续'),
      busy: controls.resuming,
      onClick: controls.resume,
    })
  }
  if (staged.availableActions.includes('release')) {
    actions.push({ key: 'release', label: controls.releasing ? '放行中' : '放行', busy: controls.releasing, onClick: controls.release })
  }
  if (staged.availableActions.includes('retry')) {
    actions.push({ key: 'retry', label: controls.retrying ? '重试中' : '重试', busy: controls.retrying, onClick: controls.retry })
  }
  if (staged.availableActions.includes('purge')) {
    actions.push({ key: 'purge', label: controls.purging ? '清除中' : '清除', busy: controls.purging, onClick: controls.purge })
  }
  return actions
}

export function BoardsTranscript({
  runId,
  live,
  view,
  faultControls,
  onFaultSurfaceChange,
  openFaultModalRef,
}: {
  runId: string | null
  live: boolean
  /** Acquired once by the owner (TranscriptDivision) via useBoardsEvents —
   *  SP-E T2 single-acquisition: this component no longer subscribes itself. */
  view: BoardsView | null
  faultControls?: FaultRunControls | undefined
  onFaultSurfaceChange?: ((surface: FaultSurfaceInfo | null) => void) | undefined
  openFaultModalRef?: MutableRefObject<(() => void) | null> | undefined
}) {
  const [camera, dispatch] = useReducer(cameraReduce, CAMERA_INITIAL)
  const activity = useActivityState(view, { live, bookId: view?.bookId ?? null })

  // TBO Ship2 B9: per-board monotonic content versions for stick-to-bottom.
  const followSignals = useMemo(() => {
    if (!view) return { plan: 0, prose: 0, review: 0 }
    const streamingText = view.prose.streamingAttemptId
      ? (view.prose.attemptText[view.prose.streamingAttemptId] ?? []).reduce(
          (n, line) => n + line.length + 1,
          0,
        )
      : 0
    const appliedOps = Object.values(view.prose.editOps).reduce(
      (n, ops) => n + ops.filter((op) => op.state === 'applied').length,
      0,
    )
    return {
      plan: blocksSignal(view.plan.blocks),
      prose: streamingText + appliedOps + view.prose.attempts.length,
      review: blocksSignal(view.review.blocks) + view.review.audits.length,
    }
  }, [view])
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(null)
  const [scrollTarget, setScrollTarget] = useState<ProseScrollTarget | null>(null)
  const [faultModalOpen, setFaultModalOpen] = useState(false)
  const prevStatus = useRef<string | null>(null)

  useEffect(() => {
    setSelectedAttemptId(null)
    setScrollTarget(null)
    setFaultModalOpen(false)
  }, [runId])

  const openFaultModal = useCallback(() => setFaultModalOpen(true), [])
  useEffect(() => {
    if (!openFaultModalRef) return
    openFaultModalRef.current = openFaultModal
    return () => {
      openFaultModalRef.current = null
    }
  }, [openFaultModalRef, openFaultModal])

  const handleJumpToProse = (attemptId: string | null, line: number | null): void => {
    dispatch({ type: 'user-gesture', board: 'prose' })
    if (attemptId !== null) setSelectedAttemptId(attemptId)
    if (line !== null) setScrollTarget({ attemptId, line })
  }

  useEffect(() => {
    if (!live || !view) return
    dispatch({ type: 'live-board-changed', board: view.camera.liveBoard })
  }, [live, view?.camera.liveBoard])

  useEffect(() => {
    if (!view) return
    if (prevStatus.current === 'running' && view.status !== 'running') {
      dispatch({ type: 'run-ended' })
    }
    prevStatus.current = view.status
  }, [view?.status])

  // Chip lift (vune v4.1 层1): report the run's fault surface so
  // TranscriptDivision can render the persistent chip in the tab strip.
  const status = view?.status
  const faultCount = view?.faults.length ?? 0
  const faultActive = status === 'staged' || status === 'errored'
  useEffect(() => {
    if (!onFaultSurfaceChange) return
    if (faultCount === 0 && !faultActive) {
      onFaultSurfaceChange(null)
      return
    }
    onFaultSurfaceChange({
      count: Math.max(faultCount, 1),
      kind: status === 'errored' ? 'errored' : 'staged',
      active: faultActive,
    })
  }, [onFaultSurfaceChange, faultCount, faultActive, status, runId])
  useEffect(() => {
    return () => onFaultSurfaceChange?.(null)
  }, [onFaultSurfaceChange])

  if (!view) {
    return <div className="rs-empty">加载中...</div>
  }

  const showBackToLive = live && camera.mode === 'manual' && view.status === 'running'
  const lastFault = view.faults[view.faults.length - 1]
  const fullFaultActions = faultActive ? buildFaultActions(view.staged, faultControls) : []

  return (
    <div className="tx-boards">
      <BoardStrip
        active={camera.board}
        onUserSwipe={(board) => dispatch({ type: 'user-gesture', board })}
        followEnabled={live && view.status === 'running'}
        followSignals={followSignals}
        // RX-E13: while a reviser performs, the prose camera belongs to the
        // redaction spotlight (ProseBoard), not the streaming tail.
        followSuspended={{ prose: view.livePhase === 'revising' }}
        trailing={
          faultActive ? (
            // Single-host trailing slot (v4.1 D6): staged/errored swaps the
            // status pill for the ticker — same row, zero layout shift.
            // back-to-live requires status running, so it never co-occurs.
            <FaultTicker
              kind={view.status === 'errored' ? 'errored' : 'staged'}
              phase={view.staged?.phase ?? lastFault?.phase ?? 'run'}
              reason={
                view.status === 'errored'
                  ? '运行出错'
                  : (view.staged?.reason ?? lastFault?.reason ?? 'stage-error')
              }
              message={view.staged?.message ?? lastFault?.message}
              actions={fullFaultActions.slice(0, 2)}
              onOpenDetail={openFaultModal}
            />
          ) : (
            // Boss 2026-07-06: the live state rides the SAME ticker shell as
            // the fault banner — heartbeat in the window, status in the cell,
            // 回到直播 floating on hover like a fault action.
            <LiveTicker
              label={statusLabel(view.status)}
              running={view.status === 'running'}
              chapterLabel={`第 ${pad4(view.chapter)} 章`}
              activity={activity}
              extra={<LlmHealthChip bookId={view.bookId} />}
              showBackToLive={showBackToLive}
              onBackToLive={() => {
                setSelectedAttemptId(null)
                setScrollTarget(null)
                dispatch({ type: 'back-to-live', liveBoard: view.camera.liveBoard })
              }}
            />
          )
        }
        children={{
          plan: <PlanBoard blocks={view.plan.blocks} live={live} />,
          prose: (
            <ProseBoard
              prose={view.prose}
              bookId={view.bookId}
              chapter={view.chapter}
              live={live}
              selectedAttemptId={selectedAttemptId}
              scrollTarget={scrollTarget}
              onScrollTargetClear={() => setScrollTarget(null)}
              onSelectAttempt={(id) => {
                setSelectedAttemptId(id)
                dispatch({ type: 'user-gesture', board: 'prose' })
              }}
              audits={view.review.audits}
              activity={view.camera.liveBoard === 'prose' ? activity : null}
            />
          ),
          review: (
            <ReviewBoardGates
              view={view}
              live={live}
              onJumpToProse={handleJumpToProse}
              activity={view.camera.liveBoard === 'review' ? activity : null}
            />
          ),
        }}
      />
      {faultModalOpen && (
        <RunFaultModal
          chapter={view.chapter}
          runId={view.runId}
          faults={view.faults}
          actions={fullFaultActions}
          onClose={() => setFaultModalOpen(false)}
        />
      )}
    </div>
  )
}
