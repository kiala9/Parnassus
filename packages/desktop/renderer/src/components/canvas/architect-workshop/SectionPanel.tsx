import { useEffect, useMemo, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { computeStructuredSectionAnchor } from '@muses/writing-contracts'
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
import { isLockedForSection } from './marker-revision-reducer'
import { RolesFormEditor } from './RolesFormEditor'
import { BookRulesFormEditor } from './BookRulesFormEditor'

type EditableField = keyof BookBibleDraftEditableContent

export function mergeAcceptedStreamCandidate(args: {
  readonly field: EditableField
  readonly sectionText: string
  readonly issue: MarkerIssue
  readonly candidate: string
}): string | null {
  const anchor = args.field === 'roles' || args.field === 'bookRules'
    ? computeStructuredSectionAnchor(
        args.issue.evidence,
        args.sectionText,
        args.field,
        args.issue.anchor,
      )
    : args.issue.anchor
  const { charStart, charEnd } = anchor
  if (
    typeof charStart !== 'number' ||
    typeof charEnd !== 'number' ||
    charStart < 0 ||
    charEnd < charStart ||
    charEnd > args.sectionText.length
  ) {
    return null
  }
  return (
    args.sectionText.slice(0, charStart) +
    args.candidate +
    args.sectionText.slice(charEnd)
  )
}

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

const SECTION_PRESENTATION: Record<EditableField, {
  index: string
  label: string
  surface: string
}> = {
  storyFrame: { index: '01', label: '世界设定', surface: 'storyFrame · Markdown / CM6' },
  volumeMap: { index: '02', label: '卷纲', surface: 'volumeMap · Markdown / 卷级结构' },
  roles: { index: '03', label: '角色', surface: 'roles · 秘典派生预览' },
  bookRules: { index: '04', label: '规则', surface: 'bookRules · 结构化编辑' },
  pendingHooks: { index: '05', label: '初始伏笔', surface: 'pendingHooks · 10-field GFM' },
}

export interface SectionPanelProps {
  field: EditableField
  value: string
  isActive: boolean
  isEditing: boolean
  editValue: string | null
  onEditChange: (field: EditableField, value: string) => void
  onToggleEdit: (field: EditableField) => void
  /** Deck mode leaves these unset — body always shown (G1 T5). */
  collapsed?: boolean
  onToggleCollapse?: (field: EditableField) => void
  collapsible?: boolean
  disabled: boolean
  rail: ReactNode
  sectionStatus?: 'empty' | 'partial' | 'complete' | undefined
  /** Optional marker issues scoped to this field. */
  markerIssues?: readonly MarkerIssue[]
  markerIssueStates?: MarkerIssueStates
  /** Required when marker AI-revise IPC needs to be triggered. */
  bookId?: string
  onAcceptRevision?: (field: EditableField, mergedContent: string) => void
}

export function SectionPanel({
  field, value, isActive, isEditing, editValue, onEditChange,
  onToggleEdit, collapsed = false, onToggleCollapse, collapsible = true, disabled, sectionStatus,
  rail, markerIssues, markerIssueStates, bookId, onAcceptRevision,
}: SectionPanelProps) {
  const markerCtx = useOptionalMarkerRevision()
  const markerLocked = markerCtx ? isLockedForSection(markerCtx.state, field) : false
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
  const presentation = SECTION_PRESENTATION[field]

  // Scroll request scoped to this field (only fire when the requested issue
  // lives in this section).
  const scrollRequest = useMemo(() => {
    const req = markerCtx?.state.mode === 'loaded'
      ? markerCtx.state.scrollRequest
      : null
    if (!req) return null
    const targets = issues.some((i) => i.id === req.issueId)
    return isActive && targets ? req : null
  }, [markerCtx, issues, isActive])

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
    <>
      <header className="aw-section-header" role="group">
        <span className="aw-section-index">{presentation.index} / 05</span>
        {collapsible && onToggleCollapse ? (
          <button
            className="aw-section-collapse-btn"
            onClick={() => onToggleCollapse(field)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? `展开 ${field}` : `折叠 ${field}`}
          >
            {collapsed
              ? <IconChevronRight size={12} />
              : <IconChevronDown size={12} />}
            <span className="aw-section-title-block">
              <strong>{presentation.label}</strong>
              <span>{presentation.surface}</span>
            </span>
          </button>
        ) : (
          <span className="aw-section-title-block">
            <strong>{presentation.label}</strong>
            <span>{presentation.surface}</span>
          </span>
        )}
        {openIssueCount > 0 && (
          <span className="aw-section-issue-count" title={`${openIssueCount} 条待处理建议`}>
            {openIssueCount}
          </span>
        )}
        {showAnnotationToggle && (
          <button
            className={`aw-section-action aw-section-annot-btn${annotationMode ? ' is-on' : ''}`}
            onClick={() => setAnnotationOverride(!annotationMode)}
            disabled={effDisabled}
            title={annotationToggleTitle(field, annotationMode)}
            aria-pressed={annotationMode}
          >
            {annotationMode ? <IconSparkle size={11} /> : <IconEye size={11} />}
          </button>
        )}
        <button
          className="aw-section-action aw-section-edit-btn"
          onClick={() => onToggleEdit(field)}
          disabled={effDisabled}
          title={isEditing ? '取消编辑此段' : '编辑此段'}
          aria-label={isEditing ? `取消编辑 ${field}` : `编辑 ${field}`}
        >
          {isEditing ? <IconX size={11} /> : <IconEdit size={11} />}
        </button>
      </header>
      <div className="aw-slide-grid">
        <div className="aw-section-canvas">
          {!collapsed && renderBody({
            field,
            value,
            isEditing,
            editValue,
            onEditChange,
            onToggleEdit,
            effDisabled,
            annotationMode,
            issues,
            states,
            bookId,
            onAcceptRevision,
            scrollRequest,
            streamRegion,
            sectionStatus,
          })}
        </div>
        {rail}
      </div>
    </>
  )
}

