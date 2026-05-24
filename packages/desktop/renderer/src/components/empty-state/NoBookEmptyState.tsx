import { IconBook, IconFolder, IconPlus } from '../icons'

export interface NoBookEmptyStateProps {
  onOpenExisting: () => void
  onCreateNew: () => void
}

export function NoBookEmptyState({ onOpenExisting, onCreateNew }: NoBookEmptyStateProps) {
  return (
    <div className="empty-state" role="region" aria-label="No book opened">
      <div className="empty-state-icon" aria-hidden="true">
        <IconBook size={48} />
      </div>
      <h2 className="empty-state-heading">尚未打开书籍</h2>
      <p className="empty-state-sub">
        打开一个现有 <code>.swarm/</code> 目录，或新建一本书开始写作。
      </p>
      <div className="empty-state-cta">
        <button
          className="empty-state-btn empty-state-btn-secondary"
          onClick={onOpenExisting}
        >
          <IconFolder size={14} />
          <span>打开已有书籍</span>
        </button>
        <button
          className="empty-state-btn empty-state-btn-primary"
          onClick={onCreateNew}
        >
          <IconPlus size={14} />
          <span>新建书籍</span>
        </button>
      </div>
    </div>
  )
}
