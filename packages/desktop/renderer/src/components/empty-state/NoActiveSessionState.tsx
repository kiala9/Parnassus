import type { SessionRef, ScopeRef } from '../../../../shared/session'
import { BookshelfPage } from '../bookshelf/BookshelfPage'

export interface NoActiveSessionStateProps {
  scope: ScopeRef
  refs: SessionRef[]
  onOpenSession: (ref: SessionRef) => void
  onNewSession: () => void
  onCreateBook?: () => void
}

export function NoActiveSessionState({
  scope,
  refs,
  onOpenSession,
  onNewSession,
  onCreateBook,
}: NoActiveSessionStateProps) {
  if (scope.kind === 'scratch') {
    return (
      <BookshelfPage
        embedded
        {...(onCreateBook !== undefined ? { onCreateBook } : {})}
      />
    )
  }

  const recent = refs.slice(0, 8)
  return (
    <div className="no-active-session">
      <div className="no-active-session-title">当前书籍</div>
      {recent.length === 0 ? (
        <div className="no-active-session-empty">还没有对话，开始第一个吧</div>
      ) : (
        <div className="no-active-session-list">
          {recent.map((ref) => (
            <button
              type="button"
              key={ref.id}
              className="no-active-session-item"
              onClick={() => onOpenSession(ref)}
            >
              <span className="title">{ref.title}</span>
              <span className="time">{ref.updatedAt.slice(0, 10)}</span>
            </button>
          ))}
        </div>
      )}
      <button type="button" className="no-active-session-cta" onClick={onNewSession}>
        + 新建对话
      </button>
    </div>
  )
}