function renderBody(props: {
  field: EditableField
  value: string
  isEditing: boolean
  editValue: string | null
  onEditChange: (field: EditableField, value: string) => void
  onToggleEdit: (field: EditableField) => void
  effDisabled: boolean
  annotationMode: boolean
  issues: readonly MarkerIssue[]
  states: MarkerIssueStates
  bookId: string | undefined
  onAcceptRevision: ((field: EditableField, mergedContent: string) => void) | undefined
  scrollRequest: { issueId: string; nonce: number } | null
  streamRegion: { from: number; to: number } | null
  sectionStatus?: 'empty' | 'partial' | 'complete' | undefined
}) {
  const {
    field,
    isEditing,
    onEditChange,
    onToggleEdit,
    effDisabled,
    annotationMode,
    issues,
    states,
    bookId,
    onAcceptRevision,
    scrollRequest,
    streamRegion,
    sectionStatus,
  } = props
  // Coerce nullable inputs to strings up-front. The type signature
  // promises non-null, but a legacy draft whose architectOutput lacks
  // one of the editable fields surfaces as undefined here. Any
  // downstream code that called `.replace` / `.length` / etc on
  // undefined would blank the whole workshop via React error
  // propagation — guard once at the top so all paths are safe.
  const value = typeof props.value === 'string' ? props.value : ''
  const editValue =
    props.editValue === null || typeof props.editValue === 'string'
      ? props.editValue
      : ''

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
  // through the same UPDATE_FIELD path the CM6 surface uses.
  const liveSource = isEditing && editValue !== null ? editValue : value

  const renderIssueCard = (issue: MarkerIssue): ReactNode => (
    <SectionInlineIssueCard
      issue={issue}
      status={states[issue.id] ?? 'open'}
      field={field}
      onManualEdit={() => onToggleEdit(field)}
      disabled={effDisabled}
      sectionText={liveSource}
      {...(onAcceptRevision
        ? { onContentAccepted: (mergedContent: string) => onAcceptRevision(field, mergedContent) }
        : {})}
      {...(bookId !== undefined ? { bookId } : {})}
    />
  )

  // ArchitectWorkshop.onEditChange dispatches UPDATE_FIELD only in
  // working mode. Mounting the form-editor editable while annotationMode
  // alone is true (no isEditing) makes every keystroke hit a no-op
  // dispatch → input bounces back → silent data loss. Gate editability
  // on isEditing so the form follows the same invariant as the CM6 path.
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
  // All markdown sections in edit OR annotation mode go through the CM6
  // live-preview surface — unified path so the editor identity doesn't
  // change based on marker presence (kula audit: the textarea/CM6 swap
  // mid-session is the source of the "chaotic" feel). Read mode still
  // falls through to ReactMarkdown below for best read-only fidelity.
  if (isMarkdown && (annotationMode || isEditing)) {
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
  field,
  onManualEdit,
  disabled,
  bookId,
  sectionText,
  onContentAccepted,
}: {
  issue: MarkerIssue
  status: 'open' | 'accepted' | 'dismissed'
  field: EditableField
  onManualEdit: () => void
  disabled?: boolean
  bookId?: string
  sectionText?: string
  onContentAccepted?: (mergedContent: string) => void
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
      if (sectionText !== undefined && onContentAccepted) {
        const merged = mergeAcceptedStreamCandidate({
          field,
          sectionText,
          issue,
          candidate: streaming.candidate,
        })
        if (merged !== null) {
          onContentAccepted(merged)
        }
      }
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
