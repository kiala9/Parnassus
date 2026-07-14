import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import type { BookBibleDraftWithDiff } from '../../../../../shared/ipc-contract'
import { IconCheck, IconEdit, IconX } from '../../icons'
import type { EditableField } from './draft-edit-reducer'
import { CommentOverlayProvider } from './CommentOverlayContext'
import { useOptionalMarkerRevision } from './MarkerRevisionContext'

const EDITABLE_FIELDS: readonly EditableField[] = [
  'storyFrame',
  'volumeMap',
  'roles',
  'bookRules',
  'pendingHooks',
]

export type SectionDeckMeta = {
  label: string
  issueCount: number
  sectionStatus?: 'empty' | 'partial' | 'complete'
}

export interface DraftViewerMeta {
  draftIndex: number
  revision: number
  characterCount: number
  status: BookBibleDraftWithDiff['status']
  score: number | null
  reviewRunning?: boolean
}

export interface SectionDeckProps {
  viewerMeta: DraftViewerMeta
  activeSection: EditableField
  onSectionChange: (field: EditableField) => void
  sectionMeta: Readonly<Record<EditableField, SectionDeckMeta>>
  renderSection: (field: EditableField) => ReactNode
}

function padIndex(i: number): string {
  return String(i + 1).padStart(2, '0')
}

function viewerStatus(
  status: BookBibleDraftWithDiff['status'],
  reviewRunning = false,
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

function EdgeButton(props: {
  side: 'left' | 'right'
  field: EditableField | null
  index: number | null
  meta: SectionDeckMeta | null
  onGo: (field: EditableField) => void
}): JSX.Element {
  const disabled = props.field === null || props.meta === null || props.index === null
  const status = props.meta?.sectionStatus
  const sideLabel = props.side === 'left' ? '上一节' : '下一节'
  const boundaryLabel = props.side === 'left'
    ? '上一节（已是第一节）'
    : '下一节（已是最后一节）'
  const accessibleLabel = disabled || props.meta === null
    ? boundaryLabel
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

export function SectionDeck(props: SectionDeckProps): JSX.Element {
  const deckRef = useRef<HTMLDivElement | null>(null)
  const markerCtx = useOptionalMarkerRevision()
  const slideRefs = useRef<Record<EditableField, HTMLElement | null>>({
    storyFrame: null,
    volumeMap: null,
    roles: null,
    bookRules: null,
    pendingHooks: null,
  })
  const chipRefs = useRef<Array<HTMLButtonElement | null>>([])
  const previousActiveSection = useRef(props.activeSection)
  const activeIndex = EDITABLE_FIELDS.indexOf(props.activeSection)
  // Roving tabindex focus index — independent of activeSection until Arrow moves it.
  const [focusIndex, setFocusIndex] = useState(activeIndex)

  useEffect(() => {
    setFocusIndex(activeIndex)
  }, [activeIndex])

  useEffect(() => {
    const outgoingField = previousActiveSection.current
    if (outgoingField === props.activeSection) return

    const outgoingSlide = slideRefs.current[outgoingField]
    const activeElement = document.activeElement
    if (activeElement && outgoingSlide?.contains(activeElement)) {
      slideRefs.current[props.activeSection]?.focus()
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
  }, [markerCtx, props.activeSection])

  const goTo = useCallback(
    (field: EditableField) => {
      props.onSectionChange(field)
    },
    [props],
  )

  const onChipKeyDown = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
      e.preventDefault()
      // No wrap — first Left / last Right are no-ops (unlike DraftStrip modulo).
      const next =
        e.key === 'ArrowRight'
          ? Math.min(index + 1, EDITABLE_FIELDS.length - 1)
          : Math.max(index - 1, 0)
      if (next === index) return
      setFocusIndex(next)
      chipRefs.current[next]?.focus()
    },
    [],
  )

  const prevField = activeIndex > 0 ? EDITABLE_FIELDS[activeIndex - 1] ?? null : null
  const nextField =
    activeIndex < EDITABLE_FIELDS.length - 1 ? EDITABLE_FIELDS[activeIndex + 1] ?? null : null
  const status = viewerStatus(
    props.viewerMeta.status,
    props.viewerMeta.reviewRunning,
  )
  const viewerStatusKey = props.viewerMeta.reviewRunning
    ? 'pending'
    : props.viewerMeta.status

  return (
    <div ref={deckRef} className="aw-deck">
      <CommentOverlayProvider
        activeSection={props.activeSection}
        scopeKey={`${props.viewerMeta.draftIndex}:${props.viewerMeta.revision}`}
        deckRef={deckRef}
      >
      <header className="aw-deck-head">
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
        <nav className="aw-section-progress" role="tablist" aria-label="正文五节">
          {EDITABLE_FIELDS.map((field, index) => {
            const meta = props.sectionMeta[field]
            const isActive = field === props.activeSection
            const sectionStatus = meta.sectionStatus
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
                  (sectionStatus === 'empty' ? ' is-empty' : '')
                }
                aria-selected={isActive}
                aria-current={isActive ? 'step' : undefined}
                aria-label={
                  meta.issueCount > 0
                    ? `${meta.label}，${meta.issueCount} 条待处理建议`
                    : meta.label
                }
                tabIndex={focusIndex === index ? 0 : -1}
                onClick={() => goTo(field)}
                onKeyDown={(event) => onChipKeyDown(event, index)}
                onFocus={() => setFocusIndex(index)}
              >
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
        <div className="aw-viewer-state">
          <span
            className="aw-viewer-status-chip"
            data-status={viewerStatusKey}
            aria-live="polite"
          >
            {status.icon}
            <span>{status.label}</span>
          </span>
          {props.viewerMeta.score !== null && (
            <span className="aw-viewer-score">{props.viewerMeta.score}</span>
          )}
        </div>
      </header>

      <div className="aw-deck-viewport">
        <EdgeButton
          side="left"
          field={prevField}
          index={prevField === null ? null : activeIndex - 1}
          meta={prevField === null ? null : props.sectionMeta[prevField]}
          onGo={goTo}
        />

        <div
          className="aw-section-track"
          style={{ transform: `translateX(-${activeIndex * 100}%)` }}
        >
          {EDITABLE_FIELDS.map((field) => {
            const isActive = field === props.activeSection
            return (
              <article
                key={field}
                ref={(node) => {
                  slideRefs.current[field] = node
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
        />
      </div>
      </CommentOverlayProvider>
    </div>
  )
}
