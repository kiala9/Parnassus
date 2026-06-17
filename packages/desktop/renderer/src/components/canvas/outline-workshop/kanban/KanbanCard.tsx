import { memo } from 'react'
import {
  IconChevronDown,
  IconExternalLink,
  IconRetry,
  IconSideChat,
  IconSparkle,
} from '../../../icons.js'
import { deriveNodeVisualState } from '../derive-node-state.js'
import type { OutlineNode } from '@muses/writing-contracts'
import type { ChapterPreview } from '../../../../../../shared/ipc-contract'

/**
 * P8-1 Fix C — written chapter prose preview, fetched by KanbanView via
 * batch IPC and forwarded one node at a time. KanbanCard itself never
 * reads files or knows about disk layout: when this prop is present the
 * written branch renders prose; when absent it falls back to the
 * outline beat/summary cascade so the card stays usable during the
 * fetch round-trip (and on failure).
 *
 * Aliased from the shared IpcContract.ChapterPreview so adding a new
 * source variant (e.g. 'snapshot') only needs one edit instead of two
 * silently-diverging hand-typed unions.
 */
export type KanbanProsePreview = ChapterPreview

interface KanbanCardProps {
  readonly node: OutlineNode
  readonly prosePreview?: KanbanProsePreview
  readonly onStartPlanning?: (nodeId: string) => void
  readonly onOpenEditor?: (nodeId: string) => void
  readonly onSendToChat?: (nodeId: string) => void
  readonly onReplan?: (nodeId: string) => void
}

export const KanbanCard = memo(function KanbanCard({
  node,
  prosePreview,
  onStartPlanning,
  onOpenEditor,
  onSendToChat,
  onReplan,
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
  const PrimaryIcon = isPlanned ? IconSparkle : IconExternalLink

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
            <button
              type="button"
              className="ow-kb-agent"
              disabled
              title="Writer agent — Ship 3"
            >
              <span>Writer</span>
              <IconChevronDown size={10} />
            </button>
          </div>
          <div className="ow-kb-actions">
            {primaryHandler && (
              <button
                type="button"
                className="ow-kb-act ow-kb-act-primary"
                onClick={() => primaryHandler(node.id)}
              >
                <PrimaryIcon size={13} />
                <span>{primaryLabel}</span>
              </button>
            )}
            {onSendToChat && (
              <button
                type="button"
                className="ow-kb-act ow-kb-act-icon"
                title="发送聊天"
                onClick={() => onSendToChat(node.id)}
              >
                <IconSideChat size={13} />
              </button>
            )}
            {!isPlanned && onReplan && (
              <button
                type="button"
                className="ow-kb-act ow-kb-act-icon"
                title="重新计划"
                onClick={() => onReplan(node.id)}
              >
                <IconRetry size={13} />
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
            (() => {
              const previewText = prosePreview?.text.trim() ?? ''
              const trimmedSummary = node.synopsis.summary.trim()
              if (previewText.length > 0) {
                const paras = previewText
                  .split(/\n+/)
                  .map((p) => p.trim())
                  .filter((p) => p.length > 0)
                if (paras.length === 0) {
                  return (
                    <div className="ow-kb-empty">暂无大纲</div>
                  )
                }
                // Ellipsis on truncation is owned by buildChapterPreview
                // in main (chapter-preview.ts). The renderer must NOT
                // append a second one — that would double-write '……'.
                return (
                  <div
                    className="ow-kb-prose-preview"
                    data-prose-source={prosePreview?.source}
                  >
                    {paras.map((p, i) => (
                      <p key={i} className="ow-kb-para">
                        {p}
                      </p>
                    ))}
                  </div>
                )
              }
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
