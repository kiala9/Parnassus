import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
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
import { SectionAnnotationEditor, WorkshopRewriteSurface } from './SectionAnnotationEditor'
import {
  locateVolumeIssue,
  parseVolumeMap,
  type ParsedVolumeMap,
  type VolumeIssueLocation,
} from './volume-map-parser'
import { VolumeMapView } from './VolumeMapView'
import { CommentRail } from './CommentRail'
import { SectionIssueCard } from './SectionIssueCard'
import { useOptionalMarkerRevision } from './MarkerRevisionContext'
import { isLockedForSection } from './marker-revision-reducer'
import { RolesFormEditor, localizeRolesRewriteTarget } from './RolesFormEditor'
import {
  BookRulesFormEditor,
  localizeBookRulesRewriteTarget,
} from './BookRulesFormEditor'
import {
  useSectionRewrite,
  type SectionRewriteTarget,
} from './useSectionRewrite'
import { reanchorSectionIssues } from './section-issue-anchors'
import {
  useOptionalCommentOverlay,
  type FloatingCommentSection,
} from './CommentOverlayContext'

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
  markerIssues, markerIssueStates, bookId, onAcceptRevision,
}: SectionPanelProps) {
  const markerCtx = useOptionalMarkerRevision()
  const commentOverlay = useOptionalCommentOverlay()
  const floatingComments = field === 'storyFrame' || field === 'bookRules'
  const markerLocked = markerCtx ? isLockedForSection(markerCtx.state, field) : false
  // Effective disable: workshop running OR batch/AI-revise lock from
  // markerRevisionReducer. Propagates to edit toggle, textarea, annotation
  // controls, and inline issue card actions.
  const effDisabled = disabled || markerLocked
  const liveSource = isEditing && editValue !== null ? editValue : value
  const issues = useMemo(
    () => reanchorSectionIssues(markerIssues ?? [], liveSource, field),
    [field, liveSource, markerIssues],
  )
  const states = markerIssueStates ?? {}
  const previousIssueStatesRef = useRef<MarkerIssueStates>(states)
  const openIssues = useMemo(
    () => issues.filter((issue) => (states[issue.id] ?? 'open') === 'open'),
    [issues, states],
  )
  const openIssueCount = openIssues.length
  const hasAnnotatable = issues.length > 0

  useEffect(() => {
    const previous = previousIssueStatesRef.current
    if (floatingComments) {
      for (const issue of issues) {
        const before = previous[issue.id] ?? 'open'
        const after = states[issue.id] ?? 'open'
        if (before !== after) commentOverlay?.invalidateIssue(issue.id)
      }
    }
    previousIssueStatesRef.current = states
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

  const cancelRailClose = useCallback(() => {
    if (closeTimerRef.current === null) return
    window.clearTimeout(closeTimerRef.current)
    closeTimerRef.current = null
  }, [])

  const openRailPreview = useCallback(() => {
    cancelRailClose()
    setRailPreviewOpen(true)
  }, [cancelRailClose])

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
    if (!isActive) closeRail()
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
  }, [currentMarkerRunId])
  const annotationMode =
    annotationOverride ?? (openIssueCount > 0)

  const showAnnotationToggle = hasAnnotatable && !isEditing
  const presentation = SECTION_PRESENTATION[field]

  // Task 7: derived volume model, computed once at component scope (renderBody
  // is a plain function and must not call hooks). Display-only — the edit
  // path keeps raw markdown and nothing serializes cards back.
  const volumeRaw = field === 'volumeMap' && typeof value === 'string' ? value : ''
  const parsedVolumeMap = useMemo<ParsedVolumeMap | null>(
    () => (field === 'volumeMap' ? parseVolumeMap(volumeRaw) : null),
    [field, volumeRaw],
  )
  const selectedIssueId =
    markerCtx?.state.mode === 'loaded' ? markerCtx.state.selectedIssueId : null
  const activeRevision =
    markerCtx?.state.mode === 'loaded' ? markerCtx.state.streaming : null
  const railFocusIssueId =
    isActive && activeRevision && activeRevision.section === field
      ? activeRevision.issueId
      : null
  const railFocusRequest =
    railFocusIssueId && activeRevision
      ? `${activeRevision.streamId}:${railFocusIssueId}`
      : null

  useEffect(() => {
    if (!railFocusRequest || !railFocusIssueId) return
    cancelRailClose()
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
  }, [cancelRailClose, railFocusIssueId, railFocusRequest])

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

  // Single rewrite adapter for this section (component scope — not inside
  // renderBody, which is a plain function and must not call hooks).
  const rewrite = useSectionRewrite({
    field,
    issues,
    sectionText: typeof liveSource === 'string' ? liveSource : '',
    ...(bookId !== undefined ? { bookId } : {}),
    ...(onAcceptRevision
      ? {
          onContentAccepted: (merged: string) => onAcceptRevision(field, merged),
        }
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
    const issue = rewriteIssue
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
        runRewriteLifecycle(() => rewrite.retry(issue.suggestion))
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

  // Authoritative parsed volume surface predicate (binding live-code correction).
  const useParsedVolumeSurface =
    field === 'volumeMap' && !isEditing && parsedVolumeMap?.parsed === true

  const volumeRewriteLocation = useMemo<VolumeIssueLocation | null>(() => {
    if (!useParsedVolumeSurface || !rewrite.slot || !rewriteIssue || !parsedVolumeMap) {
      return null
    }
    return locateVolumeIssue(
      typeof liveSource === 'string' ? liveSource : '',
      parsedVolumeMap,
      rewriteIssue,
    )
  }, [useParsedVolumeSurface, rewrite.slot, rewriteIssue, parsedVolumeMap, liveSource])

  // Structured form localization — a failed translate is also fallback authority.
  const structuredLocalized = useMemo(() => {
    if (!rewriteTarget || !rewriteTarget.slot.anchorResolved) return false
    if (field === 'roles') {
      return localizeRolesRewriteTarget(
        typeof liveSource === 'string' ? liveSource : '',
        rewriteTarget,
      ) !== null
    }
    if (field === 'bookRules') {
      return localizeBookRulesRewriteTarget(
        typeof liveSource === 'string' ? liveSource : '',
        rewriteTarget,
      ) !== null
    }
    return true
  }, [field, liveSource, rewriteTarget])

  const showRewriteFallback = Boolean(
    rewriteTarget &&
      (
        !rewriteTarget.slot.anchorResolved ||
        (field === 'roles' || field === 'bookRules' ? !structuredLocalized : false) ||
        (useParsedVolumeSurface && volumeRewriteLocation === null)
      ),
  )

  // Surface-bound target is suppressed when the header fallback is authoritative
  // so we never double-render a guessed position.
  const surfaceRewriteTarget =
    rewriteTarget && !showRewriteFallback ? rewriteTarget : undefined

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
            ref={annotationButtonRef}
            className={`aw-section-action aw-section-annot-btn${annotationMode ? ' is-on' : ''}`}
            onClick={() => setAnnotationOverride(!annotationMode)}
            disabled={disabled}
            title={annotationToggleTitle(field, annotationMode)}
            aria-label={annotationToggleTitle(field, annotationMode)}
            aria-pressed={annotationMode}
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
      {showRewriteFallback && rewriteTarget && (
        <div className="aw-rewrite-fallback" data-stream-id={rewriteTarget.slot.streamId}>
          <span className="aw-rewrite-fallback-label">无法定位到原文段</span>
          <WorkshopRewriteSurface target={rewriteTarget} showCandidateText />
        </div>
      )}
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
            sectionStatus,
            ensureInline,
            floatingComments,
            parsedVolumeMap,
            selectedIssueId,
            rewriteTarget: surfaceRewriteTarget,
            volumeRewriteLocation:
              useParsedVolumeSurface && surfaceRewriteTarget
                ? volumeRewriteLocation
                : null,
          })}
        </div>
        <CommentRail
          ref={railRef}
          section={field}
          issues={openIssues}
          open={railOpen}
          pinned={railPinned}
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
              disabled={effDisabled}
              onManualEdit={() => onToggleEdit(field)}
              onEnsureInline={ensureInline}
              {...(floatingComments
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
  onAcceptRevision: ((field: EditableField, mergedContent: string) => void) | undefined
  scrollRequest: { issueId: string; nonce: number } | null
  sectionStatus?: 'empty' | 'partial' | 'complete' | undefined
  ensureInline: () => void
  floatingComments: boolean
  parsedVolumeMap: ParsedVolumeMap | null
  selectedIssueId: string | null
  rewriteTarget: SectionRewriteTarget | undefined
  volumeRewriteLocation: VolumeIssueLocation | null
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
    sectionStatus,
    ensureInline,
    floatingComments,
    parsedVolumeMap,
    selectedIssueId,
    rewriteTarget,
    volumeRewriteLocation,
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
  const surfaceIssues =
    floatingComments && !annotationMode ? [] : issues

  const renderIssueCard = (issue: MarkerIssue): ReactNode => (
    <SectionIssueCard
      issue={issue}
      status={states[issue.id] ?? 'open'}
      variant={floatingComments ? 'floating' : 'inline'}
      field={field}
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
          {...(rewriteTarget ? { rewriteTarget } : {})}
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
          {...(rewriteTarget ? { rewriteTarget } : {})}
          scrollRequest={scrollRequest}
        />
        {sectionStatus === 'partial' && (
          <span className="aw-section-partial-label">(未完成)</span>
        )}
      </div>
    )
  }
  // Task 7 branch order: volumeMap edit stays raw CM6 (below); a valid parse
  // owns read AND annotation modes here; an invalid parse falls through to
  // the CM6 annotation / ReactMarkdown read fallbacks.
  if (field === 'volumeMap' && !isEditing && parsedVolumeMap?.parsed) {
    return (
      <div className="aw-section-content">
        <VolumeMapView
          raw={value}
          parsed={parsedVolumeMap}
          issues={issues}
          issueStates={states}
          annotationsVisible={annotationMode}
          selectedIssueId={selectedIssueId}
          scrollRequest={scrollRequest}
          renderIssueCard={renderIssueCard}
          {...(rewriteTarget ? { rewriteTarget } : {})}
          {...(volumeRewriteLocation
            ? { rewriteLocation: volumeRewriteLocation }
            : { rewriteLocation: null })}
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
