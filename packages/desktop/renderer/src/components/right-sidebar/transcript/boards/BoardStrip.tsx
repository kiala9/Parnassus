import { useEffect, useRef, type ReactNode } from 'react'
import type { BoardId } from './boards-view'
import { useStickToBottom } from './use-stick-to-bottom'
import { IconArrowDown } from '../../../icons.js'

const BOARDS: BoardId[] = ['plan', 'prose', 'review']
const BOARD_LABELS: Record<BoardId, string> = {
  plan: '规划',
  prose: '正文',
  review: '审读',
}
const BOARD_PANEL_LABELS: Record<BoardId, string> = {
  plan: '规划板',
  prose: '正文板',
  review: '审读板',
}

const SWIPE_THRESHOLD_PX = 48

/**
 * TBO Ship2 B9: one follow-aware scroll pane per board. Panes never unmount
 * (inert + translateX reveal), so each pane's hook instance IS the per-board
 * follow memory. The pill floats sticky at the pane's bottom-center
 * (locate-float owns bottom-right in the prose pane) and only exists while
 * live-following is broken — dead-control rule.
 */
function FollowPane({
  label,
  inactive,
  enabled,
  signal,
  children,
}: {
  label: string
  inactive: boolean
  enabled: boolean
  signal: number
  children: ReactNode
}) {
  const paneRef = useRef<HTMLDivElement>(null)
  const stick = useStickToBottom(paneRef, { enabled })
  useEffect(() => {
    if (signal > 0) stick.notifyContent()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signal])
  return (
    <div
      ref={paneRef}
      className="tx-board-pane"
      role="tabpanel"
      aria-label={label}
      onScroll={stick.onScroll}
      {...(inactive ? { inert: '' as const } : {})}
    >
      {children}
      {enabled && !stick.following && (
        <div className="tx-follow-float-wrap">
          <button type="button" className="tx-follow-float" onClick={stick.follow}>
            <IconArrowDown size={12} />
            跟随直播
          </button>
        </div>
      )}
    </div>
  )
}

export function BoardStrip({
  active,
  onUserSwipe,
  children,
  trailing,
  followEnabled = false,
  followSignals,
  followSuspended,
}: {
  active: BoardId
  onUserSwipe: (board: BoardId) => void
  children: { plan: ReactNode; prose: ReactNode; review: ReactNode }
  /** Right-aligned extra content on the pager row (e.g. run status chip). */
  trailing?: ReactNode
  /** TBO Ship2 B9: live && run in flight — gates stick-to-bottom + pill. */
  followEnabled?: boolean
  /** Monotonic per-board content versions; a bump means "content grew". */
  followSignals?: Record<BoardId, number>
  /** RX-E13: boards whose tail-follow is suspended (the revise spotlight owns
   *  the prose camera while a reviser is performing — tailing shows the wrong
   *  place and fights the show). */
  followSuspended?: Partial<Record<BoardId, boolean>>
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const pointerRef = useRef<{ x: number; y: number; fired: boolean } | null>(null)
  const activeIndex = BOARDS.indexOf(active)

  const swipeTo = (board: BoardId): void => {
    if (board !== active) onUserSwipe(board)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'ArrowRight' && activeIndex < BOARDS.length - 1) {
      e.preventDefault()
      onUserSwipe(BOARDS[activeIndex + 1]!)
    } else if (e.key === 'ArrowLeft' && activeIndex > 0) {
      e.preventDefault()
      onUserSwipe(BOARDS[activeIndex - 1]!)
    }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    // Do NOT capture here: with pointer capture active, pointerup — and the
    // click synthesized from it — retarget to the track, so every button
    // inside the panes (attempt rail, locator, card toggles) goes dead in a
    // real browser while jsdom tests stay green (boss bug 2026-06-10 三报).
    pointerRef.current = { x: e.clientX, y: e.clientY, fired: false }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const p = pointerRef.current
    if (!p || p.fired) return
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    if (Math.abs(dy) > Math.abs(dx)) return
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX) return
    p.fired = true
    // Capture only once the gesture is unambiguously a swipe: from here on
    // the retargeting is what we want — it swallows the accidental click on
    // whatever sat under the finger.
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* jsdom may not implement pointer capture */
    }
    if (dx < 0 && activeIndex < BOARDS.length - 1) {
      onUserSwipe(BOARDS[activeIndex + 1]!)
    } else if (dx > 0 && activeIndex > 0) {
      onUserSwipe(BOARDS[activeIndex - 1]!)
    }
  }

  const onPointerUp = (): void => {
    pointerRef.current = null
  }

  return (
    <div className="tx-board-strip">
      {/* LCD A3: the whole row is one dot-matrix LED screen — the shell
          (dark glass + unlit dots + pixel grid) is painted once here, so tab
          cells and the ticker window sit on a single continuous surface. */}
      <div className="tx-lcd-bar" role="tablist" aria-label="看板切换">
        {BOARDS.map((board) => (
          <button
            key={board}
            type="button"
            role="tab"
            className={`tx-lcd-tab${board === active ? ' is-active' : ''}`}
            aria-current={board === active ? true : undefined}
            onClick={() => swipeTo(board)}
          >
            {BOARD_LABELS[board]}
          </button>
        ))}
        {trailing !== undefined && <span className="tx-board-strip-trailing">{trailing}</span>}
      </div>
      <div
        ref={trackRef}
        className="tx-board-track"
        tabIndex={0}
        role="group"
        aria-label="运行看板"
        style={{ transform: `translateX(-${activeIndex * 100}%)` }}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {BOARDS.map((board) => (
          <FollowPane
            key={board}
            label={BOARD_PANEL_LABELS[board]}
            inactive={board !== active}
            enabled={followEnabled && followSuspended?.[board] !== true}
            signal={followSignals?.[board] ?? 0}
          >
            {children[board]}
          </FollowPane>
        ))}
      </div>
    </div>
  )
}
