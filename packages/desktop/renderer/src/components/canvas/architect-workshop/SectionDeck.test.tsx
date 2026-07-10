// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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
  storyFrame: { label: '世界设定', issueCount: 0, sectionStatus: 'complete' },
  volumeMap: { label: '卷纲', issueCount: 2, sectionStatus: 'partial' },
  roles: { label: '角色', issueCount: 0 },
  bookRules: { label: '规则', issueCount: 1 },
  pendingHooks: { label: '初始伏笔', issueCount: 0 },
}

afterEach(() => cleanup())

function deck(
  activeSection: EditableField,
  onSectionChange = vi.fn(),
  sectionMeta: Readonly<Record<EditableField, SectionDeckMeta>> = SECTION_META,
) {
  return (
    <>
      <button type="button">Deck 外部</button>
      <SectionDeck
        activeSection={activeSection}
        onSectionChange={onSectionChange}
        sectionMeta={sectionMeta}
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

function progressNav(): HTMLElement {
  return screen.getByRole('tablist', { name: /节导航|section/i })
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

describe('SectionDeck progress + edges (T2)', () => {
  it('renders five progress chips; active has aria-current=step', () => {
    render(deck('roles'))
    const progress = progressNav()
    const tabs = within(progress).getAllByRole('tab')
    expect(tabs).toHaveLength(5)
    const active = within(progress).getByRole('tab', { name: /角色/ })
    expect(active).toHaveAttribute('aria-current', 'step')
    expect(active).toHaveAttribute('aria-selected', 'true')
    for (const tab of tabs) {
      if (tab !== active) {
        expect(tab).not.toHaveAttribute('aria-current')
      }
    }
  })

  it('clicking a progress chip calls onSectionChange for that field', async () => {
    const onChange = vi.fn()
    render(deck('storyFrame', onChange))
    const progress = progressNav()
    await userEvent.click(within(progress).getByRole('tab', { name: /角色/ }))
    expect(onChange).toHaveBeenCalledWith('roles')
  })

  it('hides issue badge when count is 0; shows when >0', () => {
    render(deck('storyFrame'))
    const progress = progressNav()
    // storyFrame issueCount 0 — no badge inside that chip
    const world = within(progress).getByRole('tab', { name: /世界设定/ })
    expect(within(world).queryByLabelText(/条待处理/)).toBeNull()
    // volumeMap has 2
    const volume = within(progress).getByRole('tab', { name: /卷纲/ })
    expect(within(volume).getByLabelText('2 条待处理')).toHaveTextContent('2')
  })

  it('does not render prev on first section or next on last (dead-control)', () => {
    const { rerender } = render(deck('storyFrame'))
    expect(screen.queryByRole('button', { name: /上一节/ })).toBeNull()
    expect(screen.getByRole('button', { name: /下一节：卷纲/ })).toBeInTheDocument()

    rerender(deck('pendingHooks'))
    expect(screen.getByRole('button', { name: /上一节：规则/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /下一节/ })).toBeNull()
  })

  it('edge buttons navigate to adjacent sections', async () => {
    const onChange = vi.fn()
    render(deck('roles', onChange))
    await userEvent.click(screen.getByRole('button', { name: /上一节：卷纲/ }))
    expect(onChange).toHaveBeenCalledWith('volumeMap')
    await userEvent.click(screen.getByRole('button', { name: /下一节：规则/ }))
    expect(onChange).toHaveBeenCalledWith('bookRules')
  })

  it('edge shows sectionStatus mark for adjacent section (complete → data-status)', () => {
    // active roles → prev is volumeMap (partial), next is bookRules (no status)
    // re-render with storyFrame as prev of volumeMap having complete
    render(deck('volumeMap'))
    const prev = screen.getByRole('button', { name: /上一节：世界设定/ })
    const mark = prev.querySelector('.aw-edge-status')
    expect(mark).toBeTruthy()
    expect(mark).toHaveAttribute('data-status', 'complete')
    expect(mark).toHaveAttribute('aria-label', '状态 complete')

    const next = screen.getByRole('button', { name: /下一节：角色/ })
    expect(next.querySelector('.aw-edge-status')).toHaveAttribute('data-status', 'none')
  })

  it('Arrow L/R on progress chips move focus without wrapping', async () => {
    render(deck('storyFrame'))
    const progress = progressNav()
    const tabs = within(progress).getAllByRole('tab')
    tabs[0]!.focus()
    expect(tabs[0]).toHaveFocus()

    await userEvent.keyboard('{ArrowLeft}')
    expect(tabs[0]).toHaveFocus() // no wrap

    await userEvent.keyboard('{ArrowRight}')
    expect(tabs[1]).toHaveFocus()

    tabs[4]!.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(tabs[4]).toHaveFocus() // no wrap at end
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
