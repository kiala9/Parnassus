import type { EditOpCard } from './boards-view'

const TOOL_LABEL: Record<EditOpCard['tool'], string> = {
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

function issueChip(id: string): string {
  const tail = id.split(':').pop()
  return tail ?? id
}

export function EditOpCardView({
  card,
  onLocate,
}: {
  card: EditOpCard
  /** Jump to this op's anchor line in the prose text. Rendered only for
   *  anchored edit ops (finish_revision and unanchored ops have no target). */
  onLocate?: (() => void) | undefined
}) {
  const isFinish = card.tool === 'finish_revision'
  const canLocate = !isFinish && onLocate !== undefined && card.range?.lineStart !== undefined

  return (
    <div className={`tx-op-card is-${card.state}`}>
      {canLocate && (
        <button
          type="button"
          className="tx-op-locate"
          aria-label="定位到正文"
          title="定位到正文"
          onClick={onLocate}
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
          </svg>
          定位
        </button>
      )}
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
