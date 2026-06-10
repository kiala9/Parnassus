import { ProseLines } from '../ProseLines.js'
import type { BoardsView } from './boards-view'

function statusClass(status: string): string {
  if (status === 'working') return 'is-working'
  if (status === 'committed') return 'is-committed'
  if (status === 'failed') return 'is-failed'
  if (status === 'aborted') return 'is-aborted'
  return ''
}

function proseLines(prose: BoardsView['prose']): string[] | null {
  const streamingId = prose.streamingAttemptId
  if (streamingId && prose.attemptText[streamingId]) {
    return prose.attemptText[streamingId]!
  }
  const headId = prose.headAttemptId
  if (headId && prose.attemptText[headId]) {
    return prose.attemptText[headId]!
  }
  return null
}

export function ProseBoard({ prose }: { prose: BoardsView['prose'] }) {
  const lines = proseLines(prose)

  return (
    <div className="tx-prose-board">
      <div className="tx-rail-row" aria-label="稿次轨道">
        {prose.attempts.map((node) => (
          <span
            key={node.attemptId}
            className={`tx-rail-node ${statusClass(node.status)}`}
            title={node.reason ?? node.revision ?? ''}
          >
            {node.label}
          </span>
        ))}
      </div>
      {lines ? (
        <ProseLines lines={lines} />
      ) : (
        <div className="tx-board-placeholder">快照视图 Ship C 接入</div>
      )}
    </div>
  )
}
