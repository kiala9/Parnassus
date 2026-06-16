import { useEffect, useRef, useState } from 'react'
import type { Beat, OutlineDocument, OutlineNode } from '@muses/writing-contracts'
import { useWorkshop } from '../workshop-context.js'
import { BeatEditor } from './BeatEditor.js'
import { CertificationBar } from './CertificationBar.js'

type PanelTab = 'outline' | 'pipeline' | 'write'

interface ChapterPanelProps {
  readonly node: OutlineNode
  readonly doc: OutlineDocument
  readonly bookId: string
  readonly x: number
  readonly top: number
  readonly cardHeight: number
  readonly stageWidth: number
  readonly onClose: () => void
  readonly onOpenEditor?: () => void
  readonly onStartPipeline?: () => void
}

interface OutlineBridge {
  certify(input: { bookId: string; nodeId: string; notes?: string; expectedVersion: number }): Promise<unknown>
  markStale(input: { bookId: string; nodeId: string; expectedVersion: number }): Promise<unknown>
  updateSynopsis(input: {
    bookId: string
    nodeId: string
    synopsisPatch: unknown
    expectedVersion: number
  }): Promise<unknown>
}

function getOutlineBridge(): OutlineBridge | undefined {
  return (window as { muses?: { outline?: OutlineBridge } }).muses?.outline
}

function isVersionMismatch(err: unknown): boolean {
  if (!err) return false
  const message = err instanceof Error ? err.message : String(err)
  return message.toLowerCase().includes('version')
}

