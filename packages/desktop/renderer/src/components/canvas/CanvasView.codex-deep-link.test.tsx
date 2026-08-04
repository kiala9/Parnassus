// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { bookState, runWorkshopDirtyGuardMock, lastClearRef } = vi.hoisted(() => ({
  bookState: {
    path: 'C:/books/test',
    bookId: 'book-1',
    bookTitle: 'Test Book',
    genre: 'fantasy',
    platform: 'test',
    targetChapters: 120,
    chapterWordCount: 2000,
    lastOpenedAt: '2026-05-28T00:00:00.000Z',
    currentChapter: 7,
    currentPhase: 'idle' as const,
    totalChapters: 7,
    hasBookBible: true,
  },
  runWorkshopDirtyGuardMock: vi.fn(async () => true),
  lastClearRef: {
    current: null as null | ((cleared: { proposalId: string; token: number }) => void),
  },
}))

vi.mock('../../hooks/useFoundationWeakLinksTab', () => ({
  useFoundationWeakLinksTab: () => ({
    tab: null,
    active: false,
    hostElement: null,
    openTab: vi.fn(),
    activate: vi.fn(),
    deactivate: vi.fn(),
    closeTab: vi.fn(),
    registerHost: vi.fn(),
  }),
}))

vi.mock('../../hooks/use-book', () => ({
  useBook: () => ({ current: bookState }),
}))

vi.mock('../../hooks/use-session', () => ({
  useSession: () => ({
    session: null,
    messageGroups: new Map(),
    sending: false,
    error: null,
    appendMessage: vi.fn(),
    clearMessages: vi.fn(),
    clearError: vi.fn(),
    regenerate: vi.fn(),
    rewindTo: vi.fn(),
    editAndResend: vi.fn(),
    setActiveVersion: vi.fn(),
  }),
}))

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({
    profiles: [{ id: 'p', isEnabled: true, models: [] }],
    loading: false,
    error: null,
    hasActive: true,
  }),
}))

vi.mock('./outline-workshop/workshop-dirty-registry.js', () => ({
  runWorkshopDirtyGuard: () => runWorkshopDirtyGuardMock(),
  registerWorkshopDirtyGuard: vi.fn(() => vi.fn()),
}))

vi.mock('./outline-workshop/CodexScreen', () => ({
  CodexScreen: ({
    bookTitle,
    bookId,
    requestedProposalId,
    requestedProposalToken,
    onClearRequestedProposal,
  }: {
    bookTitle: string
    bookId: string
    requestedProposalId?: string | null
    requestedProposalToken?: number | null
    onClearRequestedProposal?: (cleared: { proposalId: string; token: number }) => void
  }) => {
    lastClearRef.current = onClearRequestedProposal ?? null
    return (
      <section
        aria-label="Codex manager"
        data-book={bookId}
        data-requested={requestedProposalId ?? ''}
        data-token={requestedProposalToken == null ? '' : String(requestedProposalToken)}
      >
        {bookTitle}
      </section>
    )
  },
}))

vi.mock('./notifications/use-notification-feed.js', () => ({
  useNotificationFeed: () => ({
    items: [],
    unreadCount: 0,
    actionContext: {},
    message: null,
    setMessage: vi.fn(),
    onActionError: vi.fn(),
  }),
}))

vi.mock('./architect-workshop', () => ({
  ArchitectWorkshop: () => null,
}))

vi.mock('./outline-workshop/WorkshopScreen', () => ({
  WorkshopScreen: () => <section aria-label="Outline workshop">workshop</section>,
}))

import { CanvasView } from './CanvasView.js'

const baseProps = {
  activeSessionId: null as string | null,
  onToggleRightSidebar: vi.fn(),
  isRightSidebarVisible: true,
  onTogglePipeline: vi.fn(),
  isPipelineOpen: false,
  isRoutingOpen: false,
  onToggleRouting: vi.fn(),
  onBeginChapter: vi.fn(),
  runInFlight: false,
  onOpenBookPicker: vi.fn(),
  onOpenNewBookWizard: vi.fn(),
  onOpenSettings: vi.fn(),
  noActiveSessionProps: {
    scope: { kind: 'book' as const, bookId: 'book-1' },
    refs: [],
    onOpenSession: vi.fn(),
    onNewSession: vi.fn(),
  },
  onAdopt: vi.fn(),
  outlineWorkshopOpen: false,
  onOpenOutlineWorkshop: vi.fn(),
  onCloseOutlineWorkshop: vi.fn(),
}

