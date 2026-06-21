import { useCallback, useState } from 'react'
import { useWorkshop } from './workshop-context.js'
import type { WorkshopView } from './workshop-reducer.js'

interface WorkshopTopBarProps {
  readonly bookTitle: string
  readonly genre?: string
  readonly onClose?: () => void
  /**
   * Optional "AI 建议重组" trigger (restructure mode). Hide-on-undef
   * (guardrail #7): absent -> no button rendered. The handler comes
   * from WorkshopScreen's single useOutlinerRun instance.
   */
  readonly onRestructureAI?: () => void
  /**
   * When true, the AI restructure button shows a disabled+spinner
   * state instead of hiding (running state, N2). Capability-missing
   * (no handler) hides; running disables. Passed from WorkshopScreen's
   * useOutlinerRun.isRunning. This is the GLOBAL one-run-at-a-time
   * guardrail: any run (chapter-create / volume-expand / restructure)
   * disables the button.
   */
  readonly aiRunning?: boolean
  /**
   * D#15: true only when the active run is a restructure (vs aiRunning,
   * which is true for ANY run). When set, the button reads
   * 「结构重组中…」 with the in-place spinner ring instead of the generic
   * "AI 思考中..." — so the button the author clicked spins with its own
   * label. During a non-restructure run aiRunning is true but this is
   * false, keeping the plain disabled "AI 思考中..." state.
   */
  readonly restructureRunning?: boolean
  /**
   * Fix 3: abort the in-flight restructure run. Since the bottom AiSpinner
   * (the old global abort) was removed, restructure runs need their own
   * abort affordance. When wired AND restructureRunning, a small 「中止」
   * sits next to the 结构重组中… label and calls this handler
   * (= outlinerRun.cancelRun).
   */
  readonly onAbortRestructure?: () => void
  /**
   * Optional confirmation prompt invoked when the user is about to lose
   * unsaved edits. Defaults to window.confirm; tests can inject a stub
   * so the assertion path stays deterministic.
   */
  readonly confirmDiscard?: (message: string) => boolean
}

const DEFAULT_DISCARD_MESSAGE = '有未保存的大纲编辑，切换将丢弃更改。继续？'

function defaultConfirm(message: string): boolean {
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') {
    return true
  }
  return window.confirm(message)
}

export function WorkshopTopBar({
  bookTitle,
  genre,
  onClose,
  onRestructureAI,
  aiRunning,
  restructureRunning,
  onAbortRestructure,
  confirmDiscard,
}: WorkshopTopBarProps) {
  const { state, dispatch } = useWorkshop()
  const confirmFn = confirmDiscard ?? defaultConfirm
  const [confirmRestructure, setConfirmRestructure] = useState(false)

  const guardDirty = useCallback((): boolean => {
    if (state.dirtyNodeIds.size === 0) return true
    if (!confirmFn(DEFAULT_DISCARD_MESSAGE)) return false
    // Drop every in-flight edit buffer alongside the dirty markers so
    // the prompt's "discard" promise actually flushes the visible beat
    // text in ChapterPanel.BeatEditor — previously CLEAR_DIRTY only
    // cleared the marker and the buffer kept rendering its stale
    // contents.
    dispatch({ type: 'CLEAR_ALL_DIRTY' })
    return true
  }, [state.dirtyNodeIds, dispatch, confirmFn])

  const handleViewSwitch = useCallback(
    (view: WorkshopView) => {
      if (view === state.view) return
      if (!guardDirty()) return
      dispatch({ type: 'SET_VIEW', view })
    },
    [state.view, guardDirty, dispatch],
  )

  const handleClose = useCallback(() => {
    if (!onClose) return
    if (!guardDirty()) return
    onClose()
  }, [onClose, guardDirty])

  return (
    <div className="ow-topbar">
      {onClose && (
        <button
          type="button"
          className="ow-topbar-back"
          onClick={handleClose}
          title="返回写作"
          aria-label="返回写作"
        >
          ← 返回写作
        </button>
      )}
      <span className="ow-topbar-title">{bookTitle}</span>
      {genre && <span className="ow-topbar-genre">{genre}</span>}
      <span className="ow-topbar-spacer" />
      {/* AI restructure: hide-on-undef (guardrail #7). When running,
          disable + show spinner label (N2). Confirm popover (#7.1)
          gates the actual call behind a second click. */}
      {onRestructureAI && (
        <div className="ow-ai-wrap">
          <button
            type="button"
            className={`ow-topbar-btn-ai${restructureRunning ? ' ow-topbar-btn-ai-running' : ''}`}
            onClick={() => setConfirmRestructure((v) => !v)}
            disabled={aiRunning}
            aria-expanded={confirmRestructure}
          >
            {restructureRunning ? (
              <>
                <span className="ow-ai-spinner-dot" aria-hidden="true" />
                结构重组中…
              </>
            ) : aiRunning ? (
              'AI 思考中...'
            ) : (
              'AI 建议重组'
            )}
          </button>
          {/* Fix 3: restructure runs stay abortable now that the bottom
              global AiSpinner is gone — a small 中止 sits next to the
              running label and calls outlinerRun.cancelRun. */}
          {restructureRunning && onAbortRestructure && (
            <button
              type="button"
              className="ow-topbar-abort"
              onClick={onAbortRestructure}
              title="中止重组"
            >
              中止
            </button>
          )}
          {confirmRestructure && !aiRunning && (
            <div className="ow-ai-confirm" role="dialog" aria-label="确认 AI 重排">
              <div className="ow-ai-confirm-title">让 AI 重排整卷大纲？</div>
              <div className="ow-ai-confirm-body">将基于当前大纲提出重排建议，逐条可接受/拒绝，不会直接改动你的大纲。</div>
              <div className="ow-ai-confirm-foot">
                <button type="button" className="ow-ai-confirm-cancel" onClick={() => setConfirmRestructure(false)}>取消</button>
                <button type="button" className="ow-ai-confirm-go" onClick={() => { setConfirmRestructure(false); onRestructureAI() }}>继续</button>
              </div>
            </div>
          )}
        </div>
      )}
      <div className="ow-segment" role="tablist" aria-label="Workshop 视图切换">
        {(['timeline', 'kanban'] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={state.view === v}
            className={`ow-seg-btn${state.view === v ? ' active' : ''}`}
            onClick={() => handleViewSwitch(v)}
          >
            {v === 'timeline' ? 'Timeline' : 'Kanban'}
          </button>
        ))}
      </div>
    </div>
  )
}
