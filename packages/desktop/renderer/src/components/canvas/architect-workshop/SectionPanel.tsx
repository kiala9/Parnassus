import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type {
  BookBibleFormatReport,
  BookBibleSectionFormatReport,
  HookDocumentV1,
  VolumeMapDocumentV1,
} from '@muses/writing-formats'
import type {
  EditableField,
  MarkerIssue,
  MarkerIssueStates,
  WorkshopSectionId,
} from '../../../../../shared/ipc-contract'
import {
  cleanSectionContent,
  parseRolesSection,
  parseBookRulesContent,
} from './workshop-parsers'
import {
  IconAlertTriangle,
  IconChevronDown,
  IconChevronRight,
  IconEdit,
  IconEye,
  IconHistory,
  IconSparkle,
  IconX,
} from '../../icons'
import { SectionAnnotationEditor } from './SectionAnnotationEditor'
import {
  CommentRail,
  type CommentRailHistoryView,
} from './CommentRail'
import { SectionIssueCard } from './SectionIssueCard'
import { useOptionalMarkerRevision } from './MarkerRevisionContext'
import { isLockedForSection } from './marker-revision-reducer'
import { RolesFormEditor } from './RolesFormEditor'
import { BookRulesFormEditor } from './BookRulesFormEditor'
import { HookWorkshopEditor } from './HookWorkshopEditor'
import { VolumeWorkshopEditor } from './VolumeWorkshopEditor'
import type { StructuredLocalEditorState } from './format-report-ui'
import {
  useSectionRewrite,
  type SectionRewriteTarget,
} from './useSectionRewrite'
import { SectionRewriteToolbarHost } from './SectionRewriteToolbarHost'
import { reanchorSectionIssues } from './section-issue-anchors'
import { applySectionRevisionChanges } from './section-revision-projection'
import { resolveSemanticIssueLocation } from './semantic-marker-target'
import {
  useOptionalCommentOverlay,
  type FloatingCommentSection,
} from './CommentOverlayContext'
import { useSectionDeckToolbarHost } from './SectionDeckToolbarContext'

/**
 * Annotation toggle wears two semantics now:
 *   - storyFrame / pendingHooks / volumeMap: '批注模式'. Structured
 *     surface either way — the toggle only shows/hides floating annotations.
 *   - roles / bookRules: '结构化视图' = form editor vs. compact read view
 * Branching the label avoids confusing the user when the same icon flips
 * fundamentally different surfaces.
 */
function annotationToggleTitle(
  field: WorkshopSectionId,
  annotationMode: boolean,
): string {
  if (
    field === 'roles'
    || field === 'bookRules'
  ) {
    return annotationMode ? '切换为只读视图' : '切换为结构化编辑'
  }
  return annotationMode ? '关闭批注模式' : '打开批注模式'
}

const SECTION_PRESENTATION: Record<WorkshopSectionId, {
  index: string
  label: string
  surface: string
}> = {
  synopsis: { index: '00', label: '作品简介', surface: 'synopsis · 读者文案' },
  storyFrame: { index: '01', label: '世界设定', surface: 'storyFrame · Markdown / CM6' },
  volumeMap: { index: '02', label: '卷纲', surface: 'volumeMap · 结构化卷卡' },
  roles: { index: '03', label: '角色', surface: 'roles · 秘典派生预览' },
  bookRules: { index: '04', label: '规则', surface: 'bookRules · 结构化编辑' },
  codexEntries: { index: '03', label: 'Codex 草稿', surface: 'codexEntries · Canonical SSOT' },
  pendingHooks: { index: '05', label: '初始伏笔', surface: 'pendingHooks · 结构化卡片' },
}