beforeEach(() => {
  bookState.bookId = 'book-1'
  bookState.bookTitle = 'Test Book'
  runWorkshopDirtyGuardMock.mockReset()
  runWorkshopDirtyGuardMock.mockResolvedValue(true)
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('CanvasView codex proposal deep-link', () => {
  it('parnassus:open-codex-proposal opens Codex with requested proposal id for current book', async () => {
    render(<CanvasView {...baseProps} />)
    expect(screen.queryByLabelText('Codex manager')).not.toBeInTheDocument()

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('parnassus:open-codex-proposal', {
          detail: { proposalId: 'cp-42', bookId: 'book-1' },
        }),
      )
    })

    const codex = await screen.findByLabelText('Codex manager')
    expect(codex).toHaveAttribute('data-requested', 'cp-42')
    expect(codex).toHaveAttribute('data-book', 'book-1')
    expect(runWorkshopDirtyGuardMock).toHaveBeenCalled()
  })

  it('ignores deep-link for a different bookId', async () => {
    render(<CanvasView {...baseProps} />)
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('parnassus:open-codex-proposal', {
          detail: { proposalId: 'cp-x', bookId: 'book-other' },
        }),
      )
    })
    expect(screen.queryByLabelText('Codex manager')).not.toBeInTheDocument()
    expect(runWorkshopDirtyGuardMock).not.toHaveBeenCalled()
  })

  it('declined workshop dirty guard does not unmount workshop / open codex', async () => {
    runWorkshopDirtyGuardMock.mockResolvedValue(false)
    render(<CanvasView {...baseProps} outlineWorkshopOpen />)
    expect(screen.getByLabelText('Outline workshop')).toBeInTheDocument()

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('parnassus:open-codex-proposal', {
          detail: { proposalId: 'cp-42', bookId: 'book-1' },
        }),
      )
    })

    expect(runWorkshopDirtyGuardMock).toHaveBeenCalled()
    expect(screen.getByLabelText('Outline workshop')).toBeInTheDocument()
    expect(screen.queryByLabelText('Codex manager')).not.toBeInTheDocument()
  })

  it('book switch clears request so reopen has no residual for the new book', async () => {
    const { rerender } = render(<CanvasView {...baseProps} />)
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('parnassus:open-codex-proposal', {
          detail: { proposalId: 'cp-stay', bookId: 'book-1' },
        }),
      )
    })
    expect(await screen.findByLabelText('Codex manager')).toHaveAttribute(
      'data-requested',
      'cp-stay',
    )

    bookState.bookId = 'book-2'
    bookState.bookTitle = 'Other Book'
    rerender(<CanvasView {...baseProps} />)

    await waitFor(() => {
      expect(screen.queryByLabelText('Codex manager')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByTitle('管理秘典'))
    const codex = await screen.findByLabelText('Codex manager')
    expect(codex).toHaveAttribute('data-book', 'book-2')
    expect(codex).toHaveAttribute('data-requested', '')
  })

  it('book-scoped request is not passed across books during switch race', async () => {
    const { rerender } = render(<CanvasView {...baseProps} />)
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('parnassus:open-codex-proposal', {
          detail: { proposalId: 'cp-old', bookId: 'book-1' },
        }),
      )
    })
    expect(await screen.findByLabelText('Codex manager')).toHaveAttribute(
      'data-requested',
      'cp-old',
    )

    // Switch book while a stale event for book-1 could still be in flight —
    // render must not hand cp-old to book-2's CodexScreen.
    bookState.bookId = 'book-2'
    bookState.bookTitle = 'Other Book'
    rerender(<CanvasView {...baseProps} />)
    await waitFor(() => {
      expect(screen.queryByLabelText('Codex manager')).not.toBeInTheDocument()
    })

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('parnassus:open-codex-proposal', {
          detail: { proposalId: 'cp-old', bookId: 'book-1' },
        }),
      )
    })
    expect(screen.queryByLabelText('Codex manager')).not.toBeInTheDocument()
  })

  it('A then B out-of-order: only latest token may set after dirty-guard await', async () => {
    const resolvers: Array<(value: boolean) => void> = []
    runWorkshopDirtyGuardMock.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolvers.push(resolve)
        }),
    )

    render(<CanvasView {...baseProps} />)

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('parnassus:open-codex-proposal', {
          detail: { proposalId: 'cp-A', bookId: 'book-1' },
        }),
      )
    })
    await waitFor(() => expect(resolvers).toHaveLength(1))

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('parnassus:open-codex-proposal', {
          detail: { proposalId: 'cp-B', bookId: 'book-1' },
        }),
      )
    })
    await waitFor(() => expect(resolvers).toHaveLength(2))

    await act(async () => {
      resolvers[0]!(true)
    })
    // Stale A must not win.
    expect(screen.queryByLabelText('Codex manager')).not.toBeInTheDocument()

    await act(async () => {
      resolvers[1]!(true)
    })
    const codex = await screen.findByLabelText('Codex manager')
    expect(codex).toHaveAttribute('data-requested', 'cp-B')
    expect(Number(codex.getAttribute('data-token'))).toBeGreaterThan(1)
  })

  it('stale clear of A does not wipe current B request identity', async () => {
    lastClearRef.current = null
    render(<CanvasView {...baseProps} />)

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('parnassus:open-codex-proposal', {
          detail: { proposalId: 'cp-A', bookId: 'book-1' },
        }),
      )
    })
    const codexA = await screen.findByLabelText('Codex manager')
    expect(codexA).toHaveAttribute('data-requested', 'cp-A')
    const tokenA = Number(codexA.getAttribute('data-token'))

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('parnassus:open-codex-proposal', {
          detail: { proposalId: 'cp-B', bookId: 'book-1' },
        }),
      )
    })
    const codexB = await screen.findByLabelText('Codex manager')
    expect(codexB).toHaveAttribute('data-requested', 'cp-B')
    const tokenB = Number(codexB.getAttribute('data-token'))
    expect(tokenB).toBeGreaterThan(tokenA)

    await act(async () => {
      lastClearRef.current?.({ proposalId: 'cp-A', token: tokenA })
    })

    const still = await screen.findByLabelText('Codex manager')
    expect(still).toHaveAttribute('data-requested', 'cp-B')
    expect(still).toHaveAttribute('data-token', String(tokenB))
  })
})
