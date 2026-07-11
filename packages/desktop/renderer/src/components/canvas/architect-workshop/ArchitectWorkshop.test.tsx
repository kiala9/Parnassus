// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { useEffect, useState } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  BookBibleDraftIndex,
  BookBibleDraftEditableContent,
  BookBibleDraftWithDiff,
  EditableField,
  MarkerIssue,
  MarkerResult,
} from '../../../../../shared/ipc-contract'
import { ArchitectWorkshop } from './ArchitectWorkshop'
import { MarkerRevisionProvider, useMarkerRevision } from './MarkerRevisionContext'

import { SectionDeck, type SectionDeckMeta } from './SectionDeck'
import { SectionPanel } from './SectionPanel'

const originalMuses = window.muses

class MockIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null = null
  readonly rootMargin = ''
  readonly thresholds: ReadonlyArray<number> = []

  disconnect(): void {}
  observe(): void {}
  takeRecords(): IntersectionObserverEntry[] { return [] }
  unobserve(): void {}
}

function editableContent(storyFrame: string): BookBibleDraftEditableContent {
  return {
    storyFrame,
    volumeMap: 'Volume map',
    roles: 'Roles',
    bookRules: 'Rules',
    pendingHooks: 'Hooks',
  }
}

function makeAudit(totalScore = 85) {
  return {
    passed: true,
    totalScore,
    dimensions: [
      { name: '核心冲突', score: totalScore, feedback: 'OK' },
    ],
    overallFeedback: `audit ${totalScore}`,
  }
}

function makeDraft(): BookBibleDraftWithDiff {
  const revisionOne = editableContent('V1 story selected')
  const revisionTwo = editableContent('V2 story active')
  return {
    index: 1,
    status: 'audited',
    createdAt: '2026-06-15T00:00:00.000Z',
    activeRevision: 2,
    revisions: [
      {
        version: 1,
        label: '初稿',
        content: revisionOne,
        createdAt: '2026-06-15T00:00:00.000Z',
        source: 'architect',
        auditReport: makeAudit(70),
      },
      {
        version: 2,
        label: '修改版',
        content: revisionTwo,
        createdAt: '2026-06-15T00:01:00.000Z',
        source: 'manual',
        baseRevision: 1,
        auditReport: makeAudit(85),
      },
    ],
    architectOutput: revisionTwo,
    auditReport: makeAudit(85),
  }
}

const pendingHookIssue: MarkerIssue = {
  id: 'pending-hook-navigation-target',
  dimension: '核心冲突',
  severity: 'warn',
  section: 'pendingHooks',
  evidence: 'Hooks',
  description: 'T3 跨区伏笔定位',
  suggestion: '先切换到伏笔区再定位',
  anchor: {
    line: 1,
    charStart: 0,
    charEnd: 5,
    matchQuality: 'exact',
  },
}

const pendingHookMarkerResult: MarkerResult = {
  issues: [pendingHookIssue],
  runId: 'pending-hook-navigation-run',
  generatedAt: '2026-06-15T00:02:00.000Z',
  model: 'gpt-5.5',
  provider: 'test',
  promptRef: 'test-prompt',
  markerStatus: 'complete',
}

const pendingHookIssueStates = {
  [pendingHookIssue.id]: 'open',
} as const

function makeDraftWithPendingHookMarker(): BookBibleDraftWithDiff {
  const draft = makeDraft()
  const revisions = draft.revisions
  if (!revisions) throw new Error('Expected revision fixture')
  return {
    ...draft,
    revisions: revisions.map((revision) => (
      revision.version === 2
        ? {
            ...revision,
            markerResult: pendingHookMarkerResult,
          }
        : revision
    )),
    revisionStates: {
      2: {
        markerIssueStates: pendingHookIssueStates,
      },
    },
  }
}

function makeSecondDraft(): BookBibleDraftWithDiff {
  const revisionSeven = editableContent('Draft 2 revision 7')
  return {
    index: 2,
    status: 'audited',
    createdAt: '2026-06-15T00:03:00.000Z',
    activeRevision: 7,
    revisions: [
      {
        version: 7,
        label: '第七版',
        content: revisionSeven,
        createdAt: '2026-06-15T00:03:00.000Z',
        source: 'manual',
        auditReport: makeAudit(88),
      },
    ],
    architectOutput: revisionSeven,
    auditReport: makeAudit(88),
  }
}