export interface SectionPanelProps {
  field: WorkshopSectionId
  value: string
  isActive: boolean
  isEditing: boolean
  editValue: string | null
  onEditChange: (field: EditableField, value: string) => void
  onToggleEdit: (field: WorkshopSectionId) => void
  /** Deck mode leaves these unset — body always shown (G1 T5). */
  collapsed?: boolean
  onToggleCollapse?: (field: WorkshopSectionId) => void
  collapsible?: boolean
  disabled: boolean
  sectionStatus?: 'empty' | 'partial' | 'complete' | undefined
  /** Optional marker issues scoped to this field. */
  markerIssues?: readonly MarkerIssue[]
  markerIssueStates?: MarkerIssueStates
  /**
   * Marker-time / base-revision section text for semantic remint.
   * Defaults to `value`. ArchitectWorkshop should pass editState.original[field]
   * while working so hash still matches issue.semanticSourceHash after accept.
   */
  markerSourceText?: string
  /** Required when marker AI-revise IPC needs to be triggered. */
  bookId?: string
  /** Accept callback — WorkshopSectionId so V2 codexEntries can route outside APPLY_AI_REVISION. */
  onAcceptRevision?: (field: WorkshopSectionId, mergedContent: string, saveSeq: number) => void
  /**
   * Typed accept format-gate failure — ArchitectWorkshop latches repair UI.
   * Pass the complete BookBibleFormatReport (do not reconstruct from copy).
   */
  onAcceptFormatFailure?: (report: BookBibleFormatReport) => void
  /** Content-aligned format gate section report (hooks / volume map). */
  formatSection?:
    | BookBibleSectionFormatReport<readonly HookDocumentV1[]>
    | BookBibleSectionFormatReport<VolumeMapDocumentV1>
  /**
   * Structured editor local dirty/validity (even when serialization fails).
   * Fired by pendingHooks / volumeMap editors and V2 Codex repair surfaces.
   */
  onLocalEditorStateChange?: (state: StructuredLocalEditorState) => void
  /**
   * Structured V2 body rendered inside the canonical section canvas shell.
   * A render function receives the section-scoped semantic locate request;
   * passing an existing JSX node remains supported for non-locatable bodies.
   */
  customBody?: ReactNode | SectionPanelCustomBodyRenderer
  /** Override static V1 header numbering for the four-section V2 deck. */
  sectionIndex?: number
  sectionCount?: number
  /**
   * V2 anomalous-section diagnostics (roles/bookRules issues on a V2 draft).
   * Shown only in the rail-diagnostics slot while the rail is open/pinned —
   * never enters railIssues, counts, locate, or revise.
   */
  diagnosticIssues?: readonly MarkerIssue[]
  /** Wired to the existing re-audit action for the diagnostics card. */
  onReauditDraft?: () => void
  /** 任务卡槽（如 secret 待确认卡），透传 CommentRail tasks；不计评论数。 */
  railTasks?: ReactNode
}

export interface SectionPanelCustomBodyContext {
  /**
   * Section source selected by the shared rewrite view. This is the live
   * baseline outside a revision (and for "看原文"), or the baseline-localised
   * candidate for "看改文". Custom structured bodies must render from this
   * value instead of closing over their canonical source.
   */
  readonly displayValue: string
  /**
   * Active section rewrite owner. Structured bodies use this to localise the
   * shared redaction lifecycle onto their exact semantic field instead of
   * flattening the candidate into an instant whole-body swap.
   */
  readonly rewriteTarget: SectionRewriteTarget | null
  /** Re-anchored issue that owns rewriteTarget. */
  readonly rewriteIssue: MarkerIssue | null
  readonly scrollRequest: { readonly issueId: string; readonly nonce: number } | null
  readonly scrollIssue: MarkerIssue | null
  /**
   * The custom structured surface is responsible for drawing this card next to
   * its semantic field. It is intentionally sourced from the same issue /
   * status / Reviser adapters as the comment rail, never a duplicate local
   * comment model.
   */
  readonly markerIssue: MarkerIssue | null
  readonly annotationMode: boolean
  readonly renderMarkerIssueCard: ((issue: MarkerIssue) => ReactNode) | null
  /**
   * True while this section has an active AI revise session (running/reviewing)
   * or is batch-locked. V2 structured custom bodies (e.g. Codex) must freeze
   * mutation so the reviser baseline cannot drift under the candidate.
   */
  readonly revisionLocked: boolean
}

export type SectionPanelCustomBodyRenderer = (
  context: SectionPanelCustomBodyContext,
) => ReactNode

