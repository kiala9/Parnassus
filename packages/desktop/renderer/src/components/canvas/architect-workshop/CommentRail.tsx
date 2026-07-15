import {
  forwardRef,
  type FocusEvent,
  type ReactNode,
} from 'react'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import { IconPin } from '../../icons'
import type { EditableField } from './draft-edit-reducer'

export interface CommentRailProps {
  section: EditableField
  /** Already filtered: section match + (issueStates[id] ?? 'open') === 'open'. */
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
}

export const CommentRail = forwardRef<HTMLElement, CommentRailProps>(
  function CommentRail(props, ref) {
    return (
      <aside
        id={`aw-comment-rail-${props.section}`}
        ref={ref}
        className="aw-comment-rail"
        data-section={props.section}
        data-open={props.open ? 'true' : 'false'}
        data-pinned={props.pinned ? 'true' : 'false'}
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
          <span className="aw-comment-rail-count" aria-label={`${props.issues.length} 条评论`}>
            {props.issues.length}
          </span>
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
        {props.issues.length === 0 ? (
          <div className="aw-comment-rail-empty">本节无评论</div>
        ) : (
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