const sameNonceContent = editableContent('Harness story frame')
const sameNonceSectionMeta: Readonly<Record<EditableField, SectionDeckMeta>> = {
  storyFrame: { label: '世界设定', issueCount: 0 },
  volumeMap: { label: '卷纲', issueCount: 0 },
  roles: { label: '角色', issueCount: 0 },
  bookRules: { label: '规则', issueCount: 0 },
  pendingHooks: { label: '初始伏笔', issueCount: 1 },
}
const noMarkerIssues: readonly MarkerIssue[] = []
const pendingHookIssues: readonly MarkerIssue[] = [pendingHookIssue]

function SameNonceNavigationHarness() {
  const [activeSection, setActiveSection] = useState<EditableField>('pendingHooks')
  const { state: markerState, dispatch: markerDispatch } = useMarkerRevision()

  useEffect(() => {
    markerDispatch({
      type: 'MARKERS_LOADED',
      draftIndex: 1,
      revision: 2,
      markerResult: pendingHookMarkerResult,
      issueStates: pendingHookIssueStates,
    })
  }, [markerDispatch])

  useEffect(() => {
    if (markerState.mode !== 'loaded' || markerState.scrollRequest !== null) return
    markerDispatch({ type: 'SCROLL_TO_ISSUE', issueId: pendingHookIssue.id })
  }, [markerDispatch, markerState])

  return (
    <>
      <button type="button" onClick={() => setActiveSection('storyFrame')}>
        Show storyFrame
      </button>
      <button type="button" onClick={() => setActiveSection('pendingHooks')}>
        Show pendingHooks
      </button>
      <SectionDeck
        viewerMeta={{
          draftIndex: 4,
          revision: 3,
          characterCount: 1842,
          status: 'manual-edit',
          score: 72,
        }}
        activeSection={activeSection}
        onSectionChange={setActiveSection}
        sectionMeta={sameNonceSectionMeta}
        renderSection={(field) => (
          <SectionPanel
            field={field}
            value={sameNonceContent[field]}
            isActive={field === activeSection}
            isEditing={false}
            editValue={null}
            onEditChange={vi.fn()}
            onToggleEdit={vi.fn()}
            collapsed={false}
            onToggleCollapse={vi.fn()}
            collapsible={false}
            disabled={false}
            markerIssues={field === 'pendingHooks' ? pendingHookIssues : noMarkerIssues}
            markerIssueStates={pendingHookIssueStates}
          />
        )}
      />
    </>
  )
}

function makeDraftIndex(): BookBibleDraftIndex {
  return {
    finalIndex: null,
    nextIndex: 2,
    drafts: [
      {
        index: 1,
        status: 'audited',
        createdAt: '2026-06-15T00:00:00.000Z',
        auditPassed: true,
        auditTotalScore: 85,
        activeRevision: 2,
        revisionCount: 2,
      },
    ],
  }
}

function makeTwoDraftIndex(): BookBibleDraftIndex {
  return {
    finalIndex: null,
    nextIndex: 3,
    drafts: [
      makeDraftIndex().drafts[0]!,
      {
        index: 2,
        status: 'audited',
        createdAt: '2026-06-15T00:03:00.000Z',
        auditPassed: true,
        auditTotalScore: 88,
        activeRevision: 7,
        revisionCount: 1,
      },
    ],
  }
}

function unsubscribe(): void {}

function installMusesMocks(draft: BookBibleDraftWithDiff) {
  window.muses = {
    pipeline: {
      listBookBibleDrafts: vi.fn(async () => makeDraftIndex()),
      readBookBibleDraft: vi.fn(async () => draft),
      readWorkingSidecar: vi.fn(async () => null),
      streamArchitectCycle: vi.fn(),
      resumeArchitect: vi.fn(),
      discardGeneratingDraft: vi.fn(),
      saveManualBookBibleEdit: vi.fn(),
      requestRevisionReaudit: vi.fn(),
      reauditDraft: vi.fn(),
      setBookBibleFinal: vi.fn(),
      discardWorkingSidecar: vi.fn(),
      runBookBibleMarker: vi.fn(),
      startBookBibleRevisionStream: vi.fn(),
      startBookBibleBatchRevision: vi.fn(),
      stopBookBibleRevisionStream: vi.fn(),
      acceptBookBibleRevision: vi.fn(),
    },
    events: {
      onRunEnded: vi.fn(() => unsubscribe),
      onBookBibleDraftCreated: vi.fn(() => unsubscribe),
      onBookBibleSectionCompleted: vi.fn(() => unsubscribe),
      onBookBibleRevisionDelta: vi.fn(() => unsubscribe),
      onBookBibleRevisionDone: vi.fn(() => unsubscribe),
      onBookBibleDraftAudited: vi.fn(() => unsubscribe),
      onBookBibleFinalSet: vi.fn(() => unsubscribe),
      onBookBibleDraftDeleted: vi.fn(() => unsubscribe),
      onBookBibleMarkerUpdated: vi.fn(() => unsubscribe),
    },
  } as unknown as Window['muses']
}