export function SectionPanel({
  field, value, isActive, isEditing, editValue, onEditChange,
  onToggleEdit, collapsed = false, onToggleCollapse, collapsible = true, disabled, sectionStatus,
  markerIssues, markerIssueStates, markerSourceText, bookId, onAcceptRevision, onAcceptFormatFailure, formatSection,
  onLocalEditorStateChange, customBody, sectionIndex, sectionCount,
  diagnosticIssues, onReauditDraft, railTasks,
}: SectionPanelProps) {
  const markerCtx = useOptionalMarkerRevision()
  const commentOverlay = useOptionalCommentOverlay()
  const deckToolbarHost = useSectionDeckToolbarHost()
  const hasCustomBody = customBody !== undefined
  const floatingComments =
    !hasCustomBody && (
      field === 'storyFrame'
      || field === 'bookRules'
      || field === 'pendingHooks'
      || field === 'volumeMap'
    )
  // Story Frame's V2 structured board registers CommentOverlay anchors of its
  // own, so the rail can float its card through the shared framework even
  // though the section body is a custom host (floatingComments stays false).
  const railFloatsViaOverlay =
    floatingComments || (field === 'storyFrame' && hasCustomBody)
  // Structured V2 surfaces own their local semantic card. This avoids an
  // unregistered floating overlay drifting away from Story Frame / Codex
  // fields, while the shared comment rail remains the single source of truth.
  const markerSelectedIssueId =
    markerCtx?.state.mode === 'loaded' ? markerCtx.state.selectedIssueId : null
  // V1 text body path only — codexEntries always uses customBody + semantic hosts.
  const textField: EditableField | null =
    field === 'codexEntries' || field === 'synopsis'
      ? null
      : field
  // Marker session axis uses full WorkshopSectionId (incl. codexEntries).
  const markerLocked = markerCtx
    ? isLockedForSection(markerCtx.state, field)
    : false
  // Effective disable: workshop running OR batch/AI-revise lock from
  // markerRevisionReducer. Propagates to edit/mutation controls and issue-card
  // actions; comment-rail disclosure intentionally remains available.
  const effDisabled = disabled || markerLocked
  const liveSource = isEditing && editValue !== null ? editValue : value
  // Prefer explicit base text; fall back to value (viewing / tests).
  const remintSourceText = markerSourceText ?? value
  const issues = useMemo(
    () => reanchorSectionIssues(
      markerIssues ?? [],
      liveSource,
      field,
      remintSourceText,
    ),
    [liveSource, markerIssues, remintSourceText, field],
  )
  const states = markerIssueStates ?? {}
  const previousIssueStatesRef = useRef<MarkerIssueStates>(states)
  const openIssues = useMemo(
    () => issues.filter((issue) => (states[issue.id] ?? 'open') === 'open'),
    [issues, states],
  )
  const closedIssues = useMemo(
    () => issues.filter((issue) => (states[issue.id] ?? 'open') !== 'open'),
    [issues, states],
  )
  const openIssueCount = openIssues.length
  const closedIssueCount = closedIssues.length
  const hasAnnotatable = issues.length > 0
  const [railView, setRailView] = useState<CommentRailHistoryView>('open')
  const railIssues = railView === 'open' ? openIssues : closedIssues
  const historyOnly = openIssueCount === 0 && closedIssueCount > 0

  useEffect(() => {
    const previous = previousIssueStatesRef.current
    let reopened = false
    for (const issue of issues) {
      const before = previous[issue.id] ?? 'open'
      const after = states[issue.id] ?? 'open'
      if (floatingComments && before !== after) commentOverlay?.invalidateIssue(issue.id)
      if (before !== 'open' && after === 'open') reopened = true
    }
    previousIssueStatesRef.current = states
    if (reopened) setRailView('open')
  }, [commentOverlay, floatingComments, issues, states])

  // Annotation mode: auto-on when there are open issues, off when none.
  // User override via toggle button takes precedence until issues change.
  const [annotationOverride, setAnnotationOverride] = useState<boolean | null>(null)
  const ensureInline = () => setAnnotationOverride(true)
  const annotationButtonRef = useRef<HTMLButtonElement>(null)
  const railRef = useRef<HTMLElement>(null)
  const closeTimerRef = useRef<number | null>(null)
  const suppressFocusOpenRef = useRef(false)
  const [railPreviewOpen, setRailPreviewOpen] = useState(false)
  const [railPinned, setRailPinned] = useState(false)
  const railOpen = railPinned || railPreviewOpen

  // V2 anomalous-section diagnostics — a rail-only, non-actionable surface.
  // Rendered only while the rail is open/pinned; the issues themselves never
  // enter railIssues, counts, locate, or revise.
  const anomalousSectionLabel = Array.from(
    new Set((diagnosticIssues ?? []).map((issue) => issue.section)),
  ).join(' / ')
  const railDiagnostics = railOpen && (diagnosticIssues?.length ?? 0) > 0 ? (
    <div className="aw-rail-diagnostics" role="note" aria-label="异常审计段诊断">
      <div className="aw-rail-diagnostics-head">
        <IconAlertTriangle size={11} aria-hidden />
        <span>异常审计段 · 不可操作</span>
      </div>
      <p className="aw-rail-diagnostics-text">
        {diagnosticIssues!.length} 条 issue 的 section 为 <code>{anomalousSectionLabel}</code>
        （V2 不接受）——不会被猜测或映射到 Codex 草稿；不计数、不可定位、不可修订。
      </p>
      {onReauditDraft ? (
        <button
          type="button"
          className="aw-rail-diagnostics-reaudit"
          onClick={onReauditDraft}
        >
          重新审计
        </button>
      ) : null}
    </div>
  ) : null

  const cancelRailClose = useCallback(() => {
    if (closeTimerRef.current === null) return
    window.clearTimeout(closeTimerRef.current)
    closeTimerRef.current = null
  }, [])

  const openRailPreview = useCallback(() => {
    cancelRailClose()
    if (historyOnly) setRailView('closed')
    setRailPreviewOpen(true)
  }, [cancelRailClose, historyOnly])

  const handleAnnotationFocus = useCallback(() => {
    if (suppressFocusOpenRef.current) {
      suppressFocusOpenRef.current = false
      return
    }
    openRailPreview()
  }, [openRailPreview])

  const closeRail = useCallback(() => {
    cancelRailClose()
    setRailPinned(false)
    setRailPreviewOpen(false)
  }, [cancelRailClose])

  const scheduleRailClose = useCallback(() => {
    cancelRailClose()
    if (railPinned) return
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      setRailPreviewOpen(false)
    }, 160)
  }, [cancelRailClose, railPinned])

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!isActive) {
      closeRail()
      setRailView('open')
    }
  }, [isActive, closeRail])

  useEffect(() => {
    if (!railOpen || railPinned) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (annotationButtonRef.current?.contains(target)) return
      if (railRef.current?.contains(target)) return
      closeRail()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [railOpen, railPinned, closeRail])

  // U3: reset the manual override whenever a new marker run lands so
  // freshly-generated annotations show up automatically. runId is stable
  // across re-renders of the same marker run.
  const currentMarkerRunId =
    markerCtx?.state.mode === 'loaded'
      ? markerCtx.state.markerResult.runId
      : null
  useEffect(() => {
    setAnnotationOverride(null)
    setRailView('open')
  }, [currentMarkerRunId])
  const annotationMode =
    annotationOverride ?? (openIssueCount > 0)

  const showAnnotationToggle = (hasAnnotatable || (diagnosticIssues?.length ?? 0) > 0) && !isEditing
  const presentation = field === 'storyFrame' && hasCustomBody
    ? {
        index: '01',
        label: 'Story Frame',
        surface: 'storyFrame · 四卡结构化看板',
      }
    : field === 'codexEntries' && hasCustomBody
      ? {
          index: '03',
          label: 'Codex 草稿',
          surface: 'codex_entries · 结构化事实与 writer hard rules',
        }
    : SECTION_PRESENTATION[field]

  const activeRevision =
    markerCtx?.state.mode === 'loaded'
      ? markerCtx.state.revisions[field] ?? null
      : null
  const railFocusIssueId =
    isActive &&
    activeRevision &&
    (activeRevision.status === 'running' || activeRevision.status === 'reviewing')
      ? activeRevision.issueId
      : null
  const railFocusRequest =
    railFocusIssueId && activeRevision
      ? `${activeRevision.sessionId}:${railFocusIssueId}`
      : null

  useEffect(() => {
    if (!railFocusRequest || !railFocusIssueId) return
    // The AI action originates inside Story Frame's hover panel, whose
    // pointer-down is intentionally non-dismissive. Once the revision session
    // opens the rail, make the rail the sole presentation owner.
    if (field === 'storyFrame') {
      commentOverlay?.invalidateIssue(railFocusIssueId)
    }
    cancelRailClose()
    setRailView('open')
    setRailPreviewOpen(true)
    const frame = window.requestAnimationFrame(() => {
      const rail = railRef.current
      if (!rail) return
      const card = Array.from(
        rail.querySelectorAll<HTMLElement>('.aw-marker-card-rail[data-issue-id]'),
      ).find((candidate) => candidate.dataset.issueId === railFocusIssueId)
      if (!card) return
      const railRect = rail.getBoundingClientRect()
      const cardRect = card.getBoundingClientRect()
      const topInset = 8
      const bottomInset = 8
      if (cardRect.top < railRect.top + topInset) {
        rail.scrollTop += cardRect.top - railRect.top - topInset
      } else if (cardRect.bottom > railRect.bottom - bottomInset) {
        rail.scrollTop += cardRect.bottom - railRect.bottom + bottomInset
      }
      card
        .querySelector<HTMLButtonElement>('[data-rail-entry]')
        ?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [
    cancelRailClose,
    commentOverlay,
    field,
    railFocusIssueId,
    railFocusRequest,
  ])

  // Scroll request scoped to this field (only fire when the requested issue
  // lives in this section).
  const scrollRequest = useMemo(() => {
    const req = markerCtx?.state.mode === 'loaded'
      ? markerCtx.state.scrollRequest
      : null
    if (!req) return null
    const targets = openIssues.some((i) => i.id === req.issueId)
    return isActive && targets ? req : null
  }, [markerCtx, openIssues, isActive])
  const scrollIssue = useMemo(
    () => scrollRequest
      ? openIssues.find((issue) => issue.id === scrollRequest.issueId) ?? null
      : null,
    [openIssues, scrollRequest],
  )
  const selectedOpenIssue = useMemo(() => (
    typeof markerSelectedIssueId === 'string'
      ? openIssues.find((issue) => issue.id === markerSelectedIssueId) ?? null
      : null
  ), [markerSelectedIssueId, openIssues])
  const customMarkerIssue = annotationMode
    ? scrollIssue ?? selectedOpenIssue ?? openIssues[0] ?? null
    : null
  // Inline structured cards are allowed only when the same live semantic
  // resolver that gates rail locate / AI revise can still prove the target.
  // Keeping an unavailable issue out of the field host avoids visually
  // re-attaching a stale marker to a now-unrelated Story Frame / Codex field.
  const customMarkerPresentationIssue = useMemo(() => {
    if (!customMarkerIssue) return null
    return resolveSemanticIssueLocation(
      customMarkerIssue,
      liveSource,
      remintSourceText,
    ).status === 'available'
      ? customMarkerIssue
      : null
  }, [customMarkerIssue, liveSource, remintSourceText])

  const renderCustomMarkerIssueCard = useCallback((issue: MarkerIssue): ReactNode => (
    <SectionIssueCard
      issue={issue}
      status={states[issue.id] ?? 'open'}
      variant="inline"
      field={field}
      sectionRaw={liveSource}
      markerSourceText={remintSourceText}
      disabled={effDisabled}
      onManualEdit={() => onToggleEdit(field)}
      onEnsureInline={ensureInline}
      {...(bookId !== undefined ? { bookId } : {})}
    />
  ), [
    bookId,
    effDisabled,
    ensureInline,
    field,
    liveSource,
    onToggleEdit,
    remintSourceText,
    states,
  ])

  // Single rewrite adapter for this section (component scope — not inside
  // renderBody, which is a plain function and must not call hooks).
  // codexEntries uses WorkshopSectionId so reviewing toolbar + accept wire up.
  const rewrite = useSectionRewrite({
    field,
    issues,
    ...(bookId !== undefined ? { bookId } : {}),
    ...(onAcceptRevision
      ? {
          onContentAccepted: (merged: string, saveSeq: number) =>
            onAcceptRevision(field, merged, saveSeq),
        }
      : {}),
    ...(onAcceptFormatFailure
      ? { onAcceptFormatFailure }
      : {}),
  })

  const rewriteIssue = useMemo(() => {
    if (!rewrite.slot) return null
    return issues.find((issue) => issue.id === rewrite.slot!.issueId) ?? null
  }, [issues, rewrite.slot])

  const runRewriteLifecycle = useCallback((action: () => Promise<void>): void => {
    void action().catch((error: unknown) => {
      console.warn('section rewrite toolbar action failed:', error)
    })
  }, [])

  const rewriteTarget = useMemo<SectionRewriteTarget | null>(() => {
    if (!rewrite.slot || !rewriteIssue) return null
    return {
      slot: rewrite.slot,
      onToggleView: rewrite.toggleView,
      onAccept: () => {
        runRewriteLifecycle(() => rewrite.accept())
      },
      onRestore: () => {
        runRewriteLifecycle(() => rewrite.restore())
      },
      onStop: rewrite.stop,
      onRetry: () => {
        runRewriteLifecycle(() => rewrite.retry())
      },
    }
  }, [
    rewrite.slot,
    rewrite.toggleView,
    rewrite.accept,
    rewrite.restore,
    rewrite.stop,
    rewrite.retry,
    rewriteIssue,
    runRewriteLifecycle,
  ])

  // V1 storyFrame → CM6 rewrite covers; custom structured bodies receive one
  // shared projected displayValue. Hook/volumeMap keep their field-local
  // structured projection. roles/bookRules stay form-path without a rewrite surface.
  const surfaceRewriteTarget =
    field === 'storyFrame'
    || field === 'pendingHooks'
    || field === 'volumeMap'
    || field === 'codexEntries'
      ? rewriteTarget ?? undefined
      : undefined
  const customBodyDisplayValue = useMemo(() => {
    if (
      !surfaceRewriteTarget
      || surfaceRewriteTarget.slot.view === 'old'
    ) {
      return liveSource
    }
    return applySectionRevisionChanges(
      liveSource,
      surfaceRewriteTarget.slot.changes,
    ) ?? liveSource
  }, [liveSource, surfaceRewriteTarget])
  const customBodyContent = typeof customBody === 'function'
      ? customBody({
        displayValue: customBodyDisplayValue,
        rewriteTarget: surfaceRewriteTarget ?? null,
        rewriteIssue: surfaceRewriteTarget ? rewriteIssue : null,
        scrollRequest,
        scrollIssue,
        markerIssue: customMarkerPresentationIssue,
        annotationMode,
        renderMarkerIssueCard: customMarkerPresentationIssue
          ? renderCustomMarkerIssueCard
          : null,
        revisionLocked: markerLocked,
      })
    : customBody
  const renderedBody = hasCustomBody ? (
    <div className={[
      'aw-section-annotation',
      'aw-section-custom-body',
      surfaceRewriteTarget ? 'aw-section-custom-body-with-revise' : '',
    ].filter(Boolean).join(' ')}>
      {surfaceRewriteTarget
        ? <SectionRewriteToolbarHost
            field={field}
            issue={rewriteIssue ?? null}
            target={surfaceRewriteTarget}
            liveSource={liveSource}
            markerSourceText={remintSourceText}
            className="aw-structured-revise-toolbar"
          />
        : null}
      {customBodyContent}
      {sectionStatus === 'partial' && (
        <span className="aw-section-partial-label">(未完成)</span>
      )}
    </div>
  ) : textField ? renderBody({
    field: textField,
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
    scrollRequest,
    sectionStatus,
    ensureInline,
    floatingComments,
    rewriteTarget: surfaceRewriteTarget,
    liveSource,
    markerSourceText: remintSourceText,
    selectedIssueId:
      typeof markerSelectedIssueId === 'string'
      && openIssues.some((issue) => issue.id === markerSelectedIssueId)
        ? markerSelectedIssueId
        : null,
    ...(formatSection ? { formatSection } : {}),
    ...(onLocalEditorStateChange ? { onLocalEditorStateChange } : {}),
  }) : null

  const controls = (
    <div
      className="aw-section-toolbar"
      role="toolbar"
      aria-label={`${String(sectionIndex ?? Number(presentation.index)).padStart(2, '0')} / ${String(sectionCount ?? 5).padStart(2, '0')} ${presentation.label} 控件`}
    >
      {collapsible && onToggleCollapse ? (
        <button
          type="button"
          className="aw-section-action aw-section-collapse-btn"
          onClick={() => onToggleCollapse(field)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? `展开 ${field}` : `折叠 ${field}`}
        >
          {collapsed
            ? <IconChevronRight size={12} />
            : <IconChevronDown size={12} />}
        </button>
      ) : null}
        {openIssueCount > 0 && (
          <span className="aw-section-issue-count" title={`${openIssueCount} 条待处理建议`}>
            {openIssueCount}
          </span>
        )}
        {showAnnotationToggle && (
            <button
              type="button"
              ref={annotationButtonRef}
            className={`aw-section-action aw-section-annot-btn${
              hasCustomBody ? ' aw-section-annot-btn-labeled' : ''
            }${
              historyOnly ? (railPinned ? ' is-on' : '') : (annotationMode ? ' is-on' : '')
            }`}
            onClick={() => {
              // Keep disclosure available while a revision owns the section,
              // but do not let the click hide the rewrite host/tooling.
              if (markerLocked && !historyOnly) return
              if (!historyOnly) {
                setAnnotationOverride(!annotationMode)
                return
              }
              cancelRailClose()
              if (railPinned) {
                closeRail()
                return
              }
              setRailView('closed')
              setRailPreviewOpen(true)
              setRailPinned(true)
            }}
            disabled={disabled}
            title={
              historyOnly
                ? (railPinned ? '关闭评论历史' : '查看已关闭评论')
                : annotationToggleTitle(field, annotationMode)
            }
            aria-label={
              historyOnly
                ? (railPinned ? '关闭评论历史' : '查看已关闭评论')
                : annotationToggleTitle(field, annotationMode)
            }
            aria-pressed={historyOnly ? railPinned : annotationMode}
            aria-controls={`aw-comment-rail-${field}`}
            onPointerEnter={openRailPreview}
            onPointerLeave={scheduleRailClose}
            onFocus={handleAnnotationFocus}
            onBlur={(event) => {
              const next = event.relatedTarget
              if (next instanceof Node && railRef.current?.contains(next)) return
              scheduleRailClose()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && railOpen) {
                event.preventDefault()
                closeRail()
                return
              }
              if (event.key !== 'ArrowDown') return
              event.preventDefault()
              openRailPreview()
              window.requestAnimationFrame(() => {
                const entry = railRef.current?.querySelector<HTMLElement>('[data-rail-entry]')
                const pin = railRef.current?.querySelector<HTMLElement>('[data-rail-pin]')
                const target = entry ?? pin
                target?.focus()
              })
            }}
          >
            {historyOnly
              ? <IconHistory size={11} />
              : (annotationMode ? <IconSparkle size={11} /> : <IconEye size={11} />)}
            {hasCustomBody ? (
              <span>{historyOnly ? '历史' : `标记 ${openIssueCount}`}</span>
            ) : null}
          </button>
        )}
        {hasCustomBody && (field === 'storyFrame' || field === 'codexEntries') ? (
          <button
            type="button"
            className="aw-section-action aw-section-edit-btn"
            onClick={() => onToggleEdit(field)}
            disabled={effDisabled}
            title={isEditing ? '返回查看态' : '编辑此段'}
            aria-label={isEditing ? '查看' : '编辑'}
            aria-pressed={isEditing}
          >
            {isEditing ? <IconX size={11} /> : <IconEdit size={11} />}
          </button>
        ) : (
          <button
            type="button"
            className="aw-section-action aw-section-edit-btn"
            onClick={() => onToggleEdit(field)}
            disabled={effDisabled}
            title={isEditing ? '结束编辑此段' : '编辑此段'}
            aria-label={isEditing ? `结束编辑 ${field}` : `编辑 ${field}`}
          >
            {isEditing ? <IconX size={11} /> : <IconEdit size={11} />}
          </button>
        )}
    </div>
  )

  return (
    <>
      {deckToolbarHost === undefined ? (
        <div className="aw-section-toolbar-fallback">{controls}</div>
      ) : deckToolbarHost !== null && isActive ? (
        createPortal(controls, deckToolbarHost)
      ) : null}
      <div className="aw-slide-grid">
        <div className="aw-section-canvas">
          {!collapsed && renderedBody}
          {sectionStatus === 'partial' && (
            <div className="aw-section-generating-overlay" aria-hidden>
              <span className="aw-spinner" />
            </div>
          )}
        </div>
        <CommentRail
          ref={railRef}
          section={field}
          issues={railIssues}
          open={railOpen}
          pinned={railPinned}
          diagnostics={railDiagnostics}
          tasks={railTasks}
          historyView={railView}
          openCount={openIssueCount}
          closedCount={closedIssueCount}
          onHistoryViewChange={(next) => {
            cancelRailClose()
            setRailView(next)
            setRailPreviewOpen(true)
          }}
          onTogglePin={() => {
            cancelRailClose()
            setRailPinned((prev) => {
              const next = !prev
              if (next) setRailPreviewOpen(true)
              return next
            })
          }}
          onEscape={() => {
            closeRail()
            suppressFocusOpenRef.current = true
            annotationButtonRef.current?.focus()
          }}
          onPointerEnter={openRailPreview}
          onPointerLeave={scheduleRailClose}
          onFocusCapture={openRailPreview}
          onBlurCapture={(event) => {
            const next = event.relatedTarget
            if (next instanceof Node) {
              if (railRef.current?.contains(next)) return
              if (annotationButtonRef.current?.contains(next)) return
            }
            scheduleRailClose()
          }}
          renderIssueCard={(issue) => (
            <SectionIssueCard
              issue={issue}
              status={states[issue.id] ?? 'open'}
              variant="rail"
              field={field}
              sectionRaw={liveSource}
              markerSourceText={remintSourceText}
              disabled={effDisabled}
              onManualEdit={() => onToggleEdit(field)}
              onEnsureInline={ensureInline}
              {...(railFloatsViaOverlay
                ? {
                    onLocatePresentation: () => {
                      if (!railPinned) setRailPreviewOpen(false)
                      commentOverlay?.openFromRail(issue.id)
                    },
                  }
                : {})}
              {...(bookId !== undefined ? { bookId } : {})}
            />
          )}
        />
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
  scrollRequest: { issueId: string; nonce: number } | null
  sectionStatus?: 'empty' | 'partial' | 'complete' | undefined
  ensureInline: () => void
  floatingComments: boolean
  rewriteTarget: SectionRewriteTarget | undefined
  formatSection?:
    | BookBibleSectionFormatReport<readonly HookDocumentV1[]>
    | BookBibleSectionFormatReport<VolumeMapDocumentV1>
  onLocalEditorStateChange?: (state: StructuredLocalEditorState) => void
  liveSource: string
  markerSourceText: string
  selectedIssueId: string | null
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
    scrollRequest,
    sectionStatus,
    ensureInline,
    floatingComments,
    rewriteTarget,
    formatSection,
    onLocalEditorStateChange,
    liveSource: liveSourceProp,
    markerSourceText,
    selectedIssueId,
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
  const isPendingHooks = field === 'pendingHooks'
  const isVolumeMap = field === 'volumeMap'
  const isMarkdown = !isRoles && !isBookRules && !isPendingHooks && !isVolumeMap
  // Form editors are the canonical surface for roles/bookRules whenever
  // the user is in annotation OR edit mode (the form IS the editor for
  // those sections — no separate textarea path).
  const useFormEditor =
    (isRoles || isBookRules) && (annotationMode || isEditing)
  // Live content under edit: prefer editValue when the section is in
  // working mode, fall back to the read-mode value. Both form editors
  // serialize back into onEditChange so a typo in a name input flows
  // through the same UPDATE_FIELD path the CM6 surface uses.
  const liveSource = liveSourceProp || (isEditing && editValue !== null ? editValue : value)
  const openIssues = issues.filter(
    (issue) => (states[issue.id] ?? 'open') === 'open',
  )
  // Closed issues remain available to history and an in-flight rewrite owner,
  // but never participate in body marks, hover anchors, or locate requests.
  const surfaceIssues = annotationMode ? openIssues : []
  const rewriteIssue = rewriteTarget
    ? issues.find((issue) => issue.id === rewriteTarget.slot.issueId)
    : undefined

  const renderIssueCard = (issue: MarkerIssue): ReactNode => (
    <SectionIssueCard
      issue={issue}
      status={states[issue.id] ?? 'open'}
      variant={floatingComments ? 'floating' : 'inline'}
      field={field}
      sectionRaw={liveSource}
      markerSourceText={markerSourceText}
      onManualEdit={() => onToggleEdit(field)}
      onEnsureInline={ensureInline}
      disabled={effDisabled}
      {...(bookId !== undefined ? { bookId } : {})}
    />
  )

  // ArchitectWorkshop.onEditChange dispatches UPDATE_FIELD only in
  // working mode. Mounting the form-editor editable while annotationMode
  // alone is true (no isEditing) makes every keystroke hit a no-op
  // dispatch → input bounces back → silent data loss. Gate editability
  // on isEditing so the form follows the same invariant as the CM6 path.
  const formDisabled = effDisabled || !isEditing
  if (isPendingHooks) {
    return (
      <div className="aw-section-annotation">
        {rewriteTarget ? (
          <SectionRewriteToolbarHost
            field={field}
            issue={rewriteIssue ?? null}
            target={rewriteTarget}
            liveSource={liveSource}
            markerSourceText={markerSourceText}
          />
        ) : null}
        <HookWorkshopEditor
          raw={liveSource}
          onContentChange={(next) => onEditChange(field, next)}
          disabled={formDisabled || Boolean(rewriteTarget)}
          scrollRequest={scrollRequest}
          markerIssues={surfaceIssues}
          renderIssueCard={renderIssueCard}
          commentPresentation={floatingComments ? 'floating' : 'inline'}
          selectedIssueId={selectedIssueId}
          {...(rewriteIssue ? { rewriteIssue } : {})}
          {...(rewriteTarget ? { rewriteTarget } : {})}
          {...(floatingComments
            ? { floatingSection: field as FloatingCommentSection }
            : {})}
          {...(onLocalEditorStateChange ? { onLocalEditorStateChange } : {})}
          {...(formatSection && formatSection.section === 'pending_hooks'
            ? {
                formatSection: formatSection as BookBibleSectionFormatReport<
                  readonly HookDocumentV1[]
                >,
              }
            : {})}
        />
        {sectionStatus === 'partial' && (
          <span className="aw-section-partial-label">(未完成)</span>
        )}
      </div>
    )
  }
  if (isVolumeMap) {
    return (
      <div className="aw-section-annotation">
        {rewriteTarget ? (
          <SectionRewriteToolbarHost
            field={field}
            issue={rewriteIssue ?? null}
            target={rewriteTarget}
            liveSource={liveSource}
            markerSourceText={markerSourceText}
          />
        ) : null}
        <VolumeWorkshopEditor
          raw={liveSource}
          onContentChange={(next) => onEditChange(field, next)}
          disabled={formDisabled || Boolean(rewriteTarget)}
          scrollRequest={scrollRequest}
          markerIssues={surfaceIssues}
          renderIssueCard={renderIssueCard}
          commentPresentation={floatingComments ? 'floating' : 'inline'}
          selectedIssueId={selectedIssueId}
          {...(rewriteIssue ? { rewriteIssue } : {})}
          {...(rewriteTarget ? { rewriteTarget } : {})}
          {...(floatingComments
            ? { floatingSection: field as FloatingCommentSection }
            : {})}
          {...(onLocalEditorStateChange ? { onLocalEditorStateChange } : {})}
          {...(formatSection && formatSection.section === 'volume_map'
            ? {
                formatSection: formatSection as BookBibleSectionFormatReport<
                  VolumeMapDocumentV1
                >,
              }
            : {})}
        />
        {sectionStatus === 'partial' && (
          <span className="aw-section-partial-label">(未完成)</span>
        )}
      </div>
    )
  }
  if (useFormEditor && isRoles) {
    return (
      <div className="aw-section-annotation">
        <RolesFormEditor
          raw={liveSource}
          markerIssues={surfaceIssues}
          markerIssueStates={states}
          onContentChange={(next) => onEditChange(field, next)}
          disabled={formDisabled}
          renderIssueCard={renderIssueCard}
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
          markerIssues={surfaceIssues}
          markerIssueStates={states}
          onContentChange={(next) => onEditChange(field, next)}
          disabled={formDisabled}
          renderIssueCard={renderIssueCard}
          commentPresentation={floatingComments ? 'floating' : 'inline'}
          {...(floatingComments
            ? { floatingSection: field as FloatingCommentSection }
            : {})}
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
          issues={surfaceIssues}
          scrollRequest={scrollRequest}
          {...(rewriteTarget ? { rewriteTarget } : {})}
          livePreview
          commentPresentation={floatingComments ? 'floating' : 'inline'}
          {...(floatingComments
            ? { floatingSection: field as FloatingCommentSection }
            : {})}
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
