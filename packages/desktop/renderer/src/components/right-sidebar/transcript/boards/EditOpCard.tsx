import type { EditOpCard } from './boards-view'

export const TOOL_LABEL: Record<EditOpCard['tool'], string> = {
  replace_range: '替换',
  insert: '插入',
  delete: '删除',
  finish_revision: '完成修订',
}

const STATE_LABEL: Record<EditOpCard['state'], string> = {
  proposed: '待执行',
  running: '执行中',
  applied: '已应用',
  failed: '失败',
  skipped: '已跳过',
}

export function issueChip(id: string): string {
  const tail = id.split(':').pop()
  return tail ?? id
}

export function EditOpCardView({ card }: { card: EditOpCard }) {
  const isFinish = card.tool === 'finish_revision'

  return (
    <div className={`tx-op-card is-${card.state}`}>
      <div className="tx-op-top">
        <div className="tx-op-head">
          <span className="tx-op-tool">{TOOL_LABEL[card.tool]}</span>
          {!isFinish && card.range?.lineStart !== undefined && (
            <span className="tx-op-range">
              L{card.range.lineStart}
              {card.range.lineEnd !== undefined && card.range.lineEnd !== card.range.lineStart
                ? `–${card.range.lineEnd}`
                : ''}
            </span>
          )}
          <span className="tx-op-state">{STATE_LABEL[card.state]}</span>
          {card.issueIds.length > 0 && (
            <div className="tx-op-issue-list">
              {card.issueIds.map((id) => (
                <span key={id} className="tx-op-issue">{issueChip(id)}</span>
              ))}
            </div>
          )}
        </div>
        <div className="tx-op-summary">
          {isFinish ? `声明修复 ${card.issueIds.length} 处` : card.summary}
        </div>
      </div>
      
      {!isFinish && (card.oldSnippet !== undefined || card.newSnippet !== undefined) && (
        <div className="tx-op-diffs">
          {card.oldSnippet !== undefined && (
            <div className="tx-op-diff is-old">
              <div className="tx-op-diff-label"><span>原文</span></div>
              <div className="tx-op-diff-text"><del>{card.oldSnippet}</del></div>
            </div>
          )}
          {card.oldSnippet !== undefined && card.newSnippet !== undefined && (
            <div className="tx-op-diff-sep">↓</div>
          )}
          {card.newSnippet !== undefined && (
            <div className="tx-op-diff is-new">
              <div className="tx-op-diff-label"><span>新文</span></div>
              <div className="tx-op-diff-text">{card.newSnippet}</div>
            </div>
          )}
        </div>
      )}
      
      {card.error && (
        <div className="tx-op-error">{card.error.code}: {card.error.message}</div>
      )}
    </div>
  )
}
