import { useEffect, useReducer, useRef, useState } from 'react'
import { BoardStrip } from './BoardStrip'
import { PlanBoard } from './PlanBoard'
import { ProseBoard, type ProseScrollTarget } from './ProseBoard'
import { ReviewBoardGates } from './ReviewBoardGates'
import { CAMERA_INITIAL, cameraReduce } from './camera-state'
import { useBoardsEvents } from './use-boards-events'

function pad4(value: number): string {
  return String(value).padStart(4, '0')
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

export function BoardsTranscript({
  runId,
  live,
}: {
  runId: string | null
  live: boolean
}) {
  const view = useBoardsEvents(runId, { live })
  const [camera, dispatch] = useReducer(cameraReduce, CAMERA_INITIAL)
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(null)
  const [scrollTarget, setScrollTarget] = useState<ProseScrollTarget | null>(null)
  const prevStatus = useRef<string | null>(null)

  useEffect(() => {
    setSelectedAttemptId(null)
    setScrollTarget(null)
  }, [runId])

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

  if (!view) {
    return <div className="rs-empty">加载中...</div>
  }

  const showBackToLive = live && camera.mode === 'manual' && view.status === 'running'

  return (
    <div className="tx-boards">
      <BoardStrip
        active={camera.board}
        onUserSwipe={(board) => dispatch({ type: 'user-gesture', board })}
        trailing={
          <>
            {showBackToLive && (
              <button
                type="button"
                className="tx-back-to-live"
                onClick={() => {
                  setSelectedAttemptId(null)
                  setScrollTarget(null)
                  dispatch({ type: 'back-to-live', liveBoard: view.camera.liveBoard })
                }}
              >
                回到直播
              </button>
            )}
            <span className={`tx-boards-status is-${view.status}`} title={`第 ${pad4(view.chapter)} 章`}>
              {statusLabel(view.status)}
            </span>
          </>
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
            />
          ),
          review: <ReviewBoardGates view={view} live={live} onJumpToProse={handleJumpToProse} />,
        }}
      />
    </div>
  )
}