export function ChapterPanel({
  node,
  doc,
  bookId,
  x,
  top,
  cardHeight,
  stageWidth,
  onClose,
  onOpenEditor,
  onStartPipeline,
}: ChapterPanelProps) {
  const { state, dispatch } = useWorkshop()
  const [tab, setTab] = useState<PanelTab>('outline')
  const [editBuffer, setEditBuffer] = useState<readonly Beat[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState<string | null>(null)
  const closeBtnRef = useRef<HTMLButtonElement | null>(null)

  // Move keyboard focus into the dialog when it opens so screen-reader
  // and keyboard-only users land on a known anchor (the close button).
  // The default behavior of leaving focus on the chapter card behind
  // the panel leaves keyboard users with no clear hint that the panel
  // has appeared.
  useEffect(() => {
    closeBtnRef.current?.focus()
  }, [node.id])

  // When the upstream node version moves on, drop the local edit buffer
  // so we re-pick up the latest beats. The Save handler is the only
  // place that should be holding a "we asked to overwrite" intent; once
  // the IPC round-trips, the doc version bumps and we want to discard
  // the buffer so we don't show stale edits over fresh state.
  useEffect(() => {
    setEditBuffer(null)
    setConflict(null)
  }, [node.id, node.version])

  const panelWidth = 336
  const left = Math.min(Math.max(x - panelWidth / 2, 12), stageWidth - panelWidth - 12)

  const beatsForEditor: readonly Beat[] = editBuffer ?? node.synopsis.beats
  const dirty = state.dirtyNodeIds.has(node.id)
  const isCertified = node.synopsis.reviewState === 'certified'
  const bridge = getOutlineBridge()

  const handleBeatsChange = (next: Beat[]) => {
    setEditBuffer(next)
    dispatch({ type: 'MARK_DIRTY', nodeId: node.id })
  }

  const handleSave = async () => {
    if (!editBuffer || !bridge) return
    setSaving(true)
    setConflict(null)
    try {
      await bridge.updateSynopsis({
        bookId,
        nodeId: node.id,
        synopsisPatch: { beats: editBuffer },
        expectedVersion: doc.version,
      })
      setEditBuffer(null)
      dispatch({ type: 'CLEAR_DIRTY', nodeId: node.id })
    } catch (err) {
      if (isVersionMismatch(err)) {
        setConflict('大纲已被其他操作更新，请重新加载后再编辑。')
      } else {
        setConflict(err instanceof Error ? err.message : String(err))
      }
    } finally {
      setSaving(false)
    }
  }

  const handleCertify = async () => {
    if (!bridge) return
    try {
      await bridge.certify({
        bookId,
        nodeId: node.id,
        expectedVersion: doc.version,
      })
    } catch (err) {
      if (isVersionMismatch(err)) {
        setConflict('大纲已被其他操作更新，请重新加载后再认证。')
      } else {
        setConflict(err instanceof Error ? err.message : String(err))
      }
    }
  }

  const handleMarkStale = async () => {
    if (!bridge) return
    try {
      await bridge.markStale({
        bookId,
        nodeId: node.id,
        expectedVersion: doc.version,
      })
    } catch (err) {
      if (isVersionMismatch(err)) {
        setConflict('大纲已被其他操作更新，请重新加载后再重开编辑。')
      } else {
        setConflict(err instanceof Error ? err.message : String(err))
      }
    }
  }

  const handleReloadConflict = () => {
    setEditBuffer(null)
    setConflict(null)
    dispatch({ type: 'CLEAR_DIRTY', nodeId: node.id })
  }

  const activePlan = node.activePlanId ? doc.plans[node.activePlanId] : undefined
  const planReady = activePlan && activePlan.status === 'approved' && isCertified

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
        <button
          type="button"
          className="ow-panel-close"
          onClick={onClose}
          aria-label="关闭"
          ref={closeBtnRef}
        >
          ×
        </button>
      </div>

      <div className="ow-panel-tabs" role="tablist">
        {(['outline', 'pipeline', 'write'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            className={`ow-panel-tab${tab === t ? ' active' : ''}`}
            onClick={() => setTab(t)}
          >
            {t === 'outline' ? 'Outline' : t === 'pipeline' ? 'Pipeline' : 'Write'}
          </button>
        ))}
      </div>

      {tab === 'outline' && (
        <div className="ow-panel-body">
          {conflict && (
            <div className="ow-cert-conflict" role="alert">
              <span>{conflict}</span>
              <button
                type="button"
                className="ow-cert-conflict-reload"
                onClick={handleReloadConflict}
              >
                丢弃我的修改
              </button>
            </div>
          )}
          <CertificationBar
            node={node}
            hasDirtyEdits={dirty}
            {...(bridge ? { onCertify: handleCertify, onMarkStale: handleMarkStale } : {})}
          />
          <BeatEditor
            beats={beatsForEditor}
            {...(bridge && !isCertified ? { onChange: handleBeatsChange } : {})}
            readOnly={!bridge || isCertified}
          />
          {dirty && (
            <button
              type="button"
              className="ow-cert-btn primary"
              style={{ marginTop: 8 }}
              onClick={handleSave}
              disabled={saving}
            >
              {saving ? '保存中...' : '保存大纲'}
            </button>
          )}
        </div>
      )}

      {tab === 'pipeline' && (
        <div className="ow-panel-body">
          {activePlan ? (
            <>
              <div className="ow-panel-body-text" style={{ fontWeight: 500, marginBottom: 6 }}>
                计划状态：{activePlan.status}
              </div>
              <div className="ow-panel-body-text">{activePlan.goal || '—'}</div>
              {planReady && onStartPipeline && (
                <button
                  type="button"
                  className="ow-cert-btn primary"
                  style={{ marginTop: 10 }}
                  onClick={onStartPipeline}
                >
                  启动 Pipeline
                </button>
              )}
              {!isCertified && (
                <div className="ow-cert-gate" style={{ marginTop: 10 }}>
                  需先认证大纲方可启动
                </div>
              )}
            </>
          ) : (
            <div className="ow-panel-body-text">
              暂无执行计划。认证大纲后可由 Planner 生成。
            </div>
          )}
        </div>
      )}

      {tab === 'write' && (
        <div className="ow-panel-body">
          <div className="ow-panel-body-text">
            {node.contentStatus === 'planned'
              ? '打开编辑器开始写，或让缪斯按大纲起草。'
              : `${node.wordCount.toLocaleString()} 字已完成。`}
          </div>
        </div>
      )}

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
