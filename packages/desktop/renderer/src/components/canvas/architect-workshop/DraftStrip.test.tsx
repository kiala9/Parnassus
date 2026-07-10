// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookBibleDraftIndex } from '../../../../../shared/ipc-contract'
import { DraftStrip, type DraftStripProps } from './DraftStrip'

type DraftSummary = BookBibleDraftIndex['drafts'][number]

const draftStatuses: readonly DraftSummary['status'][] = [
  'generating',
  'pending',
  'superseded',
  'manual-edit',
  'final',
]

const scores = [undefined, 45, 58, 72, 86, 67, 79, undefined, 74, 91, 52, 83] as const

function makeDrafts(): DraftSummary[] {
  return Array.from({ length: 12 }, (_, offset) => {
    const index = offset + 1
    const score = scores[offset]
    return {
      index,
      status: draftStatuses[offset % draftStatuses.length]!,
      createdAt: `2026-07-10T${String(offset).padStart(2, '0')}:00:00.000Z`,
      activeRevision: (offset % 4) + 1,
      revisionCount: (offset % 4) + 1,
      ...(score === undefined ? {} : { auditTotalScore: score }),
      ...(index === 6 ? { hasWorkingDraft: true } : {}),
    }
  })
}

function renderStrip(overrides: Partial<DraftStripProps> = {}) {
  const props: DraftStripProps = {
    drafts: makeDrafts(),
    activeIndex: 4,
    finalIndex: 5,
    onSelect: vi.fn(),
    ...overrides,
  }
  return { ...render(<DraftStrip {...props} />), props }
}

function rect(left: number, right: number): DOMRect {
  return {
    x: left,
    y: 0,
    left,
    right,
    top: 0,
    bottom: 184,
    width: right - left,
    height: 184,
    toJSON: () => ({}),
  }
}

class MockIntersectionObserver implements IntersectionObserver {
  static instances: MockIntersectionObserver[] = []

  readonly root: Element | Document | null
  readonly rootMargin = ''
  readonly thresholds: ReadonlyArray<number> = [0]
  readonly observe = vi.fn<(target: Element) => void>()
  readonly disconnect = vi.fn<() => void>()
  readonly unobserve = vi.fn<(target: Element) => void>()
  readonly takeRecords = vi.fn<() => IntersectionObserverEntry[]>(() => [])

  constructor(
    readonly callback: IntersectionObserverCallback,
    options?: IntersectionObserverInit,
  ) {
    this.root = options?.root ?? null
    MockIntersectionObserver.instances.push(this)
  }

  trigger(entry: Partial<IntersectionObserverEntry>): void {
    this.callback([entry as IntersectionObserverEntry], this)
  }
}

beforeEach(() => {
  MockIntersectionObserver.instances = []
  window.IntersectionObserver = MockIntersectionObserver
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('DraftStrip card rail', () => {
  it('renders twelve draft cards with one tab face and a version label each', () => {
    const { container } = renderStrip()

    const cards = Array.from(container.querySelectorAll<HTMLElement>('.aw-draft-card'))
    expect(cards).toHaveLength(12)
    expect(screen.getAllByRole('tab')).toHaveLength(12)

    cards.forEach((card, offset) => {
      const index = offset + 1
      expect(card.tagName).toBe('ARTICLE')
      expect(card).toHaveAttribute('data-index', String(index))
      expect(card).toHaveAttribute('data-version', `v${(offset % 4) + 1}`)
      expect(within(card).getAllByRole('tab')).toHaveLength(1)
      expect(within(card).getByRole('tab', { name: `草稿 ${index}` })).toHaveClass('aw-draft-face')
      expect(within(card).getByText(String(index))).toHaveClass('aw-draft-number')
      expect(within(card).getByText(`v${(offset % 4) + 1}`, { exact: true })).toHaveClass('aw-draft-version')
    })
  })

  it('shows the five status chips, score bands, meters, and working marker', () => {
    const { container } = renderStrip()
    const card = (index: number) => (
      container.querySelector<HTMLElement>(`.aw-draft-card[data-index="${index}"]`)
    )!

    expect(within(card(1)).getByText('生成中')).toHaveClass('aw-draft-status-chip')
    expect(within(card(2)).getByText('待审核')).toHaveClass('aw-draft-status-chip')
    expect(within(card(3)).getByText('已替代')).toHaveClass('aw-draft-status-chip')
    expect(within(card(4)).getByText('手动编辑')).toHaveClass('aw-draft-status-chip')
    expect(within(card(5)).getByText('最终稿')).toHaveClass('aw-draft-status-chip')

    expect(card(2).querySelector('.aw-draft-score-meter')).toHaveAttribute('data-band', 'red')
    expect(card(4).querySelector('.aw-draft-score-meter')).toHaveAttribute('data-band', 'yellow')
    expect(card(5).querySelector('.aw-draft-score-meter')).toHaveAttribute('data-band', 'green')
    expect(within(card(2)).getByText('45')).toHaveClass('aw-draft-score-value')
    expect(within(card(6)).getByLabelText('有未保存编辑')).toBeInTheDocument()
  })

  it('observes the active tab and exposes the matching left or right return anchor', () => {
    const { container } = renderStrip({ activeIndex: 6 })
    const strip = container.querySelector<HTMLElement>('.aw-drafts-strip')!
    const activeFace = screen.getByRole('tab', { name: '草稿 6' })
    const observer = MockIntersectionObserver.instances.at(-1)!
    const leftAnchor = container.querySelector<HTMLButtonElement>('.aw-drafts-anchor-left')!
    const rightAnchor = container.querySelector<HTMLButtonElement>('.aw-drafts-anchor-right')!

    expect(observer.root).toBe(strip)
    expect(observer.observe).toHaveBeenCalledWith(activeFace)
    expect(activeFace).toHaveAttribute('aria-selected', 'true')

    vi.spyOn(strip, 'getBoundingClientRect').mockReturnValue(rect(200, 600))
    vi.spyOn(activeFace, 'getBoundingClientRect')
      .mockReturnValueOnce(rect(40, 144))
      .mockReturnValueOnce(rect(700, 804))

    act(() => observer.trigger({ isIntersecting: false }))
    expect(leftAnchor).toHaveClass('is-visible')
    expect(leftAnchor).toHaveAttribute('tabindex', '0')
    expect(rightAnchor).not.toHaveClass('is-visible')

    fireEvent.click(leftAnchor)
    expect(activeFace.scrollIntoView).toHaveBeenCalledWith({
      inline: 'center',
      behavior: 'smooth',
      block: 'nearest',
    })

    act(() => observer.trigger({ isIntersecting: false }))
    expect(rightAnchor).toHaveClass('is-visible')
    expect(rightAnchor).toHaveAttribute('tabindex', '0')
    expect(leftAnchor).not.toHaveClass('is-visible')
  })
})
