import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import type { BookBibleDraftWithDiff } from '../../../../../shared/ipc-contract'
import { IconCheck, IconEdit, IconRetry, IconX } from '../../icons'
import type { EditableField } from './draft-edit-reducer'
import { CommentOverlayProvider } from './CommentOverlayContext'
import { useOptionalMarkerRevision } from './MarkerRevisionContext'
import { SectionDeckToolbarContext } from './SectionDeckToolbarContext'
import {
  V1_WORKSHOP_SECTIONS,
  type WorkshopSectionField,
} from './workshop-section'

export type SectionDeckMeta = {
  label: string
  issueCount: number
  sectionStatus?: 'empty' | 'partial' | 'complete'
  /** 计数构成分解（如 "3 评论 + 1 秘密待确认"），进 tab aria-label */
  issueNote?: string
}

export interface DraftViewerMeta {
  draftIndex: number
  revision: number
  characterCount: number
  status: BookBibleDraftWithDiff['status']
  score: number | null
  reviewRunning?: boolean
  /** Presentation-only: generating draft interrupted (progress stalled). */
  stalled?: boolean
}

export interface SectionDeckProps<
  TField extends WorkshopSectionField = EditableField,
> {
  viewerMeta: DraftViewerMeta
  activeSection: TField
  onSectionChange: (field: TField) => void
  sectionMeta: Readonly<Record<TField, SectionDeckMeta>>
  renderSection: (field: TField) => ReactNode
  /** Defaults to the byte-for-byte V1 five-section order. */
  fields?: readonly TField[]
  /**
   * Live run control (ArchitectRunControl) mounted in the deck-head right
   * slot, before the draft status chip. Null/absent when no run is active.
   */
  runControl?: ReactNode
}

function padIndex(i: number): string {
  return String(i + 1).padStart(2, '0')
}

/**
 * Sequential-generation projection: the first not-yet-complete section in
 * display order is the one actively streaming ('partial'); everything after
 * it is a future section ('empty'). Complete sections stay complete.
 */
export function generatingSectionStatus(
  field: string,
  fields: readonly string[],
  sectionProgress: Readonly<Partial<Record<string, 'empty' | 'partial' | 'complete'>>> | null,
): 'empty' | 'partial' | 'complete' {
  if (sectionProgress?.[field] === 'complete') return 'complete'
  const firstIncomplete = fields.find((f) => sectionProgress?.[f] !== 'complete')
  return field === firstIncomplete ? 'partial' : 'empty'
}

function viewerStatus(
  status: BookBibleDraftWithDiff['status'],
  reviewRunning = false,
  stalled = false,
): {
  label: string
  icon: ReactNode
} {
  if (reviewRunning) {
    return {
      label: '待审核',
      icon: <span className="aw-spinner aw-spinner-chip" aria-hidden />,
    }
  }
  if (status === 'generating' && stalled) {
    // Persisted stalled draft — recovery state, never the terminal
    // 生成中断 label, and never live chrome (spinner/timer/abort shape).
    return {
      label: '待继续',
      icon: <IconRetry size={10} />,
    }
  }
  switch (status) {
    case 'generating':
      return {
        label: '生成中',
        icon: <span className="aw-spinner aw-spinner-chip" aria-hidden />,
      }
    case 'pending':
      return {
        label: '待审核',
        icon: <span className="aw-chip-dot" aria-hidden />,
      }
    case 'audited': return { label: '已审阅', icon: <IconCheck size={10} /> }
    case 'manual-edit': return { label: '手动编辑', icon: <IconEdit size={10} /> }
    case 'final': return { label: '最终稿', icon: <IconCheck size={10} /> }
    case 'superseded': return { label: '已替代', icon: <IconX size={10} /> }
  }
}

