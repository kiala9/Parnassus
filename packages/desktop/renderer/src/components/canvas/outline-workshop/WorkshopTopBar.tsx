import { useCallback } from 'react'
import { useWorkshop } from './workshop-context.js'
import type { WorkshopMode, WorkshopView } from './workshop-reducer.js'

interface WorkshopTopBarProps {
  readonly bookTitle: string
  readonly genre?: string
  readonly onBeginNextChapter?: () => void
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
   * useOutlinerRun.isRunning.
   */
  readonly aiRunning?: boolean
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
  onBeginNextChapter,
  onClose,
  onRestructureAI,
  aiRunning,
  confirmDiscard,
}: WorkshopTopBarProps) {
  const { state, dispatch } = useWorkshop()
  const confirmFn = confirmDiscard ?? defaultConfirm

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

  const handleModeSwitch = useCallback(
    (mode: WorkshopMode) => {
      if (mode === state.mode) return
      if (!guardDirty()) return
      dispatch({ type: 'SET_MODE', mode })
    },
    [state.mode, guardDirty, dispatch],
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
      {onBeginNextChapter && (
        <button
          type="button"
          className="ow-topbar-btn-primary"
          onClick={onBeginNextChapter}
        >
          开始下一章
        </button>
      )}
      {/* AI restructure: hide-on-undef (guardrail #7). When running,
          disable + show spinner label (N2). */}
      {onRestructureAI && (
        <button
          type="button"
          className="ow-topbar-btn-ai"
          onClick={onRestructureAI}
          disabled={aiRunning}
        >
          {aiRunning ? 'AI 思考中...' : 'AI 建议重组'}
        </button>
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
      {state.view === 'timeline' && (
        <div
          className="ow-segment"
          role="tablist"
          aria-label="Timeline 编辑模式"
          style={{ marginLeft: 8 }}
        >
          {(['browse', 'edit'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={state.mode === m}
              className={`ow-seg-btn${state.mode === m ? ' active' : ''}`}
              onClick={() => handleModeSwitch(m)}
            >
              {m === 'browse' ? 'Browse' : 'Edit'}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
