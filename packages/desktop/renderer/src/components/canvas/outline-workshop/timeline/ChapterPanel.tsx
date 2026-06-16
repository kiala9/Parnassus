import { useState } from 'react'
import type { OutlineNode } from '@muses/writing-contracts'

type PanelTab = 'outline' | 'pipeline' | 'write'

interface ChapterPanelProps {
  readonly node: OutlineNode
  readonly x: number
  readonly top: number
  readonly cardHeight: number
  readonly stageWidth: number
  readonly onClose: () => void
  readonly onOpenEditor?: () => void
}

export function ChapterPanel({
  node,
  x,
  top,
  cardHeight,
  stageWidth,
  onClose,
  onOpenEditor,
}: ChapterPanelProps) {
  const [tab, setTab] = useState<PanelTab>('outline')
  const panelWidth = 336
  const left = Math.min(Math.max(x - panelWidth / 2, 12), stageWidth - panelWidth - 12)

  return (
    <div
      className="ow-panel"
      style={{ left, top: top + cardHeight + 12, width: panelWidth }}
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-label={`第 ${node.pipelineChapter ?? '?'} 章 详情`}
    >
      <div className="ow-panel-head">
        <span className="ow-panel-num">
          第 {node.pipelineChapter ?? '?'} 章{node.title ? ` · ${node.title}` : ''}
        </span>
        <button className="ow-panel-close" onClick={onClose} aria-label="关闭">×</button>
      </div>

      <div className="ow-panel-tabs" role="tablist">
        {(['outline', 'pipeline', 'write'] as const).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={`ow-panel-tab${tab === t ? ' active' : ''}`}
            onClick={() => setTab(t)}
          >
            {t === 'outline' ? 'Outline' : t === 'pipeline' ? 'Pipeline' : 'Write'}
          </button>
        ))}
      </div>

      <div className="ow-panel-body">
        {tab === 'outline' && (
          <div className="ow-panel-body-text">
            {node.synopsis.beats.length > 0 ? (
              node.synopsis.beats.map((b) => (
                <div key={b.id} style={{ marginBottom: 8 }}>
                  <strong
                    style={{
                      color: 'var(--text-4)',
                      fontSize: 10,
                      textTransform: 'uppercase',
                      letterSpacing: '0.08em',
                    }}
                  >
                    {b.label ?? b.kind}
                  </strong>
                  <div>{b.text || '—'}</div>
                </div>
              ))
            ) : (
              <div>{node.synopsis.summary || '暂无大纲。'}</div>
            )}
          </div>
        )}
        {tab === 'pipeline' && (
          <div className="ow-panel-body-text">Pipeline 总览 — Batch 3 实现</div>
        )}
        {tab === 'write' && (
          <div className="ow-panel-body-text">打开编辑器开始写，或让缪斯按大纲起草。</div>
        )}
      </div>

      {onOpenEditor && (
        <div className="ow-panel-footer">
          <button type="button" className="ow-panel-open-btn" onClick={onOpenEditor}>
            打开编辑器
          </button>
        </div>
      )}
    </div>
  )
}
