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
        {card.issueIds.map((id) => (
          <span key={id} className="tx-op-issue">{issueChip(id)}</span>
        ))}
      </div>
      {isFinish ? (
        <div className="tx-op-summary">声明修复 {card.issueIds.length} 处</div>
      ) : (
        <>
          <div className="tx-op-summary">{card.summary}</div>
          {card.oldSnippet !== undefined && <div className="tx-op-old">{card.oldSnippet}</div>}
          {card.newSnippet !== undefined && <div className="tx-op-new">{card.newSnippet}</div>}
        </>
      )}
      {card.error && (
        <div className="tx-op-error">{card.error.code}: {card.error.message}</div>
      )}
    </div>
  )
}
