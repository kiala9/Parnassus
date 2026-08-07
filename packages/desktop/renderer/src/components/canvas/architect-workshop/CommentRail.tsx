import {
  forwardRef,
  type FocusEvent,
  type ReactNode,
} from 'react'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import { IconPin } from '../../icons'
import type { WorkshopSectionId } from '../../../../../shared/bookbible-draft-content'

export type CommentRailHistoryView = 'open' | 'closed'

export interface CommentRailProps {
  section: WorkshopSectionId
  /**
   * Issues for the active history view (parent-filtered).
   * Legacy callers omit history props and pass open-only issues.
   */
  issues: readonly MarkerIssue[]
  open: boolean
  pinned: boolean
  onTogglePin: () => void
  onEscape: () => void
  onPointerEnter: () => void
  onPointerLeave: () => void
  onFocusCapture: () => void
  onBlurCapture: (event: FocusEvent<HTMLElement>) => void
  renderIssueCard: (issue: MarkerIssue) => ReactNode
  /**
   * Optional rail-diagnostics slot (e.g. V2 anomalous-section fail-loud card).
   * Rendered between the history tabs and the issue list; never counted as
   * an issue, and supplied only while the rail is open/pinned.
   */
  diagnostics?: ReactNode
  /**
   * 任务卡槽（如 secret 待确认），渲染在 diagnostics 之后、评论卡之前；
   * 存在时抑制 empty label。不计入评论数（类型可区分）。
   */
  tasks?: ReactNode
  /** Controlled history tab. When set with counts + callback, compact tabs render. */
  historyView?: CommentRailHistoryView
  openCount?: number
  closedCount?: number
  onHistoryViewChange?: (view: CommentRailHistoryView) => void
}

function hasHistoryControls(props: CommentRailProps): boolean {
  return (
    props.historyView !== undefined
    && props.openCount !== undefined
    && props.closedCount !== undefined
    && props.onHistoryViewChange !== undefined
  )
}

export const CommentRail = forwardRef<HTMLElement, CommentRailProps>(
  function CommentRail(props, ref) {
    const history = hasHistoryControls(props)
    const emptyLabel = history
      ? (props.historyView === 'closed' ? '暂无已关闭评论' : '暂无待处理评论')
      : '本节无评论'

    return (
      <aside
        id={`aw-comment-rail-${props.section}`}
        ref={ref}
        className="aw-comment-rail"
        data-section={props.section}
        data-open={props.open ? 'true' : 'false'}
        data-pinned={props.pinned ? 'true' : 'false'}
        data-history-view={history ? props.historyView : undefined}
        aria-label={`${props.section} 评论`}
        onPointerEnter={props.onPointerEnter}
        onPointerLeave={props.onPointerLeave}
        onFocusCapture={props.onFocusCapture}
        onBlurCapture={props.onBlurCapture}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          props.onEscape()
        }}
      >
        <div className="aw-comment-rail-head">
          <b>评论</b>
          {!history && (
            <span className="aw-comment-rail-count" aria-label={`${props.issues.length} 条评论`}>
              {props.issues.length}
            </span>
          )}
          <button
            type="button"
            className="aw-comment-rail-pin"
            data-rail-pin
            aria-pressed={props.pinned}
            aria-label={props.pinned ? '取消固定评论' : '固定评论'}
            title={props.pinned ? '取消固定' : '固定'}
            onClick={props.onTogglePin}
          >
            <IconPin size={11} />
          </button>
        </div>
        {history && (
          <div
            className="aw-comment-rail-tabs"
            role="tablist"
            aria-label="评论筛选"
          >
            <button
              type="button"
              role="tab"
              className="aw-comment-rail-tab"
              aria-selected={props.historyView === 'open'}
              data-active={props.historyView === 'open' ? 'true' : 'false'}
              onClick={() => props.onHistoryViewChange?.('open')}
            >
              待处理 ({props.openCount})
            </button>
            <button
              type="button"
              role="tab"
              className="aw-comment-rail-tab"
              aria-selected={props.historyView === 'closed'}
              data-active={props.historyView === 'closed' ? 'true' : 'false'}
              onClick={() => props.onHistoryViewChange?.('closed')}
            >
              已关闭 ({props.closedCount})
            </button>
          </div>
        )}
        {props.diagnostics ?? null}
        {props.tasks ?? null}
        {props.issues.length === 0 && props.tasks == null ? (
          <div className="aw-comment-rail-empty">{emptyLabel}</div>
        ) : props.issues.length === 0 ? null : (
          <ul className="aw-comment-rail-list">
            {props.issues.map((issue) => (
              <li key={issue.id} className="aw-comment-rail-item">
                {props.renderIssueCard(issue)}
              </li>
            ))}
          </ul>
        )}
      </aside>
    )
  },
)
