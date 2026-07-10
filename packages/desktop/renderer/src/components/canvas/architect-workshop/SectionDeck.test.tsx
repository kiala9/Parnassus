// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditableField } from './draft-edit-reducer'
import { SectionDeck, type SectionDeckMeta } from './SectionDeck'
import { SectionPanel } from './SectionPanel'

const EDITABLE_FIELDS: readonly EditableField[] = [
  'storyFrame',
  'volumeMap',
  'roles',
  'bookRules',
  'pendingHooks',
]

const SECTION_META: Readonly<Record<EditableField, SectionDeckMeta>> = {
  storyFrame: { label: '世界设定', issueCount: 0 },
  volumeMap: { label: '卷纲', issueCount: 0 },
  roles: { label: '角色', issueCount: 0 },
  bookRules: { label: '规则', issueCount: 0 },
  pendingHooks: { label: '初始伏笔', issueCount: 0 },
}

afterEach(() => cleanup())

function deck(activeSection: EditableField) {
  return (
    <>
      <button type="button">Deck 外部</button>
      <SectionDeck
        activeSection={activeSection}
        onSectionChange={vi.fn()}
        sectionMeta={SECTION_META}
        renderSection={(field) => (
          <button type="button">{field} content</button>
        )}
      />
    </>
  )
}

function getSlide(container: HTMLElement, field: EditableField): HTMLElement {
  const slide = container.querySelector<HTMLElement>(
    `.aw-section-slide[data-section="${field}"]`,
  )
  if (!slide) throw new Error(`Missing slide for ${field}`)
  return slide
}

describe('SectionDeck', () => {
  it('mounts all five sections and makes only the active section interactive', () => {
    const { container } = render(deck('roles'))
    const slides = Array.from(
      container.querySelectorAll<HTMLElement>('.aw-section-slide[data-section]'),
    )

    expect(slides.map((slide) => slide.dataset.section)).toEqual(EDITABLE_FIELDS)
    expect(slides).toHaveLength(5)
    for (const slide of slides) {
      if (slide.dataset.section === 'roles') {
        expect(slide).not.toHaveAttribute('inert')
        expect(slide).not.toHaveAttribute('aria-hidden')
      } else {
        expect(slide).toHaveAttribute('inert')
        expect(slide).toHaveAttribute('aria-hidden', 'true')
      }
      expect(slide).toHaveAttribute('tabindex', '-1')
    }
  })

  it('translates the track to the active section index', () => {
    const { container } = render(deck('roles'))

    expect(container.querySelector('.aw-section-track')).toHaveStyle({
      transform: 'translateX(-200%)',
    })
  })

  it('moves focus out of an outgoing slide without stealing outside focus', () => {
    const { container, rerender } = render(deck('storyFrame'))
    const outgoingSlide = getSlide(container, 'storyFrame')
    const outgoingButton = within(outgoingSlide).getByRole('button')
    outgoingButton.focus()

    rerender(deck('roles'))

    const rolesSlide = getSlide(container, 'roles')
    expect(rolesSlide).toHaveFocus()
    expect(outgoingSlide).toHaveAttribute('inert')
    expect(outgoingSlide.contains(document.activeElement)).toBe(false)

    const outsideButton = screen.getByRole('button', { name: 'Deck 外部' })
    outsideButton.focus()
    rerender(deck('bookRules'))

    expect(outsideButton).toHaveFocus()
  })
})

describe('SectionPanel', () => {
  it('keeps the section label while omitting the collapse control', () => {
    render(
      <SectionPanel
        field="storyFrame"
        value="测试内容"
        isActive={true}
        isEditing={false}
        editValue={null}
        onEditChange={vi.fn()}
        onToggleEdit={vi.fn()}
        collapsed={false}
        onToggleCollapse={vi.fn()}
        collapsible={false}
        disabled={false}
      />,
    )

    expect(screen.queryByRole('button', { name: '折叠 storyFrame' })).not.toBeInTheDocument()
    expect(screen.getByText('世界设定 (storyFrame)')).toBeInTheDocument()
  })
})
