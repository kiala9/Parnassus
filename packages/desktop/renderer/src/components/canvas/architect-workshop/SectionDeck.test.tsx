// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MarkerIssue, MarkerResult } from '../../../../../shared/ipc-contract'
import type { EditableField } from './draft-edit-reducer'
import {
  MarkerRevisionProvider,
  useMarkerRevision,
} from './MarkerRevisionContext'
import { SectionDeck, generatingSectionStatus, type SectionDeckMeta } from './SectionDeck'
import { SectionPanel } from './SectionPanel'
import {
  V2_WORKSHOP_SECTIONS,
  type WorkshopSectionField,
} from './workshop-section'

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

const VIEWER_META = {
  draftIndex: 4,
  revision: 3,
  characterCount: 1842,
  status: 'final',
  score: 86,
} as const

function makeIssue(id: string, section: EditableField): MarkerIssue {
  return {
    id,
    section,
    dimension: '世界一致性',
    severity: 'warn',
    evidence: '证据片段',
    description: '占位行不应渲染的描述',
    suggestion: '占位行不应渲染的建议',
    anchor: { matchQuality: 'none' },
  }
}

const SECTION_ISSUES: Readonly<Record<EditableField, readonly MarkerIssue[]>> = {
  storyFrame: [],
  volumeMap: [makeIssue('vm-1', 'volumeMap'), makeIssue('vm-2', 'volumeMap')],
  roles: [],
  bookRules: [makeIssue('br-1', 'bookRules')],
  pendingHooks: [],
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
        viewerMeta={VIEWER_META}
        activeSection={activeSection}
        onSectionChange={onSectionChange}
        sectionMeta={sectionMeta}
        renderSection={(field) => (
          <SectionPanel
            field={field}
            value={`${field} content`}
            isActive={field === activeSection}
            isEditing={false}
            editValue={null}
            onEditChange={vi.fn()}
            onToggleEdit={vi.fn()}
            collapsible={false}
            disabled={false}
            markerIssues={SECTION_ISSUES[field]}
            markerIssueStates={Object.fromEntries(
              SECTION_ISSUES[field].map((issue) => [issue.id, 'open' as const]),
            )}
          />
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

function getSectionToolbar(container: HTMLElement): HTMLElement {
  const toolbar = container.querySelector<HTMLElement>(
    '.aw-section-toolbar-host .aw-section-toolbar',
  )
  if (!toolbar) throw new Error('Missing active section toolbar')
  return toolbar
}

function progressNav(): HTMLElement {
  return screen.getByRole('tablist', { name: /正文五节|节导航|section/i })
}

function SelectionSwitchHarness() {
  const { state, dispatch } = useMarkerRevision()
  const [activeSection, setActiveSection] = useState<EditableField>('storyFrame')
  const loadedRef = useRef(false)
  useEffect(() => {
    if (loadedRef.current) return
    loadedRef.current = true
    const selectedIssue = makeIssue('selected-story', 'storyFrame')
    const markerResult: MarkerResult = {
      issues: [selectedIssue],
      runId: 'selection-switch',
      generatedAt: '2026-07-13T00:00:00.000Z',
      model: 'test',
      provider: 'test',
      promptRef: 'test',
      markerStatus: 'complete',
    }
    dispatch({
      type: 'MARKERS_LOADED',
      draftIndex: 4,
      revision: 3,
      markerResult,
      issueStates: { 'selected-story': 'open' },
    })
    dispatch({ type: 'SCROLL_TO_ISSUE', issueId: 'selected-story' })
  }, [dispatch])

  return (
    <>
      <button type="button" onClick={() => setActiveSection('roles')}>
        switch section
      </button>
      <output data-testid="selected-issue">
        {state.mode === 'loaded' ? (state.selectedIssueId ?? 'none') : 'loading'}
      </output>
      <SectionDeck
        viewerMeta={VIEWER_META}
        activeSection={activeSection}
        onSectionChange={setActiveSection}
        sectionMeta={SECTION_META}
        renderSection={() => null}
      />
    </>
  )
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

  it('accepts the V2 four-section order without changing the V1 default', () => {
    const sectionMeta: Readonly<Record<WorkshopSectionField, SectionDeckMeta>> = {
      storyFrame: { label: '故事框架', issueCount: 0 },
      volumeMap: { label: '卷纲', issueCount: 0 },
      codexEntries: { label: 'Codex 草稿', issueCount: 0 },
      pendingHooks: { label: '待定伏笔', issueCount: 0 },
      roles: { label: '角色', issueCount: 0 },
      bookRules: { label: '规则', issueCount: 0 },
    }
    const onSectionChange = vi.fn<(field: WorkshopSectionField) => void>()
    const { container } = render(
      <SectionDeck<WorkshopSectionField>
        viewerMeta={VIEWER_META}
        fields={V2_WORKSHOP_SECTIONS}
        activeSection="codexEntries"
        onSectionChange={onSectionChange}
        sectionMeta={sectionMeta}
        renderSection={(field) => <div>{field}</div>}
      />,
    )

    const v2Progress = screen.getByRole('tablist', { name: '正文四节' })
    expect(v2Progress).toHaveAttribute('data-section-count', '4')
    expect(v2Progress).toHaveStyle({
      gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    })
    expect(
      Array.from(
        container.querySelectorAll<HTMLElement>('.aw-section-slide[data-section]'),
      ).map((slide) => slide.dataset.section),
    ).toEqual(V2_WORKSHOP_SECTIONS)
    expect(container.querySelector('.aw-section-track')).toHaveStyle({
      transform: 'translateX(-200%)',
    })
  })

  it('moves focus out of an outgoing slide without stealing outside focus', () => {
    const { container, rerender } = render(deck('storyFrame'))
    const outgoingSlide = getSlide(container, 'storyFrame')
    const outgoingButton = within(getSectionToolbar(container)).getByRole('button', {
      name: /编辑 storyFrame/,
    })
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

  it('clears durable Rail selection when the active section changes', async () => {
    render(
      <MarkerRevisionProvider>
        <SelectionSwitchHarness />
      </MarkerRevisionProvider>,
    )
    await waitFor(() =>
      expect(screen.getByTestId('selected-issue')).toHaveTextContent('selected-story'),
    )

    await userEvent.click(screen.getByRole('button', { name: 'switch section' }))
    await waitFor(() =>
      expect(screen.getByTestId('selected-issue')).toHaveTextContent('none'),
    )
  })
})

describe('SectionDeck progress + edges (T2)', () => {
  it('renders the document, section selector, active controls, and draft state in one header', () => {
    const { container } = render(deck('roles'))
    const header = container.querySelector<HTMLElement>('.aw-deck-head')!
    expect(header.children).toHaveLength(3)
    expect(Array.from(header.children).map((child) => child.className)).toEqual([
      'aw-deck-document',
      'aw-section-progress',
      'aw-deck-controls',
    ])
    expect(header.querySelector('.aw-deck-controls')?.children).toHaveLength(2)
    expect(header.querySelector('.aw-deck-controls')?.firstElementChild).toHaveClass(
      'aw-section-toolbar-host',
    )
    expect(header.querySelector('.aw-deck-controls')?.lastElementChild).toHaveClass(
      'aw-viewer-state',
    )
    expect(within(header).getByText('Draft Viewer')).toBeInTheDocument()
    expect(within(header).getByText('4')).toHaveClass('aw-viewer-number')
    expect(within(header).getByText('v3 · 1,842 字')).toBeInTheDocument()
    expect(within(header).getByText('最终稿')).toBeInTheDocument()
    expect(within(header).getByText('86')).toHaveClass('aw-viewer-score')

    const progress = within(header).getByRole('tablist', { name: '正文五节' })
    expect(within(progress).getAllByRole('tab')).toHaveLength(5)
    expect(progress).toHaveAttribute('data-section-count', '5')
    expect(progress).toHaveStyle({
      gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
    })
    expect(progress.querySelector('.aw-progress-index')).toBeNull()
    expect(progress.querySelectorAll('.aw-progress-badge')).toHaveLength(2)
  })

  it('moves the reviewer spinner into the pending viewer-status pill', () => {
    const reviewViewerMeta = {
      ...VIEWER_META,
      status: 'pending' as const,
      reviewRunning: true,
    }
    const { container } = render(
      <SectionDeck
        viewerMeta={reviewViewerMeta}
        activeSection="storyFrame"
        onSectionChange={vi.fn()}
        sectionMeta={SECTION_META}
        renderSection={() => null}
      />,
    )

    const chip = container.querySelector<HTMLElement>('.aw-viewer-status-chip')
    expect(chip).toHaveAttribute('data-status', 'pending')
    expect(chip).toHaveTextContent('待审核')
    expect(chip?.querySelector('.aw-spinner')).not.toBeNull()
  })

  it('presents generating+stalled as 待继续 recovery state without live chrome', () => {
    const stalledViewerMeta = {
      ...VIEWER_META,
      status: 'generating' as const,
      score: null,
      stalled: true,
    }
    const { container } = render(
      <SectionDeck
        viewerMeta={stalledViewerMeta}
        activeSection="storyFrame"
        onSectionChange={vi.fn()}
        sectionMeta={SECTION_META}
        renderSection={() => null}
      />,
    )

    const chip = container.querySelector<HTMLElement>('.aw-viewer-status-chip')
    expect(chip).toHaveAttribute('data-status', 'stalled')
    expect(chip).toHaveTextContent('待继续')
    expect(chip).not.toHaveTextContent('生成中断')
    expect(chip?.querySelector('.aw-spinner')).toBeNull()
  })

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

  it('shows unresolved issue counts in both the compact selector and edge navigation', () => {
    render(deck('roles'))
    const progress = progressNav()
    const volumeTab = within(progress).getByRole('tab', {
      name: '卷纲，2 条待处理建议',
    })
    expect(volumeTab.querySelector('.aw-progress-badge')).toHaveTextContent('2')
    expect(
      within(progress).getByRole('tab', { name: '世界设定' })
        .querySelector('.aw-progress-badge'),
    ).toBeNull()
    expect(screen.getByRole('button', { name: /上一节：卷纲/ })).toHaveTextContent('2')
    expect(screen.getByRole('button', { name: /下一节：规则/ })).toHaveTextContent('1')
  })

  it('clamps the visible badge to 9+ while exposing the exact count, then removes it at zero', () => {
    const crowdedMeta = {
      ...SECTION_META,
      roles: { ...SECTION_META.roles, issueCount: 12 },
    }
    const { rerender } = render(deck('roles', vi.fn(), crowdedMeta))
    const crowdedTab = within(progressNav()).getByRole('tab', {
      name: '角色，12 条待处理建议',
    })
    expect(crowdedTab.querySelector('.aw-progress-badge')).toHaveTextContent('9+')
    expect(crowdedTab.querySelector('.aw-progress-badge')).toHaveAttribute(
      'aria-hidden',
      'true',
    )

    rerender(deck('roles'))
    const clearedTab = within(progressNav()).getByRole('tab', { name: '角色' })
    expect(clearedTab.querySelector('.aw-progress-badge')).toBeNull()
  })


  it('uses issueNote to break down the count composition in the tab aria-label', () => {
    const notedMeta = {
      ...SECTION_META,
      roles: {
        ...SECTION_META.roles,
        issueCount: 3,
        issueNote: '2 评论 + 1 秘密待确认',
      },
    }
    render(deck('roles', vi.fn(), notedMeta))
    const tab = within(progressNav()).getByRole('tab', {
      name: '角色，3 条待处理（2 评论 + 1 秘密待确认）',
    })
    expect(tab.querySelector('.aw-progress-badge')).toHaveTextContent('3')
  })

  it('keeps boundary edge controls visible and disabled as the boss exception', async () => {
    const onChange = vi.fn()
    const { rerender } = render(deck('storyFrame', onChange))
    const firstBoundary = screen.getByRole('button', { name: '上一节（已是第一节）' })
    expect(firstBoundary).toBeDisabled()
    expect(firstBoundary).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('button', { name: /下一节：卷纲/ })).toBeInTheDocument()
    await userEvent.click(firstBoundary)
    expect(onChange).not.toHaveBeenCalled()

    rerender(deck('pendingHooks', onChange))
    expect(screen.getByRole('button', { name: /上一节：规则/ })).toBeInTheDocument()
    const lastBoundary = screen.getByRole('button', { name: '下一节（已是最后一节）' })
    expect(lastBoundary).toBeDisabled()
    expect(lastBoundary).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(lastBoundary)
    expect(onChange).not.toHaveBeenCalled()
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

describe('SectionDeck comment rail (T4)', () => {
  function getRail(container: HTMLElement, field: EditableField): HTMLElement {
    const rail = container.querySelector<HTMLElement>(
      `.aw-comment-rail[data-section="${field}"]`,
    )
    if (!rail) throw new Error(`Missing comment rail for ${field}`)
    return rail
  }

  it('renders the rail in every slide, active or not (常驻)', () => {
    const { container } = render(deck('roles'))
    for (const field of EDITABLE_FIELDS) {
      const slide = getSlide(container, field)
      const rail = slide.querySelector('.aw-comment-rail')
      expect(rail).not.toBeNull()
      expect(slide.querySelector('.aw-slide-grid')).not.toBeNull()
    }
  })

  it('keeps every mounted slide content-only while the active controls live in the deck header', () => {
    const { container } = render(deck('roles'))
    const slides = Array.from(
      container.querySelectorAll<HTMLElement>('article.aw-section-slide.aw-section'),
    )
    expect(slides).toHaveLength(5)
    for (const slide of slides) {
      expect(Array.from(slide.children).map((child) => child.className)).toEqual([
        'aw-slide-grid',
      ])
      const grid = slide.querySelector<HTMLElement>(':scope > .aw-slide-grid')!
      expect(Array.from(grid.children).map((child) => child.className)).toEqual([
        'aw-section-canvas',
        'aw-comment-rail',
      ])
    }
    expect(getSectionToolbar(container)).toHaveAccessibleName(/角色 控件/)
    expect(container.querySelectorAll('.aw-section-toolbar')).toHaveLength(1)
    expect(container.querySelector('.aw-slide-main')).toBeNull()
  })

  it('shows the empty state on sections without open issues', () => {
    const { container } = render(deck('roles'))
    const rail = getRail(container, 'roles')
    expect(rail.querySelector('.aw-comment-rail-empty')).toHaveTextContent('暂无待处理评论')
    expect(rail.querySelectorAll('.aw-comment-rail-item')).toHaveLength(0)
    expect(rail.querySelector('.aw-comment-rail-count')).toBeNull()
    expect(within(rail).getByRole('tab', { name: '待处理 (0)' })).toBeInTheDocument()
  })

  it('shows one real rail card per open issue, keyed by issue id, plus the count', () => {
    const { container } = render(deck('volumeMap'))
    const rail = getRail(container, 'volumeMap')
    const cards = Array.from(rail.querySelectorAll<HTMLElement>('.aw-marker-card-rail'))
    expect(cards.map((card) => card.dataset.issueId)).toEqual(['vm-1', 'vm-2'])
    expect(rail.querySelector('.aw-comment-rail-count')).toBeNull()
    expect(within(rail).getByRole('tab', { name: '待处理 (2)' })).toBeInTheDocument()
    expect(rail.querySelector('.aw-comment-rail-empty')).toBeNull()
    expect(rail.textContent).toContain('占位行不应渲染的描述')
    expect(rail.textContent).toContain('占位行不应渲染的建议')
  })
})

describe('SectionPanel', () => {
  it('keeps standalone controls without recreating the retired section titlebar', () => {
    const { container } = render(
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
        markerIssues={[]}
        markerIssueStates={{}}
      />,
    )

    expect(screen.queryByRole('button', { name: '折叠 storyFrame' })).not.toBeInTheDocument()
    expect(container.querySelector('.aw-section-header')).toBeNull()
    expect(container.querySelector('.aw-section-toolbar-fallback')).not.toBeNull()
    expect(screen.getByRole('toolbar', { name: /世界设定 控件/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /编辑 storyFrame/ })).toBeInTheDocument()
  })
})

describe('SectionDeck canvas scroll retention', () => {
  it('keeps the same .aw-section-canvas element and its scrollTop across section switches', () => {
    function CanvasHarness({
      activeSection,
      onSectionChange,
    }: {
      activeSection: EditableField
      onSectionChange: (field: EditableField) => void
    }) {
      return (
        <SectionDeck
          viewerMeta={VIEWER_META}
          activeSection={activeSection}
          onSectionChange={onSectionChange}
          sectionMeta={SECTION_META}
          renderSection={(field) => (
            <div className="aw-section-canvas" data-canvas-for={field}>
              <div style={{ height: 800 }}>{field} tall content</div>
            </div>
          )}
        />
      )
    }

    const onSectionChange = vi.fn()
    const { container, rerender } = render(
      <CanvasHarness activeSection="storyFrame" onSectionChange={onSectionChange} />,
    )
    const storyCanvas = container.querySelector<HTMLElement>(
      '.aw-section-canvas[data-canvas-for="storyFrame"]',
    )
    expect(storyCanvas).not.toBeNull()
    storyCanvas!.scrollTop = 137
    expect(storyCanvas!.scrollTop).toBe(137)

    rerender(<CanvasHarness activeSection="volumeMap" onSectionChange={onSectionChange} />)
    rerender(<CanvasHarness activeSection="storyFrame" onSectionChange={onSectionChange} />)

    const again = container.querySelector<HTMLElement>(
      '.aw-section-canvas[data-canvas-for="storyFrame"]',
    )
    expect(again).toBe(storyCanvas)
    expect(again!.isConnected).toBe(true)
    expect(again!.scrollTop).toBe(137)
  })
})

describe('SectionDeck generation gating', () => {
  const GENERATING_VIEWER = {
    ...VIEWER_META,
    status: 'generating' as const,
    score: null,
  }
  const GENERATING_META: Readonly<Record<EditableField, SectionDeckMeta>> = {
    storyFrame: { label: '世界设定', issueCount: 0, sectionStatus: 'complete' },
    volumeMap: { label: '卷纲', issueCount: 0, sectionStatus: 'partial' },
    roles: { label: '角色', issueCount: 0, sectionStatus: 'empty' },
    bookRules: { label: '规则', issueCount: 0, sectionStatus: 'empty' },
    pendingHooks: { label: '初始伏笔', issueCount: 0, sectionStatus: 'empty' },
  }

  function generatingDeck(
    activeSection: EditableField,
    onSectionChange = vi.fn(),
    viewerMeta: typeof GENERATING_VIEWER & { stalled?: boolean } = GENERATING_VIEWER,
  ) {
    return (
      <SectionDeck
        viewerMeta={viewerMeta}
        activeSection={activeSection}
        onSectionChange={onSectionChange}
        sectionMeta={GENERATING_META}
        renderSection={(field) => <div>{field}</div>}
      />
    )
  }

  it('marks the in-progress section with a local spinner and the pulse hook', () => {
    const { container } = render(generatingDeck('volumeMap'))
    const tab = screen.getByRole('tab', { name: '卷纲（生成中）' })
    expect(tab).toHaveClass('is-partial', 'is-generating')
    expect(tab.querySelector('.aw-spinner')).not.toBeNull()
    expect(tab).not.toBeDisabled()
    // The active section spinner is the local state signal. The header must
    // not duplicate it with an extra 「生成中」 pill.
    expect(container.querySelector('.aw-viewer-status-chip')).toBeNull()
  })

  it('makes future empty sections genuinely unavailable with an accessible explanation', async () => {
    const onChange = vi.fn()
    render(generatingDeck('volumeMap', onChange))

    for (const label of ['角色（尚未生成）', '规则（尚未生成）', '初始伏笔（尚未生成）']) {
      const tab = screen.getByRole('tab', { name: label })
      expect(tab).toBeDisabled()
      expect(tab).toHaveAttribute('aria-disabled', 'true')
      expect(tab).toHaveClass('is-unavailable')
      expect(tab).toHaveAttribute('tabindex', '-1')
    }

    await userEvent.click(screen.getByRole('tab', { name: '角色（尚未生成）' }))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps complete sections usable during generation', async () => {
    const onChange = vi.fn()
    render(generatingDeck('volumeMap', onChange))

    const done = screen.getByRole('tab', { name: '世界设定' })
    expect(done).not.toBeDisabled()
    expect(done).toHaveClass('is-complete')
    await userEvent.click(done)
    expect(onChange).toHaveBeenCalledWith('storyFrame')
  })

  it('disables the edge control whose target is not yet generated', () => {
    render(generatingDeck('volumeMap'))

    const next = screen.getByRole('button', { name: '下一节：角色（尚未生成）' })
    expect(next).toBeDisabled()
    expect(next).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('button', { name: '上一节：世界设定' })).not.toBeDisabled()
  })

  it('arrow navigation skips unavailable chips and never lands on them', async () => {
    render(generatingDeck('volumeMap'))
    const tabs = within(progressNav()).getAllByRole('tab')

    tabs[1]!.focus()
    expect(tabs[1]).toHaveFocus()

    // Every chip to the right is generation-gated — focus must not move.
    await userEvent.keyboard('{ArrowRight}')
    expect(tabs[1]).toHaveFocus()

    await userEvent.keyboard('{ArrowLeft}')
    expect(tabs[0]).toHaveFocus()
    expect(tabs[0]).toHaveAttribute('tabindex', '0')
  })

  it('stalled generation freezes the spinner/pulse but keeps future sections unavailable', () => {
    render(generatingDeck('volumeMap', vi.fn(), { ...GENERATING_VIEWER, stalled: true }))

    const tab = screen.getByRole('tab', { name: '卷纲' })
    expect(tab).toHaveClass('is-partial')
    expect(tab).not.toHaveClass('is-generating')
    expect(tab.querySelector('.aw-spinner')).toBeNull()
    expect(screen.getByRole('tab', { name: '角色（尚未生成）' })).toBeDisabled()
  })

  it('CSS contract: restrained pulse with a reduced-motion off-switch', () => {
    const css = readFileSync(
      join(
        dirname(fileURLToPath(import.meta.url)),
        '../../../styles/p1-additions.css',
      ),
      'utf8',
    )
    expect(css).toMatch(
      /\.aw-progress-step\.is-generating\s*\{[^}]*animation:\s*aw-step-gen-pulse/,
    )
    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.aw-progress-step\.is-generating\s*\{animation:\s*none\}/,
    )
    expect(css).toMatch(/\.aw-progress-step\.is-unavailable\s*\{[^}]*cursor:\s*not-allowed/)
  })
})

describe('generatingSectionStatus', () => {
  const FIELDS = ['storyFrame', 'volumeMap', 'roles'] as const

  it('projects the first incomplete section as partial and later ones as empty', () => {
    const progress = { storyFrame: 'complete' as const }
    expect(generatingSectionStatus('storyFrame', FIELDS, progress)).toBe('complete')
    expect(generatingSectionStatus('volumeMap', FIELDS, progress)).toBe('partial')
    expect(generatingSectionStatus('roles', FIELDS, progress)).toBe('empty')
  })

  it('treats missing progress as generation just starting', () => {
    expect(generatingSectionStatus('storyFrame', FIELDS, null)).toBe('partial')
    expect(generatingSectionStatus('volumeMap', FIELDS, null)).toBe('empty')
  })

  it('keeps every section complete when all are done', () => {
    const progress = {
      storyFrame: 'complete' as const,
      volumeMap: 'complete' as const,
      roles: 'complete' as const,
    }
    for (const field of FIELDS) {
      expect(generatingSectionStatus(field, FIELDS, progress)).toBe('complete')
    }
  })

  it('honours an explicit partial marker from the draft DTO', () => {
    const progress = {
      storyFrame: 'complete' as const,
      volumeMap: 'partial' as const,
    }
    expect(generatingSectionStatus('volumeMap', FIELDS, progress)).toBe('partial')
    expect(generatingSectionStatus('roles', FIELDS, progress)).toBe('empty')
  })
})

describe('SectionDeck run control slot', () => {
  it('mounts runControl in the deck-head .aw-viewer-state slot before the status chip', () => {
    const { container } = render(
      <SectionDeck
        viewerMeta={VIEWER_META}
        activeSection="roles"
        onSectionChange={vi.fn()}
        sectionMeta={SECTION_META}
        renderSection={() => null}
        runControl={<span data-testid="run-control-slot">rc</span>}
      />,
    )

    const slot = container.querySelector('.aw-deck-head .aw-viewer-state')
    expect(slot).not.toBeNull()
    expect(within(slot as HTMLElement).getByTestId('run-control-slot')).toBeInTheDocument()
    // The control precedes the draft status chip in the right slot.
    expect(slot!.firstElementChild).toHaveTextContent('rc')
    expect(slot!.querySelector('.aw-viewer-status-chip')).not.toBeNull()
  })

  it('renders the right slot without runControl (unchanged default)', () => {
    const { container } = render(
      <SectionDeck
        viewerMeta={VIEWER_META}
        activeSection="roles"
        onSectionChange={vi.fn()}
        sectionMeta={SECTION_META}
        renderSection={() => null}
      />,
    )
    const slot = container.querySelector('.aw-deck-head .aw-viewer-state')
    expect(slot!.firstElementChild).toHaveClass('aw-viewer-status-chip')
  })
})