function EdgeButton<TField extends WorkshopSectionField>(props: {
  side: 'left' | 'right'
  field: TField | null
  index: number | null
  meta: SectionDeckMeta | null
  onGo: (field: TField) => void
  /** Generation gating: target section has no content yet. */
  unavailable?: boolean
}): JSX.Element {
  const disabled =
    props.field === null ||
    props.meta === null ||
    props.index === null ||
    props.unavailable === true
  const status = props.meta?.sectionStatus
  const sideLabel = props.side === 'left' ? '上一节' : '下一节'
  const boundaryLabel = props.side === 'left'
    ? '上一节（已是第一节）'
    : '下一节（已是最后一节）'
  const accessibleLabel = props.field === null || props.meta === null
    ? boundaryLabel
    : props.unavailable === true
      ? `${sideLabel}：${props.meta.label}（尚未生成）`
      : `${sideLabel}：${props.meta.label}`
  return (
    <button
      type="button"
      className="aw-section-edge"
      data-side={props.side}
      aria-label={accessibleLabel}
      aria-disabled={disabled}
      disabled={disabled}
      onClick={() => {
        if (props.field !== null) props.onGo(props.field)
      }}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        {props.side === 'left'
          ? <path d="m15 18-6-6 6-6" />
          : <path d="m9 18 6-6-6-6" />}
      </svg>
      <span className="aw-edge-label">{props.meta?.label ?? '边界'}</span>
      <span className="aw-edge-index">{props.index === null ? '—' : padIndex(props.index)}</span>
      {(props.meta?.issueCount ?? 0) > 0 && (
        <span className="aw-edge-badge">{props.meta?.issueCount}</span>
      )}
      <i
        className="aw-edge-status"
        data-status={status ?? 'none'}
        aria-label={status ? `状态 ${status}` : undefined}
        aria-hidden={status ? undefined : true}
      />
    </button>
  )
}

