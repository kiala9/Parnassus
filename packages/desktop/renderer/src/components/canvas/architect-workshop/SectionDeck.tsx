import { useEffect, useRef, type ReactNode } from 'react'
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

export function SectionDeck(props: SectionDeckProps): JSX.Element {
  const slideRefs = useRef<Record<EditableField, HTMLDivElement | null>>({
    storyFrame: null,
    volumeMap: null,
    roles: null,
    bookRules: null,
    pendingHooks: null,
  })
  const previousActiveSection = useRef(props.activeSection)
  const activeIndex = EDITABLE_FIELDS.indexOf(props.activeSection)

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

  return (
    <div className="aw-deck">
      <div
        className="aw-section-track"
        style={{ transform: `translateX(-${activeIndex * 100}%)` }}
      >
        {EDITABLE_FIELDS.map((field) => {
          const isActive = field === props.activeSection
          return (
            <div
              key={field}
              ref={(node) => { slideRefs.current[field] = node }}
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
    </div>
  )
}