async function flushEffects(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  window.IntersectionObserver = MockIntersectionObserver
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  window.muses = originalMuses
  vi.restoreAllMocks()
})

describe('ArchitectWorkshop revision switching', () => {
  it('keeps the selected same-draft revision after sync effects settle', async () => {
    installMusesMocks(makeDraft())

    render(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
      />,
    )

    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('tab', { name: /草稿 1/ }))
    const drawer = await screen.findByLabelText('当前稿子版本')
    await userEvent.click(within(drawer).getByRole('option', { name: /v1/ }))
    await flushEffects()

    await waitFor(() => {
      expect(screen.getByText('V1 story selected')).toBeInTheDocument()
      expect(screen.queryByText('V2 story active')).not.toBeInTheDocument()
    })
  })

  it('does not leak the previous draft revision while a cold selection resolves', async () => {
    const draftOne = makeDraft()
    const draftTwo = makeSecondDraft()
    let resolveDraftOne: ((draft: BookBibleDraftWithDiff) => void) | null = null
    const delayedDraftOne = new Promise<BookBibleDraftWithDiff>((resolve) => {
      resolveDraftOne = resolve
    })
    installMusesMocks(draftTwo)
    const pipeline = window.muses?.pipeline
    if (!pipeline) throw new Error('Missing pipeline mock')
    vi.mocked(pipeline.listBookBibleDrafts).mockResolvedValue(makeTwoDraftIndex())
    vi.mocked(pipeline.readBookBibleDraft).mockImplementation(async (_bookId, index) => (
      index === 2 ? draftTwo : delayedDraftOne
    ))

    const { container } = render(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    )
    await within(container).findByText('Draft 2 revision 7')
    expect(within(container).getByText('v7 · 当前', { exact: true })).toBeInTheDocument()
    const viewerHeader = container.querySelector<HTMLElement>('.aw-deck-head')!
    expect(within(viewerHeader).getByText('2')).toHaveClass('aw-viewer-number')
    expect(within(viewerHeader).getByText(/v7 · \d+ 字/)).toBeInTheDocument()

    fireEvent.click(within(container).getByRole('tab', { name: '草稿 1' }))
    const draftOneCard = container.querySelector<HTMLElement>('.aw-draft-card[data-index="1"]')!
    await waitFor(() => expect(draftOneCard).toHaveClass('is-active'))
    expect(within(viewerHeader).getByText('2')).toHaveClass('aw-viewer-number')
    expect(within(viewerHeader).queryByText(/v2 · \d+ 字/)).not.toBeInTheDocument()

    expect(within(draftOneCard).getByText('v2 · 当前', { exact: true })).toBeInTheDocument()
    expect(within(draftOneCard).queryByText('v7 · 当前', { exact: true })).not.toBeInTheDocument()
    const loadingDrawer = within(draftOneCard).getByLabelText('当前稿子版本')
    expect(loadingDrawer).toHaveAttribute('aria-busy', 'true')
    expect(within(loadingDrawer).queryAllByRole('option')).toHaveLength(0)

    await act(async () => {
      resolveDraftOne?.(draftOne)
      await delayedDraftOne
    })
    await waitFor(() => {
      expect(within(draftOneCard).getByLabelText('当前稿子版本')).toHaveAttribute('aria-busy', 'false')
      expect(within(draftOneCard).getByRole('option', { name: /v2.*修改版/ })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      expect(within(viewerHeader).getByText('1')).toHaveClass('aw-viewer-number')
      expect(within(viewerHeader).getByText('v2 · 40 字')).toBeInTheDocument()
      expect(within(viewerHeader).getByText('85')).toHaveClass('aw-viewer-score')
    })
  })
})

