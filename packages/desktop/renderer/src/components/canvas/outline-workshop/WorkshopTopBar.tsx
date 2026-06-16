import { useWorkshop } from './workshop-context.js'

interface WorkshopTopBarProps {
  readonly bookTitle: string
  readonly genre?: string
  readonly onBeginNextChapter?: () => void
  readonly onClose?: () => void
}

export function WorkshopTopBar({
  bookTitle,
  genre,
  onBeginNextChapter,
  onClose,
}: WorkshopTopBarProps) {
  const { state, dispatch } = useWorkshop()

  return (
    <div className="ow-topbar">
      {onClose && (
        <button
          type="button"
          className="ow-topbar-back"
          onClick={onClose}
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
        <button className="ow-topbar-btn-primary" onClick={onBeginNextChapter}>
          开始下一章
        </button>
      )}
      <div className="ow-segment" role="tablist" aria-label="Workshop 视图切换">
        {(['timeline', 'kanban'] as const).map((v) => (
          <button
            key={v}
            role="tab"
            aria-selected={state.view === v}
            className={`ow-seg-btn${state.view === v ? ' active' : ''}`}
            onClick={() => dispatch({ type: 'SET_VIEW', view: v })}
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
              role="tab"
              aria-selected={state.mode === m}
              className={`ow-seg-btn${state.mode === m ? ' active' : ''}`}
              onClick={() => dispatch({ type: 'SET_MODE', mode: m })}
            >
              {m === 'browse' ? 'Browse' : 'Edit'}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
