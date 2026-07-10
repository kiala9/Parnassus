import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import type { EditableField } from './draft-edit-reducer'

export interface CommentRailProps {
  section: EditableField
  /** Already filtered: section match + (issueStates[id] ?? 'open') === 'open'. */
  issues: readonly MarkerIssue[]
}

// G1 shell only (mockup .cvo-comment-rail). Renders heading + open count +
// keyed placeholder rows; card content (severity/description/actions) is G2 —
// no issue fields beyond `id` may leak into the DOM here, and no handlers.
export function CommentRail(props: CommentRailProps): JSX.Element {
  return (
    <aside
      className="aw-comment-rail"
      data-section={props.section}
      aria-label={`${props.section} 评论`}
    >
      <div className="aw-comment-rail-head">
        <b>评论</b>
        <span className="aw-comment-rail-count" aria-label={`${props.issues.length} 条评论`}>
          {props.issues.length}
        </span>
      </div>
      {props.issues.length === 0 ? (
        <div className="aw-comment-rail-empty">本节无评论</div>
      ) : (
        <ul className="aw-comment-rail-list">
          {props.issues.map((issue) => (
            <li
              key={issue.id}
              className="aw-comment-rail-item"
              data-issue-id={issue.id}
            />
          ))}
        </ul>
      )}
    </aside>
  )
}
