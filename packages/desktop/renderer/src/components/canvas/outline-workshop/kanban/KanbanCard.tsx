import { memo } from 'react'
import { deriveNodeVisualState } from '../derive-node-state.js'
import type { OutlineNode } from '@muses/writing-contracts'

interface KanbanCardProps {
  readonly node: OutlineNode
  readonly onStartPlanning?: (nodeId: string) => void
  readonly onOpenEditor?: (nodeId: string) => void
  readonly onSendToChat?: (nodeId: string) => void
}

export const KanbanCard = memo(function KanbanCard({
  node,
  onStartPlanning,
  onOpenEditor,
  onSendToChat,
}: KanbanCardProps) {
  const visual = deriveNodeVisualState(node)
  const isPlanned = visual.contentVisual === 'planned'
  const isOutlined = visual.contentVisual === 'certifiedOutline'
  const meta = isPlanned
    ? '未规划'
    : isOutlined
    ? '已起纲'
    : `${node.wordCount.toLocaleString()} 字`

  const primaryHandler = isPlanned ? onStartPlanning : onOpenEditor
  const primaryLabel = isPlanned ? '开始计划' : '打开编辑器'

  return (
    <div className="ow-kb-card">
      <div className="ow-kb-card-scroll">
        <div className="ow-kb-head">
          <div className="ow-kb-head-top">
            <span
              className={`ow-ch-status-dot ow-ch-${visual.contentVisual}`}
              aria-hidden="true"
            />
            <span className="ow-kb-num">CH.{node.pipelineChapter ?? '?'}</span>
            {node.title && <span className="ow-kb-title">{node.title}</span>}
          </div>
          <div className="ow-kb-actions">
            {primaryHandler && (
              <button
                type="button"
                className="ow-kb-act ow-kb-act-primary"
                onClick={() => primaryHandler(node.id)}
              >
                {primaryLabel}
              </button>
            )}
            {onSendToChat && (
              <button
                type="button"
                className="ow-kb-act"
                onClick={() => onSendToChat(node.id)}
              >
                发送聊天
              </button>
            )}
            <span className="ow-kb-meta">{meta}</span>
          </div>
        </div>
        <div className="ow-kb-body">
          {isPlanned ? (
            <div className="ow-kb-empty">写下你的想法吧...</div>
          ) : isOutlined ? (
            <div>
              <div className="ow-kb-outline-label">认证大纲</div>
              {node.synopsis.beats.length > 0 ? (
                node.synopsis.beats.map((b) => (
                  <div key={b.id} className="ow-kb-outline-item">
                    <span className="ow-kb-outline-dot" aria-hidden="true" />
                    <span>{b.text || `[${b.label || b.kind}]`}</span>
                  </div>
                ))
              ) : (
                <div className="ow-kb-empty">大纲已认证，待节奏拆解</div>
              )}
            </div>
          ) : (
            // Written branch — surface the planning signal (beats >
            // summary) so the Kanban overview never collapses into a
            // bare word count. Word count stays in the meta line; the
            // body shows what the author actually planned for the
            // chapter even after the draft has landed. sumi merge-gate
            // fix #3. Summary is trimmed before the truthy check so
            // legacy/imported whitespace-only summaries collapse to the
            // "暂无大纲" fallback instead of rendering an empty paragraph.
            (() => {
              const trimmedSummary = node.synopsis.summary.trim()
              return (
                <div>
                  {node.synopsis.beats.length > 0 ? (
                    node.synopsis.beats.map((b) => (
                      <div key={b.id} className="ow-kb-outline-item">
                        <span className="ow-kb-outline-dot" aria-hidden="true" />
                        <span>{b.text || `[${b.label || b.kind}]`}</span>
                      </div>
                    ))
                  ) : trimmedSummary ? (
                    <div className="ow-kb-para">{trimmedSummary}</div>
                  ) : (
                    <div className="ow-kb-empty">暂无大纲</div>
                  )}
                </div>
              )
            })()
          )}
        </div>
      </div>
    </div>
  )
})