describe('ArchitectWorkshop section deck (T2 soul)', () => {
  it('keeps five comment rails mounted after rail construction moves into SectionPanel', async () => {
    installMusesMocks(makeDraft())
    const { container } = render(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    )
    await within(container).findByText('V2 story active')
    expect(container.querySelectorAll('.aw-comment-rail')).toHaveLength(5)
  })

  it('section switch keeps all five panels mounted (DOM node identity preserved)', async () => {
    installMusesMocks(makeDraft())
    const { container } = render(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    )
    await within(container).findByText('V2 story active')

    expect(container.querySelectorAll('.aw-section')).toHaveLength(5)
    const storyFrameNode = container.querySelector(
      'article.aw-section-slide.aw-section[data-section="storyFrame"]',
    )
    expect(storyFrameNode).toBeTruthy()

    const progress = within(container).getByRole('tablist', { name: /正文五节|节导航|section/i })
    await userEvent.click(within(progress).getByRole('tab', { name: /角色/ }))
    await userEvent.click(within(progress).getByRole('tab', { name: /世界设定/ }))

    expect(container.querySelectorAll('.aw-section')).toHaveLength(5)
    expect(
      container.querySelector('article.aw-section-slide.aw-section[data-section="storyFrame"]'),
    ).toBe(storyFrameNode)
  })

  it('switching away moves focus out of the now-inert slide', async () => {
    installMusesMocks(makeDraft())
    const { container } = render(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    )
    await within(container).findByText('V2 story active')

    const storySlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="storyFrame"]',
    )
    if (!storySlide) throw new Error('Missing storyFrame slide')
    // Read mode has no textbox; focus an interactive control inside the slide
    // (same inert-escape guarantee as plan §T2 soul test).
    const focusable = within(storySlide).getByRole('button', { name: /编辑 storyFrame/ })
    focusable.focus()
    expect(storySlide.contains(document.activeElement)).toBe(true)

    const progress = within(container).getByRole('tablist', { name: /正文五节|节导航|section/i })
    await userEvent.click(within(progress).getByRole('tab', { name: /角色/ }))

    await waitFor(() => {
      expect(storySlide).toHaveAttribute('inert')
      expect(document.activeElement!.closest('[inert]')).toBeNull()
    })
  })
})

describe('ArchitectWorkshop audit navigation', () => {
  it('activates the issue section before scrolling to its annotation', async () => {
    installMusesMocks(makeDraftWithPendingHookMarker())

    const { container } = render(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
      />,
    )

    await within(container).findByText('V2 story active')
    await userEvent.click(await within(container).findByRole('button', { name: /核心冲突/ }))
    const issueCard = await within(container).findByRole('button', { name: /T3 跨区伏笔定位/ })
    const pendingHooksSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="pendingHooks"]',
    )
    if (!pendingHooksSlide) throw new Error('Missing pendingHooks slide')
    expect(pendingHooksSlide).toHaveAttribute('inert')

    const calls: boolean[] = []
    const scrollSpy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(
      function (this: Element) {
        calls.push(this.closest('.aw-section-slide')?.hasAttribute('inert') ?? true)
      },
    )

    await userEvent.click(issueCard)

    await waitFor(() => {
      expect(pendingHooksSlide).not.toHaveAttribute('inert')
      expect(scrollSpy).toHaveBeenCalled()
    })
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every((wasInert) => !wasInert)).toBe(true)
  })

  it('does not scroll the same request again when its section becomes active again', async () => {
    const scrollSpy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
    const { container } = render(
      <MarkerRevisionProvider>
        <SameNonceNavigationHarness />
      </MarkerRevisionProvider>,
    )

    const pendingHooksSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="pendingHooks"]',
    )
    const storyFrameSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="storyFrame"]',
    )
    if (!pendingHooksSlide || !storyFrameSlide) throw new Error('Missing harness slide')

    await waitFor(() => {
      expect(pendingHooksSlide).not.toHaveAttribute('inert')
      expect(scrollSpy).toHaveBeenCalled()
    })
    const servedCallCount = scrollSpy.mock.calls.length

    await userEvent.click(within(container).getByRole('button', { name: 'Show storyFrame' }))
    await waitFor(() => expect(storyFrameSlide).not.toHaveAttribute('inert'))

    await userEvent.click(within(container).getByRole('button', { name: 'Show pendingHooks' }))
    await waitFor(() => expect(pendingHooksSlide).not.toHaveAttribute('inert'))
    await flushEffects()

    expect(scrollSpy).toHaveBeenCalledTimes(servedCallCount)
  })
})
