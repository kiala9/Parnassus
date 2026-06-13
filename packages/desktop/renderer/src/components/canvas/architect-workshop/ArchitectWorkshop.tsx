import { useCallback, useEffect, useMemo, useState, useReducer } from 'react'
import type {
  BookBibleDraftEditableContent,
  BookBibleDraftWithDiff,
} from '../../../../../shared/ipc-contract'
import {
  useBookBibleDrafts,
} from '../../../hooks/use-bookbible-drafts'
import {
  IconRetry,
  IconSparkle,
  IconX,
} from '../../icons'

import { DraftStrip } from './DraftStrip'
import { SectionPanel } from './SectionPanel'
import { AuditPanel } from './AuditPanel'
import { WorkshopFooter } from './WorkshopFooter'
import { WorkshopProgress } from './WorkshopProgress'
import { workshopReducer, initialState, type EditableField } from './workshop-reducer'

export interface ArchitectWorkshopProps {
  onClose?: () => void
  bookId: string
  bookTitle: string
}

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
  const [activeDraft, setActiveDraft] = useState<BookBibleDraftWithDiff | null>(null)
  
  const [state, dispatch] = useReducer(workshopReducer, initialState)
  
  const [collapsed, setCollapsed] = useState<Record<EditableField, boolean>>({
    storyFrame: false, volumeMap: false, roles: false, bookRules: false, pendingHooks: false,
  })

  const [sectionProgress, setSectionProgress] = useState<
    Record<string, 'empty' | 'partial' | 'complete'> | null
  >(null)

  useEffect(() => {
    if (loading) return
    if (state.mode !== 'idle') return
    const newestIndex = drafts.length > 0 ? drafts[drafts.length - 1]!.index : null
    dispatch({ type: 'DRAFTS_LOADED', finalIndex, newestIndex })
  }, [loading, drafts, finalIndex, state.mode])

  useEffect(() => {
    if (state.mode !== 'bootstrapping') return
    let cancelled = false
    window.muses?.pipeline.streamArchitectCycle(bookId)
      .then((r) => {
        if (!cancelled && r && r.draftIndex !== -1) {
          dispatch({ type: 'BOOTSTRAP_OK', draftIndex: r.draftIndex })
        }
      })
      .catch((e) => {
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : String(e)
          if (!msg.toLowerCase().includes('aborted') && !msg.startsWith('PipelineAbortError:')) {
            dispatch({ type: 'BOOTSTRAP_FAIL', error: msg })
          } else {
            dispatch({ type: 'BOOTSTRAP_FAIL', error: '' })
          }
        }
      })
    return () => { cancelled = true }
  }, [state.mode, bookId])

  const activeIndex = 'activeIndex' in state ? state.activeIndex : null
  const activeSummary = useMemo(
    () => drafts.find((d) => d.index === activeIndex),
    [drafts, activeIndex],
  )
  const activeStatus = activeSummary?.status
  const activeScore = activeSummary?.auditTotalScore

  useEffect(() => {
    if (activeIndex === null) { setActiveDraft(null); return }
    let cancelled = false
    void openDraft(activeIndex).then((d) => { if (!cancelled) setActiveDraft(d) })
    return () => { cancelled = true }
  }, [activeIndex, activeStatus, activeScore, openDraft])

  useEffect(() => {
    const offEnded = window.muses?.events.onRunEnded((e) => {
      if (
        e.kind === 'bookbible-bootstrap' ||
        e.kind === 'bookbible-retry' ||
        e.kind === 'bookbible-reaudit'
      ) {
        dispatch({ type: 'BACKEND_RUN_ENDED' })
      }
    })
    const offCreated = window.muses?.events.onBookBibleDraftCreated((p) => {
      if (p.bookId !== bookId) return
      if (state.mode === 'running' || state.mode === 'bootstrapping') {
        dispatch({ type: 'SELECT_DRAFT', index: p.index })
      }
    })
    const offSection = window.muses?.events.onBookBibleSectionCompleted((p) => {
      if (p.bookId !== bookId) return
      setSectionProgress((prev) => ({
        ...(prev ?? {}),
        [p.field]: 'complete',
      }))
    })
    return () => { offEnded?.(); offCreated?.(); offSection?.() }
  }, [bookId, state.mode])

  const handleRetry = async () => {
    setSectionProgress(null)
    dispatch({ type: 'START_RUN', submode: 'retry', label: '再次起草中（约 30-60s）' })
    try {
      const r = await window.muses?.pipeline.streamArchitectCycle(bookId)
      if (r && r.draftIndex !== -1) {
        dispatch({ type: 'RUN_OK', newActiveIndex: r.draftIndex })
      } else {
        dispatch({ type: 'RUN_OK' })
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (msg.toLowerCase().includes('aborted') || msg.startsWith('PipelineAbortError:')) {
        dispatch({ type: 'RUN_CANCELLED' })
      } else {
        dispatch({ type: 'RUN_FAIL', error: msg })
      }
    }
  }

  const handleToggleCollapse = useCallback((field: EditableField) => {
    setCollapsed((prev) => ({ ...prev, [field]: !prev[field] }))
  }, [])

  const handleToggleEdit = useCallback((field: EditableField) => {
    setCollapsed((prev) => ({ ...prev, [field]: false }))

    if (state.mode === 'editing') {
      dispatch({ type: 'TOGGLE_FIELD', field })
    } else if (state.mode === 'viewing' && activeDraft) {
      dispatch({
        type: 'START_EDIT',
        field,
        editDraft: extractEditable(activeDraft),
      })
    }
  }, [state.mode, activeDraft])

  const handleCancelEdit = () => {
    dispatch({ type: 'CANCEL_EDIT' })
  }

  const handleSaveEdit = async () => {
    if (state.mode !== 'editing' || !activeDraft) return
    const base = extractEditable(activeDraft)
    const payload: BookBibleDraftEditableContent = { ...base }
    for (const f of state.editingFields) {
      payload[f] = state.editDraft[f]
    }
    dispatch({ type: 'START_RUN', submode: 'saveEdit', label: '保存为新稿', editDraft: payload })
    try {
      const r = await window.muses?.pipeline.saveManualBookBibleEdit({
        bookId,
        fromDraftIndex: state.activeIndex,
        edited: payload,
      })
      if (r) {
        dispatch({ type: 'RUN_OK', newActiveIndex: r.draftIndex })
      } else {
        dispatch({ type: 'RUN_OK' })
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      dispatch({ type: 'RUN_FAIL', error: msg })
    }
  }

  const handleRequestReaudit = async () => {
    if (activeIndex === null) return
    dispatch({ type: 'START_RUN', submode: 'reaudit', label: '双 reviewer 审核中（主分 fresh + 修订针对性 ~30-60s）' })
    try {
      await requestRevisionReaudit(activeIndex)
      dispatch({ type: 'RUN_OK' })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      dispatch({ type: 'RUN_FAIL', error: msg })
    }
  }

  const handleSetFinal = async () => {
    if (activeIndex === null) return
    if (finalIndex !== null && finalIndex !== activeIndex) {
      if (!window.confirm('确认换稿？bookBible 会被新内容覆盖。')) return
    }
    dispatch({ type: 'START_RUN', submode: 'setFinal', label: '应用设定稿' })
    try {
      await window.muses?.pipeline.setBookBibleFinal(bookId, activeIndex)
      dispatch({ type: 'RUN_OK' })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      dispatch({ type: 'RUN_FAIL', error: msg })
    }
  }

  const handleResume = async () => {
    if (!activeIndex) return
    if (activeDraft?.sectionProgress) {
      setSectionProgress(activeDraft.sectionProgress as Record<string, 'empty' | 'partial' | 'complete'>)
    }
    dispatch({ type: 'RESUME_ARCHITECT', draftIndex: activeIndex })
    try {
      const r = await window.muses?.pipeline.resumeArchitect(bookId, activeIndex)
      if (r) dispatch({ type: 'RESUME_OK', draftIndex: r.draftIndex })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (msg.toLowerCase().includes('aborted') || msg.startsWith('PipelineAbortError:')) {
        dispatch({ type: 'RESUME_FAIL', error: '' })
      } else {
        dispatch({ type: 'RESUME_FAIL', error: msg })
      }
    }
  }

  const handleDiscard = async () => {
    if (!activeIndex) return
    await window.muses?.pipeline.discardGeneratingDraft(bookId, activeIndex)
  }

  const isRunning = state.mode === 'running' || state.mode === 'bootstrapping' || state.mode === 'resuming'
  const isEditing = state.mode === 'editing'
  const errorMsg = (state.mode === 'viewing' ? state.error : null)
    ?? (state.mode === 'idle-error' ? state.error : null)
  const runningLabel = state.mode === 'running' ? state.label : null

  const hasDirtyFields = state.mode === 'editing' && activeDraft !== null &&
    EDITABLE_FIELDS.some((f) =>
      state.editingFields.includes(f) && state.editDraft[f] !== activeDraft.architectOutput[f]
    )

  const stalledDraft = activeDraft?.status === 'generating' && activeDraft.stalled && state.mode === 'viewing'
    ? activeDraft
    : null

  const countCompleteSections = (draft: BookBibleDraftWithDiff) => {
    if (!draft.sectionProgress) return 0
    return Object.values(draft.sectionProgress).filter((s) => s === 'complete').length
  }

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
          onSelect={(index) => dispatch({ type: 'SELECT_DRAFT', index })}
        />
      )}

      {state.mode === 'idle-error' && (
        <div className="aw-bootstrap-error">
          <div className="aw-error" role="alert">
            {state.error}
            <button className="aw-error-dismiss" onClick={() => dispatch({ type: 'CLEAR_ERROR' })} aria-label="关闭错误提示">
              <IconX size={12} />
            </button>
          </div>
          <div className="aw-bootstrap-retry">
            <p>设定稿生成失败，可以重试</p>
            <button className="aw-btn aw-btn-primary" onClick={() => dispatch({ type: 'RETRY_BOOTSTRAP' })}>
              <IconRetry size={13} /> 重新生成
            </button>
          </div>
        </div>
      )}

      {(state.mode === 'bootstrapping' || state.mode === 'resuming' || (state.mode === 'running' && (state.submode === 'retry' || state.submode === 'reaudit'))) && (
        <WorkshopProgress
          fallbackLabel={
            state.mode === 'running' ? state.label
            : state.mode === 'resuming' ? 'Architect 续写中（约 30-60s）'
            : 'Architect 起草中（约 30-60s）'
          }
          sectionProgress={sectionProgress ?? undefined}
        />
      )}
      
      {state.mode === 'running' && state.submode !== 'retry' && state.submode !== 'reaudit' && (
        <div className="aw-status">
          <span className="aw-spinner" aria-hidden />
          {runningLabel ?? '处理中...'}
        </div>
      )}

      {errorMsg && state.mode !== 'idle-error' && (
        <div className="aw-error" role="alert">
          {errorMsg}
          <button className="aw-error-dismiss" onClick={() => dispatch({ type: 'CLEAR_ERROR' })} aria-label="关闭错误提示">
            <IconX size={12} />
          </button>
        </div>
      )}

      {stalledDraft && (
        <div className="aw-stalled-card">
          <p>草稿 {stalledDraft.index} 生成中断（{countCompleteSections(stalledDraft)}/5 section）</p>
          <div className="aw-stalled-actions">
            <button className="aw-btn aw-btn-primary" onClick={handleResume}>
              继续生成
            </button>
            <button className="aw-btn" onClick={handleDiscard}>
              放弃此稿
            </button>
          </div>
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
                sectionStatus={activeDraft.status === 'generating' ? activeDraft.sectionProgress?.[field] : undefined}
                isEditing={state.mode === 'editing' && state.editingFields.includes(field)}
                editValue={state.mode === 'editing' ? state.editDraft[field] : null}
                onEditChange={(f, v) => {
                  if (state.mode === 'editing') {
                    dispatch({ type: 'UPDATE_EDIT_FIELD', field: f, value: v })
                  }
                }}
                onToggleEdit={handleToggleEdit}
                collapsed={collapsed[field]}
                onToggleCollapse={handleToggleCollapse}
                disabled={isRunning}
              />
            ))}
          </div>

          {!isEditing && (
            <AuditPanel
              draft={activeDraft}
              running={isRunning}
              runningLabel={runningLabel}
              onReauditDraft={
                activeDraft.auditReport === null && !isRunning && activeIndex !== null
                  ? () => {
                      dispatch({ type: 'START_RUN', submode: 'reaudit', label: 'Reviewer 审核中（约 30-60s）' })
                      window.muses?.pipeline.reauditDraft(bookId, activeIndex)
                        .then(() => dispatch({ type: 'RUN_OK' }))
                        .catch((e) => {
                          const msg = e instanceof Error ? e.message : String(e)
                          if (msg.toLowerCase().includes('aborted') || msg.startsWith('PipelineAbortError:')) {
                            dispatch({ type: 'RUN_CANCELLED' })
                          } else {
                            dispatch({ type: 'RUN_FAIL', error: msg })
                          }
                        })
                    }
                  : undefined
              }
            />
          )}
        </div>
      )}

      {drafts.length > 0 && (
        <WorkshopFooter
          mode={state.mode === 'editing' ? 'editing' : (isRunning ? 'running' : 'viewing')}
          running={isRunning}
          activeDraft={activeDraft}
          activeIndex={activeIndex}
          finalIndex={finalIndex}
          onRetry={handleRetry}
          {...(onClose ? { onClose } : {})}
          onCancelEdit={handleCancelEdit}
          onSaveEdit={handleSaveEdit}
          onRequestReaudit={handleRequestReaudit}
          onSetFinal={handleSetFinal}
          hasDirtyFields={hasDirtyFields}
        />
      )}
    </div>
  )
}