export function SectionDeck<TField extends WorkshopSectionField = EditableField>(
  props: SectionDeckProps<TField>,
): JSX.Element {
  const fields = props.fields ?? (V1_WORKSHOP_SECTIONS as readonly TField[])
  const deckRef = useRef<HTMLDivElement | null>(null)
  const markerCtx = useOptionalMarkerRevision()
  const slideRefs = useRef(new Map<TField, HTMLElement>())
  const chipRefs = useRef<Array<HTMLButtonElement | null>>([])
  const sectionToolbarOwnsFocus = useRef(false)
  const previousActiveSection = useRef(props.activeSection)
  const activeIndex = fields.indexOf(props.activeSection)
  // Roving tabindex focus index — independent of activeSection until Arrow moves it.
  const [focusIndex, setFocusIndex] = useState(activeIndex)
  const [sectionToolbarHost, setSectionToolbarHost] = useState<HTMLDivElement | null>(null)
  const sectionToolbarHadFocusBeforeRender =
    previousActiveSection.current !== props.activeSection &&
    sectionToolbarHost?.contains(document.activeElement) === true

  useEffect(() => {
    setFocusIndex(activeIndex)
  }, [activeIndex])

  useEffect(() => {
    const outgoingField = previousActiveSection.current
    if (outgoingField === props.activeSection) return

    const outgoingSlide = slideRefs.current.get(outgoingField)
    const activeElement = document.activeElement
    if (
      activeElement &&
      (outgoingSlide?.contains(activeElement) ||
        sectionToolbarHost?.contains(activeElement) ||
        sectionToolbarHadFocusBeforeRender ||
        sectionToolbarOwnsFocus.current)
    ) {
      sectionToolbarOwnsFocus.current = false
      slideRefs.current.get(props.activeSection)?.focus()
    }
    const navigationRequest =
      markerCtx?.state.mode === 'loaded' ? markerCtx.state.scrollRequest : null
    const navigationIssueId = navigationRequest?.issueId ?? null
    const preservesIssueNavigation =
      markerCtx?.state.mode === 'loaded' &&
      markerCtx.state.selectedIssueId === navigationIssueId &&
      markerCtx.state.markerResult.issues.some(
        (issue) =>
          issue.id === navigationIssueId &&
          issue.section === props.activeSection,
      )
    if (!preservesIssueNavigation) {
      markerCtx?.dispatch({ type: 'CLEAR_SELECTION' })
    }
    previousActiveSection.current = props.activeSection
  }, [
    markerCtx,
    props.activeSection,
    sectionToolbarHadFocusBeforeRender,
    sectionToolbarHost,
  ])

  const goTo = useCallback(
    (field: TField) => {
      props.onSectionChange(field)
    },
    [props],
  )

  // Generation gating: while the draft is being generated, the actively
  // streaming section shows a local spinner + restrained pulse (live motion
  // only — a stalled draft freezes the chrome), and future empty sections
  // are genuinely unavailable to pointer and keyboard with an accessible
  // explanation. Complete sections stay usable throughout.
  const generating = props.viewerMeta.status === 'generating'
  const liveGenerating = generating && props.viewerMeta.stalled !== true
  const isUnavailable = useCallback(
    (field: TField): boolean =>
      generating && props.sectionMeta[field]?.sectionStatus === 'empty',
    [generating, props.sectionMeta],
  )
  const isInProgress = useCallback(
    (field: TField): boolean =>
      liveGenerating && props.sectionMeta[field]?.sectionStatus === 'partial',
    [liveGenerating, props.sectionMeta],
  )

  // Roving tabindex must never land on a disabled chip — fall back to the
  // first available one so the nav stays keyboard-reachable.
  const tabbableIndex = (() => {
    const focused = fields[focusIndex]
    if (focused !== undefined && !isUnavailable(focused)) return focusIndex
    const firstAvailable = fields.findIndex((f) => !isUnavailable(f))
    return firstAvailable === -1 ? focusIndex : firstAvailable
  })()

  const onChipKeyDown = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
      e.preventDefault()
      // No wrap — first Left / last Right are no-ops (unlike DraftStrip
      // modulo). Skip generation-gated (disabled) chips in both directions.
      const step = e.key === 'ArrowRight' ? 1 : -1
      let next = index
      for (;;) {
        next += step
        if (next < 0 || next >= fields.length) return
        const candidate = fields[next]
        if (candidate !== undefined && !isUnavailable(candidate)) break
      }
      if (next === index) return
      setFocusIndex(next)
      chipRefs.current[next]?.focus()
    },
    [fields, isUnavailable],
  )

  const prevField = activeIndex > 0 ? fields[activeIndex - 1] ?? null : null
  const nextField =
    activeIndex < fields.length - 1 ? fields[activeIndex + 1] ?? null : null
  const status = viewerStatus(
    props.viewerMeta.status,
    props.viewerMeta.reviewRunning,
    props.viewerMeta.stalled === true,
  )
  const sectionNavigationLabel = fields.length === 5
    ? '正文五节'
    : fields.length === 4
      ? '正文四节'
      : `正文${fields.length}节`
  const viewerStatusKey = props.viewerMeta.reviewRunning
    ? 'pending'
    : props.viewerMeta.status === 'generating' && props.viewerMeta.stalled
      ? 'stalled'
      : props.viewerMeta.status
  // The live run-control already owns Architect's running affordance. Keeping
  // a second "生成中" chip beside it duplicates state and competes with the
  // elapsed/watchdog cluster. Recovery and review chips remain visible.
  const suppressLiveGeneratingChip =
    props.viewerMeta.reviewRunning !== true &&
    props.viewerMeta.status === 'generating' &&
    props.viewerMeta.stalled !== true

  return (
    <div ref={deckRef} className="aw-deck">
      <CommentOverlayProvider
        activeSection={props.activeSection}
        scopeKey={`${props.viewerMeta.draftIndex}:${props.viewerMeta.revision}`}
        deckRef={deckRef}
      >
        <SectionDeckToolbarContext.Provider value={sectionToolbarHost}>
          <header
            className="aw-deck-head"
            data-live-generating={liveGenerating ? 'true' : 'false'}
          >
            <div className="aw-deck-document">
              <div className="aw-viewer-number">{props.viewerMeta.draftIndex}</div>
              <div className="aw-viewer-heading">
                <h2>Draft Viewer</h2>
                <p>
                  v{props.viewerMeta.revision} ·{' '}
                  {props.viewerMeta.characterCount.toLocaleString('zh-CN')} 字
                </p>
              </div>
            </div>
            <nav
              className="aw-section-progress"
              role="tablist"
              aria-label={sectionNavigationLabel}
              data-section-count={fields.length}
              style={{
                gridTemplateColumns: `repeat(${fields.length}, minmax(0, 1fr))`,
              }}
            >
              {fields.map((field, index) => {
                const meta = props.sectionMeta[field]
                const isActive = field === props.activeSection
                const sectionStatus = meta.sectionStatus
                const unavailable = isUnavailable(field)
                const inProgress = isInProgress(field)
                const baseLabel = meta.issueCount > 0
                  ? (meta.issueNote
                      ? `${meta.label}，${meta.issueCount} 条待处理（${meta.issueNote}）`
                      : `${meta.label}，${meta.issueCount} 条待处理建议`)
                  : meta.label
                const accessibleLabel = unavailable
                  ? `${baseLabel}（尚未生成）`
                  : inProgress
                    ? `${baseLabel}（生成中）`
                    : baseLabel
                return (
                  <button
                    key={field}
                    ref={(node) => {
                      chipRefs.current[index] = node
                    }}
                    type="button"
                    role="tab"
                    className={
                      'aw-progress-step' +
                      (isActive ? ' is-active' : '') +
                      (sectionStatus === 'complete' ? ' is-complete' : '') +
                      (sectionStatus === 'partial' ? ' is-partial' : '') +
                      (sectionStatus === 'empty' ? ' is-empty' : '') +
                      (inProgress ? ' is-generating' : '') +
                      (unavailable ? ' is-unavailable' : '')
                    }
                    aria-selected={isActive}
                    aria-current={isActive ? 'step' : undefined}
                    aria-label={accessibleLabel}
                    {...(unavailable
                      ? { disabled: true, 'aria-disabled': true as const }
                      : {})}
                    tabIndex={tabbableIndex === index ? 0 : -1}
                    onClick={() => goTo(field)}
                    onKeyDown={(event) => onChipKeyDown(event, index)}
                    onFocus={() => setFocusIndex(index)}
                  >
                    {inProgress ? (
                      <span
                        className="aw-spinner aw-spinner-chip aw-progress-spinner"
                        aria-hidden
                      />
                    ) : null}
                    <span className="aw-progress-label">{meta.label}</span>
                    {meta.issueCount > 0 && (
                      <span className="aw-progress-badge" aria-hidden="true">
                        {meta.issueCount > 9 ? '9+' : meta.issueCount}
                      </span>
                    )}
                    <i
                      className="aw-progress-line"
                      data-status={sectionStatus ?? 'none'}
                      aria-hidden="true"
                    />
                  </button>
                )
              })}
            </nav>
            <div className="aw-deck-controls">
              <div
                ref={setSectionToolbarHost}
                className="aw-section-toolbar-host"
                aria-label="当前板块控件"
                onFocusCapture={() => {
                  sectionToolbarOwnsFocus.current = true
                }}
                onBlurCapture={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) {
                    sectionToolbarOwnsFocus.current = false
                  }
                }}
              />
              <div className="aw-viewer-state">
                {props.runControl ?? null}
                {!suppressLiveGeneratingChip ? (
                  <span
                    className="aw-viewer-status-chip"
                    data-status={viewerStatusKey}
                    aria-live="polite"
                  >
                    {status.icon}
                    <span>{status.label}</span>
                  </span>
                ) : null}
                {props.viewerMeta.score !== null && (
                  <span className="aw-viewer-score">{props.viewerMeta.score}</span>
                )}
              </div>
            </div>
          </header>

          <div className="aw-deck-viewport">
            <EdgeButton
              side="left"
              field={prevField}
              index={prevField === null ? null : activeIndex - 1}
              meta={prevField === null ? null : props.sectionMeta[prevField]}
              onGo={goTo}
              {...(prevField !== null && isUnavailable(prevField)
                ? { unavailable: true }
                : {})}
            />

            <div
              className="aw-section-track"
              style={{ transform: `translateX(-${activeIndex * 100}%)` }}
            >
              {fields.map((field) => {
                const isActive = field === props.activeSection
                return (
                  <article
                    key={field}
                    ref={(node) => {
                      if (node) slideRefs.current.set(field, node)
                      else slideRefs.current.delete(field)
                    }}
                    className="aw-section-slide aw-section"
                    data-section={field}
                    tabIndex={-1}
                    {...(isActive ? {} : { inert: '' as const, 'aria-hidden': true })}
                  >
                    {props.renderSection(field)}
                  </article>
                )
              })}
            </div>

            <EdgeButton
              side="right"
              field={nextField}
              index={nextField === null ? null : activeIndex + 1}
              meta={nextField === null ? null : props.sectionMeta[nextField]}
              onGo={goTo}
              {...(nextField !== null && isUnavailable(nextField)
                ? { unavailable: true }
                : {})}
            />
          </div>
        </SectionDeckToolbarContext.Provider>
      </CommentOverlayProvider>
    </div>
  )
}
