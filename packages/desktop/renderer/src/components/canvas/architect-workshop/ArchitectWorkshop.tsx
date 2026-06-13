import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  BookBibleDraftEditableContent,
  BookBibleDraftWithDiff,
} from '../../../../../shared/ipc-contract'
import {
  useBookBibleDrafts,
} from '../../../hooks/use-bookbible-drafts'
import {
  IconSparkle,
  IconX,
} from '../../icons'

import { DraftStrip } from './DraftStrip'
import { SectionPanel } from './SectionPanel'
import { AuditPanel } from './AuditPanel'
import { WorkshopFooter } from './WorkshopFooter'

export interface ArchitectWorkshopProps {
  onClose?: () => void
  bookId: string
  bookTitle: string
}

type EditableField = keyof BookBibleDraftEditableContent

const EDITABLE_FIELDS: readonly EditableField[] = [
  'storyFrame',
  'volumeMap',
  'roles',
  'bookRules',
  'pendingHooks',
]

function extractEditable(draft: BookBibleDraftWithDiff): BookBibleDraftEditableContent {
  const { storyFrame, volumeMap, roles, bookRules, pendingHooks } = draft.architectOutput
  return { storyFrame, volumeMap, roles, bookRules, pendingHooks }
}

export function ArchitectWorkshop({ bookId, bookTitle, onClose }: ArchitectWorkshopProps) {
  const { drafts, finalIndex, loading, openDraft, requestRevisionReaudit } =
    useBookBibleDrafts(bookId)
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const [activeDraft, setActiveDraft] = useState<BookBibleDraftWithDiff | null>(null)
  const [running, setRunning] = useState(false)
  const [runningLabel, setRunningLabel] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [editDraft, setEditDraft] = useState<BookBibleDraftEditableContent | null>(null)
  const [autoBootstrapAttempted, setAutoBootstrapAttempted] = useState(false)

  useEffect(() => {
    const off = window.muses?.events.onRunEnded((e) => {
      if (
        e.kind === 'bookbible-bootstrap' ||
        e.kind === 'bookbible-retry' ||
        e.kind === 'bookbible-reaudit'
      ) {
        setRunning(false)
        setRunningLabel(null)
      }
    })
    return () => {
      off?.()
    }
  }, [])

  const guardedRun = useCallback(
    async (label: string, fn: () => Promise<void>) => {
      setRunning(true)
      setRunningLabel(label)
      setError(null)
      try {
        await fn()
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        if (!msg.toLowerCase().includes('aborted') && !msg.startsWith('PipelineAbortError:')) {
          setError(msg)
        }
      } finally {
        setRunning(false)
        setRunningLabel(null)
      }
    },
    [],
  )

  useEffect(() => {
    if (loading) return
    if (drafts.length > 0) return
    if (autoBootstrapAttempted) return
    setAutoBootstrapAttempted(true)
    void guardedRun('Architect 起草中（约 30-60s）', async () => {
      const r = await window.muses?.pipeline.bootstrapArchitectCycle(bookId)
      if (r && r.draftIndex !== -1) setActiveIndex(r.draftIndex)
    })
  }, [loading, drafts.length, bookId, autoBootstrapAttempted, guardedRun])

  useEffect(() => {
    if (activeIndex !== null) {
      if (drafts.some((d) => d.index === activeIndex)) return
    }
    if (drafts.length === 0) return
    const preferred = finalIndex ?? drafts[drafts.length - 1]!.index
    setActiveIndex(preferred)
  }, [drafts, finalIndex, activeIndex])

  const activeSummary = useMemo(
    () => drafts.find((d) => d.index === activeIndex),
    [drafts, activeIndex],
  )
  const activeStatus = activeSummary?.status
  const activeScore = activeSummary?.auditTotalScore

  useEffect(() => {
    if (activeIndex === null) {
      setActiveDraft(null)
      return
    }
    let cancelled = false
    void openDraft(activeIndex).then((d) => {
      if (!cancelled) setActiveDraft(d)
    })
    return () => {
      cancelled = true
    }
  }, [activeIndex, openDraft, activeStatus, activeScore])

  useEffect(() => {
    setEditing(false)
    setEditDraft(null)
  }, [activeIndex])

  const handleRetry = () =>
    guardedRun('再次起草中（约 30-60s）', async () => {
      const r = await window.muses?.pipeline.retryArchitect(bookId)
      if (r && r.draftIndex !== -1) setActiveIndex(r.draftIndex)
    })

  const handleStartEdit = () => {
    if (!activeDraft) return
    setEditDraft(extractEditable(activeDraft))
    setEditing(true)
    setError(null)
  }

  const handleCancelEdit = () => {
    setEditing(false)
    setEditDraft(null)
    setError(null)
  }

  const handleSaveEdit = () =>
    guardedRun('保存为新稿', async () => {
      if (!editDraft || activeIndex === null) return
      const r = await window.muses?.pipeline.saveManualBookBibleEdit({
        bookId,
        fromDraftIndex: activeIndex,
        edited: editDraft,
      })
      if (r) {
        setActiveIndex(r.draftIndex)
        setEditing(false)
        setEditDraft(null)
      }
    })

  const handleRequestReaudit = () =>
    guardedRun('双 reviewer 审核中（主分 fresh + 修订针对性 ~30-60s）', async () => {
      if (activeIndex === null) return
      await requestRevisionReaudit(activeIndex)
    })

  const handleSetFinal = useCallback(() =>
    guardedRun('应用设定稿', async () => {
      if (activeIndex === null) return
      if (finalIndex !== null && finalIndex !== activeIndex) {
        if (!window.confirm('确认换稿？bookBible 会被新内容覆盖。')) return
      }
      await window.muses?.pipeline.setBookBibleFinal(bookId, activeIndex)
    }),
  [activeIndex, finalIndex, bookId, guardedRun])

  return (
    <div className="aw-workshop">
      <header className="aw-header">
        <span className="aw-icon" aria-hidden><IconSparkle size={16} /></span>
        <span className="aw-title">设定稿工作室 · 《{bookTitle}》</span>
        {drafts.length > 0 && (
          <span className="aw-retry-hint">
            已 {drafts.length} 次起草
            {drafts.length > 2 && ' · 推荐 ≤ 2 · 成稿越多越贵'}
          </span>
        )}
      </header>

      {drafts.length > 0 && (
        <DraftStrip
          drafts={drafts}
          activeIndex={activeIndex}
          onSelect={setActiveIndex}
        />
      )}

      {running && drafts.length === 0 && (
        <div className="aw-status">
          <span className="aw-spinner" aria-hidden />
          {runningLabel ?? 'Architect 起草中...'}
        </div>
      )}

      {error && (
        <div className="aw-error" role="alert">
          {error}
          <button className="aw-error-dismiss" onClick={() => setError(null)} aria-label="关闭错误提示">
            <IconX size={12} />
          </button>
        </div>
      )}

      {activeDraft && (
        <div className="aw-body">
          <div className="aw-draft-viewer">
            {EDITABLE_FIELDS.map((field) => (
              <SectionPanel
                key={field}
                field={field}
                value={activeDraft.architectOutput[field]}
                editing={editing}
                editValue={editDraft ? editDraft[field] : null}
                onEditChange={(f, v) => {
                  if (editDraft) setEditDraft({ ...editDraft, [f]: v })
                }}
                disabled={running}
              />
            ))}
          </div>

          {!editing && (
            <AuditPanel
              draft={activeDraft}
              running={running}
              runningLabel={runningLabel}
            />
          )}
        </div>
      )}

      {drafts.length > 0 && (
        <WorkshopFooter
          editing={editing}
          running={running}
          activeDraft={activeDraft}
          activeIndex={activeIndex}
          finalIndex={finalIndex}
          onRetry={handleRetry}
          onStartEdit={handleStartEdit}
          {...(onClose ? { onClose } : {})}
          onCancelEdit={handleCancelEdit}
          onSaveEdit={handleSaveEdit}
          onRequestReaudit={handleRequestReaudit}
          onSetFinal={handleSetFinal}
        />
      )}
    </div>
  )
}
