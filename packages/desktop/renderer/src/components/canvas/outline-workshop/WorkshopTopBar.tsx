import { useWorkshop } from './workshop-context.js'

interface WorkshopTopBarProps {
  readonly bookTitle: string
  readonly genre?: string
  readonly onBeginNextChapter?: () => void
}

export function WorkshopTopBar({ bookTitle, genre, onBeginNextChapter }: WorkshopTopBarProps) {
  const { state, dispatch } = useWorkshop()

  return (
    <div className="ow-topbar">
      <span className="ow-topbar-title">{bookTitle}</span>
      {genre && <span className="ow-topbar-genre">{genre}</span>}
      <span className="ow-topbar-spacer" />
      <button className="ow-topbar-btn-primary" onClick={onBeginNextChapter}>
        开始下一章
      </button>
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
    </div>
  )
}
