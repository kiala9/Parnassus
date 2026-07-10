import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import type { EditableField } from './draft-edit-reducer'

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

export interface SectionDeckProps {
  activeSection: EditableField
  onSectionChange: (field: EditableField) => void
  sectionMeta: Readonly<Record<EditableField, SectionDeckMeta>>
  renderSection: (field: EditableField) => ReactNode
}

function padIndex(i: number): string {
  return String(i + 1).padStart(2, '0')
}

export function SectionDeck(props: SectionDeckProps): JSX.Element {
  const slideRefs = useRef<Record<EditableField, HTMLDivElement | null>>({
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
    previousActiveSection.current = props.activeSection
  }, [props.activeSection])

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

  const prevField = activeIndex > 0 ? EDITABLE_FIELDS[activeIndex - 1] : null
  const nextField =
    activeIndex < EDITABLE_FIELDS.length - 1 ? EDITABLE_FIELDS[activeIndex + 1] : null

  return (
    <div className="aw-deck">
      <nav className="aw-section-progress" role="tablist" aria-label="节导航">
        {EDITABLE_FIELDS.map((field, index) => {
          const meta = props.sectionMeta[field]
          const isActive = field === props.activeSection
          const status = meta.sectionStatus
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
                (status === 'complete' ? ' is-complete' : '') +
                (status === 'partial' ? ' is-partial' : '') +
                (status === 'empty' ? ' is-empty' : '')
              }
              aria-selected={isActive}
              aria-current={isActive ? 'step' : undefined}
              tabIndex={focusIndex === index ? 0 : -1}
              onClick={() => goTo(field)}
              onKeyDown={(e) => onChipKeyDown(e, index)}
              onFocus={() => setFocusIndex(index)}
            >
              <span className="aw-progress-index">{padIndex(index)}</span>
              <span className="aw-progress-label">{meta.label}</span>
              {meta.issueCount > 0 && (
                <span className="aw-progress-badge" aria-label={`${meta.issueCount} 条待处理`}>
                  {meta.issueCount}
                </span>
              )}
              <i
                className="aw-progress-line"
                data-status={status ?? 'none'}
                aria-hidden="true"
              />
            </button>
          )
        })}
      </nav>

      <div className="aw-deck-viewport">
        {prevField !== null && prevField !== undefined && (
          <button
            type="button"
            className="aw-section-edge"
            data-side="left"
            aria-label={`上一节：${props.sectionMeta[prevField].label}`}
            onClick={() => goTo(prevField)}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="m15 18-6-6 6-6" />
            </svg>
            <span className="aw-edge-label">{props.sectionMeta[prevField].label}</span>
            <span className="aw-edge-index">{padIndex(activeIndex - 1)}</span>
            {props.sectionMeta[prevField].issueCount > 0 && (
              <span className="aw-edge-badge">{props.sectionMeta[prevField].issueCount}</span>
            )}
          </button>
        )}

        <div
          className="aw-section-track"
          style={{ transform: `translateX(-${activeIndex * 100}%)` }}
        >
          {EDITABLE_FIELDS.map((field) => {
            const isActive = field === props.activeSection
            return (
              <div
                key={field}
                ref={(node) => {
                  slideRefs.current[field] = node
                }}
                className="aw-section-slide"
                data-section={field}
                tabIndex={-1}
                {...(isActive ? {} : { inert: '' as const, 'aria-hidden': true })}
              >
                {props.renderSection(field)}
              </div>
            )
          })}
        </div>

        {nextField !== null && nextField !== undefined && (
          <button
            type="button"
            className="aw-section-edge"
            data-side="right"
            aria-label={`下一节：${props.sectionMeta[nextField].label}`}
            onClick={() => goTo(nextField)}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="m9 18 6-6-6-6" />
            </svg>
            <span className="aw-edge-label">{props.sectionMeta[nextField].label}</span>
            <span className="aw-edge-index">{padIndex(activeIndex + 1)}</span>
            {props.sectionMeta[nextField].issueCount > 0 && (
              <span className="aw-edge-badge">{props.sectionMeta[nextField].issueCount}</span>
            )}
          </button>
        )}
      </div>
    </div>
  )
}
