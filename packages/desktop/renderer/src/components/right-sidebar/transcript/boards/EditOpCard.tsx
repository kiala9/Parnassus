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

/**
 * RX-flat edit-op row. Replaces the old EditOpCardView, which stacked three
 * levels of card (`.tx-unkept` → `.tx-op-card` → `.tx-op-diff.is-old/.is-new`)
 * inside a 320px rail.
 *
 * Follows the `.rx-finish` precedent (RX-E9): one hairline meta line, the
 * intent, then the diff as real RX lines — 删除行 struck through in red
 * (`.rx-del-line`), 插入行 in gold (`.rx-ins-new`), the same vocabulary the
 * prose board's main redaction-reveal path already speaks. No nested boxes.
 *
 * Only reached by the two "can't anchor into prose" fallbacks: UnkeptEditsCard
 * (failed/aborted attempts whose ops never landed in any draft) and
 * ProseBoard's 未定位改动 section.
 */
export function EditOpRow({ card }: { card: EditOpCard }) {
  const isFinish = card.tool === 'finish_revision'
  const start = card.range?.lineStart
  const end = card.range?.lineEnd
  const lineLabel =
    !isFinish && start !== undefined
      ? `L${start}${end !== undefined && end !== start ? `–${end}` : ''}`
      : null

  return (
    <div className={`tx-op-row is-${card.state}`}>
      <div className="tx-op-meta">
        <span className="tx-op-tool">{TOOL_LABEL[card.tool]}</span>
        {lineLabel !== null && <span className="tx-op-range">{lineLabel}</span>}
        <span className="tx-op-state">{STATE_LABEL[card.state]}</span>
        {card.issueIds.map((id) => (
          <span key={id} className="tx-op-issue">{issueChip(id)}</span>
        ))}
      </div>

      <div className="tx-op-intent">
        {isFinish ? `声明修复 ${card.issueIds.length} 处` : card.summary}
      </div>

      {!isFinish && (card.oldSnippet !== undefined || card.newSnippet !== undefined) && (
        <div className="tx-op-rx">
          {card.oldSnippet !== undefined && (
            <div className="tx-op-rx-line rx-del-line">{card.oldSnippet}</div>
          )}
          {card.newSnippet !== undefined && (
            <div className="tx-op-rx-line rx-ins-new">{card.newSnippet}</div>
          )}
        </div>
      )}

      {card.error && (
        <div className="tx-op-error">{card.error.code}: {card.error.message}</div>
      )}
    </div>
  )
}
