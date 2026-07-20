// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { CodexChangeProposal } from '@muses/writing-contracts'
import {
  CodexProposalNotificationProvider,
  useCodexProposalNotification,
} from './codex-proposal-notification-context.js'

function pendingProposal(
  id: string,
  status: 'pending' | 'conflict' | 'applied' = 'pending',
): CodexChangeProposal {
  return {
    id,
    bookId: 'book-1',
    intents: [
      {
        action: 'update',
        id: 'codex:character:lin',
        kind: 'character',
        expectedVersion: 1,
        baseVersion: 1,
        patch: {
          kind: 'character',
          ops: [{ op: 'set', field: 'data.currentLocation', value: '皇城' }],
        },
        evidence: {
          note: 'n',
          refs: ['r'],
          field: 'data.currentLocation',
          base: '山门',
          proposed: '皇城',
        },
        sourceChapter: 7,
      },
    ],
    rationale: `提案 ${id}`,
    status,
    fieldDeltas: [
      { field: 'data.currentLocation', base: '山门', proposed: '皇城', evidence: 'e' },
    ],
    createdAt: '2026-07-19T00:00:00.000Z',
    generatedBy: { agent: 'reconciler' },
  }
}

beforeEach(() => {
  cleanup()
  Object.defineProperty(window, 'muses', {
    value: {
      codex: {
        onChange: vi.fn().mockReturnValue(() => {}),
      },
      codexProposal: {
        list: vi.fn().mockResolvedValue([
          pendingProposal('p1', 'pending'),
          pendingProposal('p2', 'conflict'),
          pendingProposal('applied', 'applied'),
        ]),
        onChange: vi.fn().mockReturnValue(() => {}),
      },
    },
    writable: true,
    configurable: true,
  })
})

afterEach(() => {
  cleanup()
})

describe('CodexProposalNotificationProvider', () => {
  it('exposes only pending/conflict proposals for the current book', async () => {
    const { result } = renderHook(() => useCodexProposalNotification(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <CodexProposalNotificationProvider bookId="book-1">
          {children}
        </CodexProposalNotificationProvider>
      ),
    })
    await waitFor(() => expect(result.current.reviewableProposals).toHaveLength(2))
    expect(result.current.reviewableProposals.map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(window.muses?.codexProposal.list).toHaveBeenCalledWith({ bookId: 'book-1' })
  })

  it('refreshes on same-book onChange and drops stale book data on switch', async () => {
    let bookId: string | null = 'book-1'
    const { result, rerender } = renderHook(() => useCodexProposalNotification(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <CodexProposalNotificationProvider bookId={bookId}>
          {children}
        </CodexProposalNotificationProvider>
      ),
    })

    await waitFor(() => expect(result.current.reviewableProposals).toHaveLength(2))

    const onChange = window.muses!.codexProposal.onChange as ReturnType<typeof vi.fn>
    const cb = onChange.mock.calls[0]![0] as (payload: { bookId: string }) => void
    ;(window.muses!.codexProposal.list as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      pendingProposal('p3', 'pending'),
    ])
    await act(async () => {
      cb({ bookId: 'book-1' })
    })
    await waitFor(() => {
      expect(result.current.reviewableProposals.map((p) => p.id)).toEqual(['p3'])
    })

    ;(window.muses!.codexProposal.list as ReturnType<typeof vi.fn>).mockResolvedValue([])
    bookId = 'book-2'
    rerender()
    await waitFor(() => expect(result.current.bookId).toBe('book-2'))
    await waitFor(() => expect(result.current.reviewableProposals).toEqual([]))
  })

  it('codex.onChange proposal-pending refreshes; ordinary upsert does not; cleans up both subs', async () => {
    const proposalUnsub = vi.fn()
    const codexUnsub = vi.fn()
    let proposalCb: ((payload: { bookId: string }) => void) | null = null
    let codexCb: ((payload: { bookId: string; reason: string }) => void) | null = null

    vi.mocked(window.muses!.codexProposal.onChange).mockImplementation((cb) => {
      proposalCb = cb as (payload: { bookId: string }) => void
      return proposalUnsub
    })
    vi.mocked(window.muses!.codex.onChange).mockImplementation((cb) => {
      codexCb = cb as (payload: { bookId: string; reason: string }) => void
      return codexUnsub
    })

    const { unmount } = renderHook(() => useCodexProposalNotification(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <CodexProposalNotificationProvider bookId="book-1">
          {children}
        </CodexProposalNotificationProvider>
      ),
    })

    await waitFor(() => expect(proposalCb).not.toBeNull())
    await waitFor(() => expect(codexCb).not.toBeNull())
    await waitFor(() => expect(window.muses!.codexProposal.list).toHaveBeenCalled())

    vi.mocked(window.muses!.codexProposal.list).mockClear()
    ;(window.muses!.codexProposal.list as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      pendingProposal('p-pending', 'pending'),
    ])

    await act(async () => {
      codexCb?.({ bookId: 'book-1', reason: 'proposal-pending' })
    })
    await waitFor(() => {
      expect(window.muses!.codexProposal.list).toHaveBeenCalledWith({ bookId: 'book-1' })
    })

    vi.mocked(window.muses!.codexProposal.list).mockClear()
    await act(async () => {
      codexCb?.({ bookId: 'book-1', reason: 'upsert' })
    })
    expect(window.muses!.codexProposal.list).not.toHaveBeenCalled()

    await act(async () => {
      codexCb?.({ bookId: 'other', reason: 'proposal-pending' })
    })
    expect(window.muses!.codexProposal.list).not.toHaveBeenCalled()

    unmount()
    expect(proposalUnsub).toHaveBeenCalled()
    expect(codexUnsub).toHaveBeenCalled()
  })
})
