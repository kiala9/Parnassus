import { useEffect, useMemo, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type {
  BookBibleDraftEditableContent,
  MarkerIssue,
  MarkerIssueStates,
} from '../../../../../shared/ipc-contract'
import {
  cleanSectionContent,
  parseRolesSection,
  parseBookRulesContent,
} from './workshop-parsers'
import {
  IconChevronDown,
  IconChevronRight,
  IconEdit,
  IconEye,
  IconSparkle,
  IconX,
} from '../../icons'
import { SectionAnnotationEditor } from './SectionAnnotationEditor'
import { MarkerIssueCard } from './MarkerIssueCard'
import { useOptionalMarkerRevision } from './MarkerRevisionContext'
import { isLocked as computeMarkerLocked } from './marker-revision-reducer'
import { RolesFormEditor } from './RolesFormEditor'
import { BookRulesFormEditor } from './BookRulesFormEditor'

type EditableField = keyof BookBibleDraftEditableContent

/**
 * Annotation toggle wears two semantics now:
 *   - markdown sections: '批注模式' = inline marker cards over CM6
 *   - roles / bookRules: '结构化视图' = form editor vs. compact read view
 * Branching the label avoids confusing the user when the same icon flips
 * fundamentally different surfaces.
 */
function annotationToggleTitle(
  field: EditableField,
  annotationMode: boolean,
): string {
  if (field === 'roles' || field === 'bookRules') {
    return annotationMode ? '切换为只读视图' : '切换为结构化编辑'
  }
  return annotationMode ? '关闭批注模式' : '打开批注模式'
}

const SECTION_TITLES: Record<EditableField, string> = {
  storyFrame: '世界设定 (storyFrame)',
  volumeMap: '卷纲 (volumeMap)',
  roles: '角色 (roles)',
  bookRules: '规则 (bookRules)',
  pendingHooks: '初始伏笔 (pendingHooks)',
}

export interface SectionPanelProps {
  field: EditableField
  value: string
  isEditing: boolean
  editValue: string | null
  onEditChange: (field: EditableField, value: string) => void
  onToggleEdit: (field: EditableField) => void
  collapsed: boolean
  onToggleCollapse: (field: EditableField) => void
  disabled: boolean
  sectionStatus?: 'empty' | 'partial' | 'complete' | undefined
  /** Optional marker issues scoped to this field. */
  markerIssues?: readonly MarkerIssue[]
  markerIssueStates?: MarkerIssueStates
  /** Required when marker AI-revise IPC needs to be triggered. */
  bookId?: string
}

export function SectionPanel({
  field, value, isEditing, editValue, onEditChange,
  onToggleEdit, collapsed, onToggleCollapse, disabled, sectionStatus,
  markerIssues, markerIssueStates, bookId,
}: SectionPanelProps) {
  const markerCtx = useOptionalMarkerRevision()
  const markerLocked = markerCtx ? computeMarkerLocked(markerCtx.state) : false
  // Effective disable: workshop running OR batch/AI-revise lock from
  // markerRevisionReducer. Propagates to edit toggle, textarea, annotation
  // controls, and inline issue card actions.
  const effDisabled = disabled || markerLocked
  const issues = markerIssues ?? []
  const states = markerIssueStates ?? {}
  const openIssueCount = useMemo(
    () => issues.filter((i) => (states[i.id] ?? 'open') === 'open').length,
    [issues, states],
  )
  const hasAnnotatable = issues.length > 0

  // Annotation mode: auto-on when there are open issues, off when none.
  // User override via toggle button takes precedence until issues change.
  const [annotationOverride, setAnnotationOverride] = useState<boolean | null>(null)
  // U3: reset the manual override whenever a new marker run lands so
  // freshly-generated annotations show up automatically. runId is stable
  // across re-renders of the same marker run.
  const currentMarkerRunId =
    markerCtx?.state.mode === 'loaded'
      ? markerCtx.state.markerResult.runId
      : null
  useEffect(() => {
    setAnnotationOverride(null)
  }, [currentMarkerRunId])
  const annotationMode =
    annotationOverride ?? (openIssueCount > 0)

  const showAnnotationToggle = hasAnnotatable && !isEditing

  // Scroll request scoped to this field (only fire when the requested issue
  // lives in this section).
  const scrollRequest = useMemo(() => {
    const req = markerCtx?.state.mode === 'loaded'
      ? markerCtx.state.scrollRequest
      : null
    if (!req) return null
    const targets = issues.some((i) => i.id === req.issueId)
    return targets ? req : null
  }, [markerCtx, issues])

  // Streaming region (for cm-ed-region styling) — only when current section
  // is the streamed one.
  const streamRegion = useMemo(() => {
    if (markerCtx?.state.mode !== 'loaded') return null
    const stream = markerCtx.state.streaming
    if (!stream) return null
    if (stream.section !== field) return null
    const issue = issues.find((i) => i.id === stream.issueId)
    if (!issue) return null
    if (issue.anchor.charStart === undefined) return null
    const from = issue.anchor.charStart
    const to = issue.anchor.charEnd ?? from
    return { from, to }
  }, [markerCtx, field, issues])

  return (
    <section className="aw-section">
      <div className="aw-section-header" role="group">
        <button
          className="aw-section-collapse-btn"
          onClick={() => onToggleCollapse(field)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? `展开 ${field}` : `折叠 ${field}`}
        >
          {collapsed
            ? <IconChevronRight size={12} />
            : <IconChevronDown size={12} />}
          <span className="aw-section-title">{SECTION_TITLES[field]}</span>
          {openIssueCount > 0 && (
            <span className="aw-section-issue-count" title={`${openIssueCount} 条待处理建议`}>
              {openIssueCount}
            </span>
          )}
        </button>
        {showAnnotationToggle && (
          <button
            className={`aw-section-annot-btn${annotationMode ? ' is-on' : ''}`}
            onClick={() => setAnnotationOverride(!annotationMode)}
            disabled={effDisabled}
            title={annotationToggleTitle(field, annotationMode)}
            aria-pressed={annotationMode}
          >
            {annotationMode ? <IconSparkle size={11} /> : <IconEye size={11} />}
          </button>
        )}
        <button
          className="aw-section-edit-btn"
          onClick={() => onToggleEdit(field)}
          disabled={effDisabled}
          title={isEditing ? '取消编辑此段' : '编辑此段'}
          aria-label={isEditing ? `取消编辑 ${field}` : `编辑 ${field}`}
        >
          {isEditing ? <IconX size={11} /> : <IconEdit size={11} />}
        </button>
      </div>
      {!collapsed && renderBody({
        field,
        value,
        isEditing,
        editValue,
        onEditChange,
        onToggleEdit,
        effDisabled,
        annotationMode,
        hasAnnotatable,
        issues,
        states,
        bookId,
        scrollRequest,
        streamRegion,
        sectionStatus,
      })}
    </section>
  )
}

function renderBody({
  field,
  value,
  isEditing,
  editValue,
  onEditChange,
  onToggleEdit,
  effDisabled,
  annotationMode,
  hasAnnotatable,
  issues,
  states,
  bookId,
  scrollRequest,
  streamRegion,
  sectionStatus,
}: {
  field: EditableField
  value: string
  isEditing: boolean
  editValue: string | null
  onEditChange: (field: EditableField, value: string) => void
  onToggleEdit: (field: EditableField) => void
  effDisabled: boolean
  annotationMode: boolean
  hasAnnotatable: boolean
  issues: readonly MarkerIssue[]
  states: MarkerIssueStates
  bookId: string | undefined
  scrollRequest: { issueId: string; nonce: number } | null
  streamRegion: { from: number; to: number } | null
  sectionStatus?: 'empty' | 'partial' | 'complete' | undefined
}) {
  const isRoles = field === 'roles'
  const isBookRules = field === 'bookRules'
  const isMarkdown = !isRoles && !isBookRules
  // Form editors are the canonical surface for roles/bookRules whenever
  // the user is in annotation OR edit mode (the form IS the editor for
  // those sections — no separate textarea path).
  const useFormEditor =
    (isRoles || isBookRules) && (annotationMode || isEditing)
  // Live content under edit: prefer editValue when the section is in
  // working mode, fall back to the read-mode value. Both form editors
  // serialize back into onEditChange so a typo in a name input flows
  // through the same UPDATE_FIELD path the textarea uses.
  const liveSource = isEditing && editValue !== null ? editValue : value

  const renderIssueCard = (issue: MarkerIssue): ReactNode => (
    <SectionInlineIssueCard
      issue={issue}
      status={states[issue.id] ?? 'open'}
      field={field}
      onManualEdit={() => onToggleEdit(field)}
      disabled={effDisabled}
      {...(bookId !== undefined ? { bookId } : {})}
    />
  )

  // BLOCK fix: ArchitectWorkshop.onEditChange dispatches UPDATE_FIELD only
  // in working mode. If the form-editor were mounted editable while
  // annotationMode alone was true (no isEditing), every keystroke would
  // call onContentChange → no-op dispatch → input bounces back → user
  // thinks they edited but actually lost the change. Gate editability on
  // isEditing to match the textarea path's pre-refactor invariant.
  const formDisabled = effDisabled || !isEditing
  if (useFormEditor && isRoles) {
    return (
      <div className="aw-section-annotation">
        <RolesFormEditor
          raw={liveSource}
          markerIssues={issues}
          markerIssueStates={states}
          onContentChange={(next) => onEditChange(field, next)}
          disabled={formDisabled}
          renderIssueCard={renderIssueCard}
          streamRegion={streamRegion}
          scrollRequest={scrollRequest}
        />
        {sectionStatus === 'partial' && (
          <span className="aw-section-partial-label">(未完成)</span>
        )}
      </div>
    )
  }
  if (useFormEditor && isBookRules) {
    return (
      <div className="aw-section-annotation">
        <BookRulesFormEditor
          raw={liveSource}
          markerIssues={issues}
          markerIssueStates={states}
          onContentChange={(next) => onEditChange(field, next)}
          disabled={formDisabled}
          renderIssueCard={renderIssueCard}
          streamRegion={streamRegion}
          scrollRequest={scrollRequest}
        />
        {sectionStatus === 'partial' && (
          <span className="aw-section-partial-label">(未完成)</span>
        )}
      </div>
    )
  }
  // Markdown sections with markers stay on the annotation CM6 even while
  // editing — bug from user testing: textarea path dropped the marker
  // highlights + cards the moment the user clicked the edit pencil,
  // defeating the "see the issue, fix it in place" UX. Editable CM6 keeps
  // decorations live; livePreview reveals the syntax on the cursor line
  // so typing markdown still feels normal.
  if (isMarkdown && hasAnnotatable && (annotationMode || isEditing)) {
    const liveValue = isEditing && editValue !== null ? editValue : value
    return (
      <div className="aw-section-annotation">
        <SectionAnnotationEditor
          value={liveValue}
          editable={isEditing && !effDisabled}
          {...(isEditing
            ? { onChange: (next: string) => onEditChange(field, next) }
            : {})}
          issues={issues}
          scrollRequest={scrollRequest}
          streamRegion={streamRegion}
          livePreview
          renderIssueCard={renderIssueCard}
        />
        {sectionStatus === 'partial' && (
          <span className="aw-section-partial-label">(未完成)</span>
        )}
      </div>
    )
  }
  if (isEditing && editValue !== null) {
    return (
      <textarea
        className="aw-edit-textarea"
        value={editValue}
        onChange={(e) => onEditChange(field, e.target.value)}
        disabled={effDisabled}
        spellCheck={false}
      />
    )
  }
  if (annotationMode && hasAnnotatable) {
    return (
      <div className="aw-section-annotation">
        <SectionAnnotationEditor
          value={value}
          editable={false}
          issues={issues}
          scrollRequest={scrollRequest}
          streamRegion={streamRegion}
          livePreview={isMarkdown}
          renderIssueCard={renderIssueCard}
        />
        {sectionStatus === 'partial' && (
          <span className="aw-section-partial-label">(未完成)</span>
        )}
      </div>
    )
  }
  return (
    <div
      className={`aw-section-content${
        sectionStatus === 'partial' ? ' aw-section-partial' : ''
      }`}
    >
      {field === 'roles' ? (
        <RolesView raw={value} />
      ) : field === 'bookRules' ? (
        <BookRulesView raw={value} />
      ) : (
        <PlainSectionView raw={value} />
      )}
      {sectionStatus === 'partial' && (
        <span className="aw-section-partial-label">(未完成)</span>
      )}
    </div>
  )
}

function SectionInlineIssueCard({
  issue,
  status,
  field: _field,
  onManualEdit,
  disabled,
  bookId,
}: {
  issue: MarkerIssue
  status: 'open' | 'accepted' | 'dismissed'
  field: EditableField
  onManualEdit: () => void
  disabled?: boolean
  bookId?: string
}) {
  const markerCtx = useOptionalMarkerRevision()
  const streaming = useMemo(() => {
    if (markerCtx?.state.mode !== 'loaded') return undefined
    const s = markerCtx.state.streaming
    if (!s || s.issueId !== issue.id) return undefined
    const ret: { candidate: string; status: 'streaming' | 'complete' | 'error' | 'aborted'; error?: string } = {
      candidate: s.candidate,
      status: s.status,
    }
    if (s.error !== undefined) ret.error = s.error
    return ret
  }, [markerCtx, issue.id])

  const dispatch = markerCtx?.dispatch
  const markerState = markerCtx?.state
  const draftIndex = markerState?.mode === 'loaded' ? markerState.draftIndex : null
  const baseRevision = markerState?.mode === 'loaded' ? markerState.revision : null

  const canDriveStream =
    bookId !== undefined &&
    draftIndex !== null &&
    baseRevision !== null &&
    dispatch !== undefined

  const startStream = async (prompt: string) => {
    if (!canDriveStream || !bookId || draftIndex === null || baseRevision === null) return
    try {
      const r = await window.muses?.pipeline.startBookBibleRevisionStream({
        bookId,
        draftIndex,
        baseRevision,
        section: issue.section,
        issueId: issue.id,
        prompt,
      })
      if (r) {
        dispatch?.({
          type: 'START_AI_REVISE',
          issueId: issue.id,
          section: issue.section,
          streamId: r.streamId,
        })
      } else {
        // IPC returned undefined (preload missing / silent reject). Same UX
        // shape as the throw path — surface an error card instead of a dead
        // click. Reviewers flagged this as a parallel dead-click vector.
        const localStreamId = `start-fail:${issue.id}`
        dispatch?.({
          type: 'START_AI_REVISE',
          issueId: issue.id,
          section: issue.section,
          streamId: localStreamId,
        })
        dispatch?.({
          type: 'AI_REVISE_DONE',
          streamId: localStreamId,
          status: 'error',
          error: '改写未能启动',
        })
      }
    } catch (e) {
      // U2: start IPC failed BEFORE the stream registered, so the
      // reducer has no streaming state to attach an error to. Synthesise
      // one: open a streaming slot with a deterministic local id, then
      // immediately mark it errored so the card flips into the
      // retry/cancel branch instead of looking like a dead click.
      const msg = e instanceof Error ? e.message : String(e)
      const localStreamId = `start-fail:${issue.id}`
      dispatch?.({
        type: 'START_AI_REVISE',
        issueId: issue.id,
        section: issue.section,
        streamId: localStreamId,
      })
      dispatch?.({
        type: 'AI_REVISE_DONE',
        streamId: localStreamId,
        status: 'error',
        error: msg,
      })
    }
  }

  const acceptStream = async () => {
    if (!canDriveStream || !bookId || draftIndex === null || !streaming) return
    const streamId = markerState?.mode === 'loaded' ? markerState.streaming?.streamId : null
    if (!streamId) return
    try {
      await window.muses?.pipeline.acceptBookBibleRevision({
        bookId,
        draftIndex,
        streamId,
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      console.warn('acceptBookBibleRevision failed:', msg)
    } finally {
      dispatch?.({ type: 'AI_REVISE_ACCEPT', issueId: issue.id })
    }
  }

  const rejectStream = async () => {
    if (!dispatch) return
    const streamId = markerState?.mode === 'loaded' ? markerState.streaming?.streamId : null
    if (streamId && bookId) {
      // Best-effort tell backend to stop / discard; ignore errors.
      void window.muses?.pipeline.stopBookBibleRevisionStream({ bookId, streamId })
    }
    dispatch({ type: 'AI_REVISE_REJECT', issueId: issue.id })
  }

  const retryStream = async (prompt: string) => {
    if (!dispatch) return
    dispatch({ type: 'AI_REVISE_RETRY', issueId: issue.id })
    await startStream(prompt)
  }

  const optionalProps: Partial<{
    disabled: boolean
    onDismiss: () => void
    onReopen: () => void
    onAIRevise: (prompt: string) => void
    streaming: { candidate: string; status: 'streaming' | 'complete' | 'error' | 'aborted'; error?: string }
    onAcceptStream: () => void
    onRejectStream: () => void
    onRetryStream: (prompt: string) => void
  }> = {}
  if (disabled !== undefined) optionalProps.disabled = disabled
  if (dispatch) {
    optionalProps.onDismiss = () =>
      dispatch({ type: 'UPDATE_ISSUE_STATE', issueId: issue.id, status: 'dismissed' })
    optionalProps.onReopen = () =>
      dispatch({ type: 'UPDATE_ISSUE_STATE', issueId: issue.id, status: 'open' })
  }
  if (canDriveStream) {
    optionalProps.onAIRevise = (prompt) => { void startStream(prompt) }
  }
  if (streaming) {
    optionalProps.streaming = streaming
    optionalProps.onAcceptStream = () => { void acceptStream() }
    optionalProps.onRejectStream = () => { void rejectStream() }
    optionalProps.onRetryStream = (prompt) => { void retryStream(prompt) }
  }

  return (
    <MarkerIssueCard
      issue={issue}
      status={status}
      variant="inline"
      onManualEdit={onManualEdit}
      {...optionalProps}
    />
  )
}

function PlainSectionView({ raw }: { raw: string }) {
  const cleaned = cleanSectionContent(raw)
  return cleaned.trim() ? (
    <ReactMarkdown remarkPlugins={[remarkGfm]}>{cleaned}</ReactMarkdown>
  ) : (
    <span className="aw-section-empty">(空)</span>
  )
}

function RolesView({ raw }: { raw: string }) {
  const { roles, preamble } = useMemo(() => parseRolesSection(raw), [raw])

  if (roles.length === 0) {
    return raw.trim() ? (
      <ReactMarkdown remarkPlugins={[remarkGfm]}>
        {cleanSectionContent(raw)}
      </ReactMarkdown>
    ) : (
      <span className="aw-section-empty">(空)</span>
    )
  }

  const SUPPRESSED_META = new Set(['tier', 'name'])

  return (
    <>
      {preamble && (
        <div className="aw-role-preamble">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{preamble}</ReactMarkdown>
        </div>
      )}
      <div className="aw-roles-grid">
        {roles.map((r, i) => {
          const extraMeta = Object.entries(r.meta).filter(
            ([k]) => !SUPPRESSED_META.has(k),
          )
          const tierClass = `aw-role-tier-${r.tier.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`
          return (
            <div key={`${r.name}-${i}`} className="aw-role-card">
              <div className="aw-role-header">
                <span className="aw-role-name">{r.name}</span>
                <span className={`aw-role-tier ${tierClass}`}>{r.tier}</span>
              </div>
              {extraMeta.length > 0 && (
                <div className="aw-role-meta">
                  {extraMeta.map(([k, v]) => (
                    <span key={k} className="aw-role-meta-item">
                      <span className="aw-role-meta-key">{k}</span>
                      <span className="aw-role-meta-val">{v}</span>
                    </span>
                  ))}
                </div>
              )}
              <div className="aw-role-body">
                {r.content.trim() ? (
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {r.content}
                  </ReactMarkdown>
                ) : (
                  <span className="aw-section-empty">(无内容)</span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

function BookRulesView({ raw }: { raw: string }) {
  const { entries, mdBody } = useMemo(() => parseBookRulesContent(raw), [raw])

  if (entries.length === 0) {
    const cleaned = cleanSectionContent(raw)
    return cleaned.trim() ? (
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{cleaned}</ReactMarkdown>
    ) : (
      <span className="aw-section-empty">(空)</span>
    )
  }

  return (
    <div className="aw-rules-list">
      {entries.map((entry, i) => {
        if (entry.value === '') {
          return (
            <div key={i} className="aw-rules-section-header">
              {entry.key}
            </div>
          )
        }
        if (Array.isArray(entry.value)) {
          return (
            <div key={i} className="aw-rules-row">
              <span className="aw-rules-key">{entry.key}</span>
              <span className="aw-rules-chips">
                {entry.value.map((item, j) => (
                  <span key={j} className="aw-rules-chip">{item}</span>
                ))}
              </span>
            </div>
          )
        }
        return (
          <div key={i} className="aw-rules-row">
            <span className="aw-rules-key">{entry.key}</span>
            <span className="aw-rules-val">{entry.value}</span>
          </div>
        )
      })}
      {mdBody && (
        <div className="aw-rules-md">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{mdBody}</ReactMarkdown>
        </div>
      )}
    </div>
  )
}
