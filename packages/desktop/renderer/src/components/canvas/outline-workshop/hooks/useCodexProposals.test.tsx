// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { CodexChangeProposal } from '@muses/writing-contracts'
import type { CodexProposalReviewDetail } from '../../../../../../shared/ipc-contract.js'
import { proposalRailLabel, useCodexProposals } from './useCodexProposals.js'

function pendingProposal(id: string): CodexChangeProposal {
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
        evidence: { note: 'n', refs: ['r'], field: 'data.currentLocation', base: '山门', proposed: '皇城' },
        sourceChapter: 7,
      },
    ],
    status: 'pending',
    fieldDeltas: [
      { field: 'data.currentLocation', base: '山门', proposed: '皇城', evidence: 'e' },
    ],
    createdAt: '2026-07-19T00:00:00.000Z',
    generatedBy: { agent: 'reconciler' },
  }
}

const detail: CodexProposalReviewDetail = {
  proposal: pendingProposal('p1'),
  rows: [
    {
      intentIndex: 0,
      field: 'data.currentLocation',
      base: '山门',
      current: '山门',
      proposed: '皇城',
      evidence: '章末',
      outcome: 'apply',
    },
  ],
  conflicts: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(window, 'muses', {
    value: {
      codex: {
        onChange: vi.fn().mockReturnValue(() => {}),
      },
      codexProposal: {
        list: vi.fn().mockResolvedValue([pendingProposal('p1'), {
          ...pendingProposal('applied'),
          status: 'applied',
        }]),
        read: vi.fn().mockResolvedValue(detail),
        accept: vi.fn().mockResolvedValue({
          outcome: 'applied',
          proposal: { ...pendingProposal('p1'), status: 'applied' },
          changedIds: ['codex:character:lin'],
          rows: detail.rows,
          conflicts: [],
        }),
        acceptEdited: vi.fn().mockResolvedValue({
          outcome: 'applied',
          proposal: { ...pendingProposal('p1'), status: 'applied' },
          changedIds: ['codex:character:lin'],
          rows: detail.rows,
          conflicts: [],
        }),
        reject: vi.fn().mockResolvedValue({
          outcome: 'noop',
          proposal: { ...pendingProposal('p1'), status: 'rejected' },
          changedIds: [],
          rows: detail.rows,
          conflicts: [],
        }),
        onChange: vi.fn().mockReturnValue(() => {}),
      },
    },
    writable: true,
    configurable: true,
  })
})

describe('useCodexProposals', () => {
  it('lists only pending/conflict proposals and tracks pendingCount', async () => {
    const { result } = renderHook(() => useCodexProposals('book-1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.proposals.map((item) => item.id)).toEqual(['p1'])
    expect(result.current.pendingCount).toBe(1)
  })

  it('select loads review detail', async () => {
    const { result } = renderHook(() => useCodexProposals('book-1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.select('p1')
    })
    expect(window.muses?.codexProposal.read).toHaveBeenCalledWith({
      bookId: 'book-1',
      proposalId: 'p1',
    })
    expect(result.current.detail?.rows[0]?.proposed).toBe('皇城')
  })

  it('accept / acceptEdited / reject invoke channels then reload', async () => {
    const { result } = renderHook(() => useCodexProposals('book-1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.select('p1')
    })

    await act(async () => {
      await result.current.accept()
    })
    expect(window.muses?.codexProposal.accept).toHaveBeenCalledWith({
      bookId: 'book-1',
      proposalId: 'p1',
    })

    await act(async () => {
      await result.current.select('p1')
      await result.current.acceptEdited([
        {
          intentIndex: 0,
          field: 'data.currentLocation',
          edit: { kind: 'set', value: '北境' },
        },
      ])
    })
    expect(window.muses?.codexProposal.acceptEdited).toHaveBeenCalledWith({
      bookId: 'book-1',
      proposalId: 'p1',
      edits: [
        {
          intentIndex: 0,
          field: 'data.currentLocation',
          edit: { kind: 'set', value: '北境' },
        },
      ],
    })

    await act(async () => {
      await result.current.select('p1')
      await result.current.reject('no')
    })
    expect(window.muses?.codexProposal.reject).toHaveBeenCalledWith({
      bookId: 'book-1',
      proposalId: 'p1',
      reason: 'no',
    })
    expect(window.muses?.codexProposal.list).toHaveBeenCalled()
  })

  it('subscribes onChange and refreshes for same book', async () => {
    const { result } = renderHook(() => useCodexProposals('book-1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    const onChange = window.muses?.codexProposal.onChange as ReturnType<typeof vi.fn>
    expect(onChange).toHaveBeenCalled()
    const cb = onChange.mock.calls[0]![0] as (payload: { bookId: string }) => void
    ;(window.muses!.codexProposal.list as ReturnType<typeof vi.fn>).mockClear()
    await act(async () => {
      cb({ bookId: 'book-1' })
    })
    await waitFor(() => {
      expect(window.muses?.codexProposal.list).toHaveBeenCalled()
    })
    expect(result.current.pendingCount).toBe(1)
  })

  it('ignores stale read(A) after select(B) — never shows A or clears B busy early', async () => {
    type Deferred<T> = {
      promise: Promise<T>
      resolve: (value: T) => void
    }
    function deferred<T>(): Deferred<T> {
      let resolve!: (value: T) => void
      const promise = new Promise<T>((res) => {
        resolve = res
      })
      return { promise, resolve }
    }

    const detailA: CodexProposalReviewDetail = {
      ...detail,
      proposal: pendingProposal('pA'),
      rows: [{ ...detail.rows[0]!, proposed: 'A城' }],
    }
    const detailB: CodexProposalReviewDetail = {
      ...detail,
      proposal: pendingProposal('pB'),
      rows: [{ ...detail.rows[0]!, proposed: 'B城' }],
    }

    const readA = deferred<CodexProposalReviewDetail>()
    const readB = deferred<CodexProposalReviewDetail>()
    let readCalls = 0
    ;(window.muses!.codexProposal.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      pendingProposal('pA'),
      pendingProposal('pB'),
    ])
    ;(window.muses!.codexProposal.read as ReturnType<typeof vi.fn>).mockImplementation(
      async ({ proposalId }: { proposalId: string }) => {
        readCalls += 1
        if (proposalId === 'pA') return readA.promise
        if (proposalId === 'pB') return readB.promise
        throw new Error(`unexpected ${proposalId}`)
      },
    )

    const { result } = renderHook(() => useCodexProposals('book-1'))
    await waitFor(() => expect(result.current.loading).toBe(false))

    let selectADone = false
    let selectBDone = false
    await act(async () => {
      void result.current.select('pA').then(() => {
        selectADone = true
      })
    })
    expect(result.current.busy).toBe(true)
    expect(result.current.detail).toBeNull()
    expect(result.current.selectedId).toBe('pA')

    await act(async () => {
      void result.current.select('pB').then(() => {
        selectBDone = true
      })
    })
    expect(result.current.selectedId).toBe('pB')
    expect(result.current.detail).toBeNull()
    expect(result.current.busy).toBe(true)

    await act(async () => {
      readA.resolve(detailA)
      await Promise.resolve()
    })
    expect(selectADone).toBe(true)
    // Stale A must not win detail or clear busy.
    expect(result.current.detail).toBeNull()
    expect(result.current.busy).toBe(true)
    expect(result.current.selectedId).toBe('pB')

    await act(async () => {
      readB.resolve(detailB)
      await Promise.resolve()
    })
    await waitFor(() => expect(result.current.detail?.proposal.id).toBe('pB'))
    expect(selectBDone).toBe(true)
    expect(result.current.detail?.rows[0]?.proposed).toBe('B城')
    expect(result.current.busy).toBe(false)
    expect(readCalls).toBe(2)
  })

  it('acceptEdited conflict keeps prev.rows (does not rebase proposed onto draft)', async () => {
    const originalRows = detail.rows
    const conflictResult = {
      outcome: 'conflict' as const,
      proposal: { ...pendingProposal('p1'), status: 'conflict' as const },
      changedIds: [],
      // Server may echo author edits as the new proposed — must NOT replace UI rows.
      rows: [
        {
          intentIndex: 0,
          field: 'data.currentLocation',
          base: '山门',
          current: '边关',
          proposed: '北境',
          evidence: '章末',
          outcome: 'conflict' as const,
        },
      ],
      conflicts: [
        {
          intentIndex: 0,
          field: 'data.currentLocation',
          reason: 'divergent',
          base: '山门',
          current: '边关',
          proposed: '北境',
        },
      ],
    }
    ;(window.muses!.codexProposal.acceptEdited as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(conflictResult)
    ;(window.muses!.codexProposal.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      { ...pendingProposal('p1'), status: 'conflict' },
    ])

    const { result } = renderHook(() => useCodexProposals('book-1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.select('p1')
    })
    expect(result.current.detail?.rows[0]?.proposed).toBe('皇城')

    await act(async () => {
      const returned = await result.current.acceptEdited([
        {
          intentIndex: 0,
          field: 'data.currentLocation',
          edit: { kind: 'set', value: '北境' },
        },
      ])
      expect(returned?.outcome).toBe('conflict')
    })
    expect(result.current.selectedId).toBe('p1')
    expect(result.current.detail?.proposal.status).toBe('conflict')
    expect(result.current.detail?.conflicts).toHaveLength(1)
    expect(result.current.detail?.rows).toEqual(originalRows)
    expect(result.current.detail?.rows[0]?.proposed).toBe('皇城')
    expect(result.current.busy).toBe(false)
  })

  it('successful accept clears selection and busy after reload removes proposal', async () => {
    const { result } = renderHook(() => useCodexProposals('book-1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.select('p1')
    })
    expect(result.current.selectedId).toBe('p1')
    expect(result.current.busy).toBe(false)

    ;(window.muses!.codexProposal.list as ReturnType<typeof vi.fn>).mockResolvedValue([])
    await act(async () => {
      const returned = await result.current.accept()
      expect(returned?.outcome).toBe('applied')
    })
    expect(result.current.selectedId).toBeNull()
    expect(result.current.detail).toBeNull()
    expect(result.current.busy).toBe(false)
    expect(result.current.proposals).toEqual([])
  })

  it('external status change keeps selected detail (does not wipe drafts baseline)', async () => {
    const { result } = renderHook(() => useCodexProposals('book-1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.select('p1')
    })
    expect(result.current.detail?.proposal.status).toBe('pending')

    const appliedDetail: CodexProposalReviewDetail = {
      ...detail,
      proposal: { ...pendingProposal('p1'), status: 'applied' },
    }
    ;(window.muses!.codexProposal.list as ReturnType<typeof vi.fn>).mockResolvedValue([])
    ;(window.muses!.codexProposal.read as ReturnType<typeof vi.fn>).mockResolvedValue(appliedDetail)

    await act(async () => {
      await result.current.reload()
    })
    expect(result.current.selectedId).toBe('p1')
    expect(result.current.detail?.proposal.id).toBe('p1')
    expect(result.current.detail?.proposal.status).toBe('applied')
    expect(result.current.proposals).toEqual([])
  })

  it('stale reload read(A) after select(B) cannot overwrite B detail', async () => {
    type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
    function deferred<T>(): Deferred<T> {
      let resolve!: (value: T) => void
      const promise = new Promise<T>((res) => {
        resolve = res
      })
      return { promise, resolve }
    }

    const detailA: CodexProposalReviewDetail = {
      ...detail,
      proposal: pendingProposal('pA'),
      rows: [{ ...detail.rows[0]!, proposed: 'A城' }],
    }
    const detailB: CodexProposalReviewDetail = {
      ...detail,
      proposal: pendingProposal('pB'),
      rows: [{ ...detail.rows[0]!, proposed: 'B城' }],
    }
    const readASlow = deferred<CodexProposalReviewDetail>()

    ;(window.muses!.codexProposal.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      pendingProposal('pA'),
      pendingProposal('pB'),
    ])
    let readACalls = 0
    ;(window.muses!.codexProposal.read as ReturnType<typeof vi.fn>).mockImplementation(
      async ({ proposalId }: { proposalId: string }) => {
        if (proposalId === 'pA') {
          readACalls += 1
          // First read (select) resolves immediately; reload's re-read is slow.
          if (readACalls === 1) return detailA
          return readASlow.promise
        }
        if (proposalId === 'pB') return detailB
        throw new Error(`unexpected ${proposalId}`)
      },
    )

    const { result } = renderHook(() => useCodexProposals('book-1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.select('pA')
    })
    expect(result.current.detail?.rows[0]?.proposed).toBe('A城')

    let reloadDone = false
    await act(async () => {
      void result.current.reload().then(() => {
        reloadDone = true
      })
    })
    // Let reload's list settle and start the slow read.
    await waitFor(() => expect(readACalls).toBe(2))

    await act(async () => {
      await result.current.select('pB')
    })
    expect(result.current.detail?.proposal.id).toBe('pB')

    await act(async () => {
      readASlow.resolve(detailA)
      await Promise.resolve()
    })
    await waitFor(() => expect(reloadDone).toBe(true))
    expect(result.current.selectedId).toBe('pB')
    expect(result.current.detail?.proposal.id).toBe('pB')
    expect(result.current.detail?.rows[0]?.proposed).toBe('B城')
  })

  it('reload with terminal rows=[] still preserves prev.rows for same selected id', async () => {
    const { result } = renderHook(() => useCodexProposals('book-1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.select('p1')
    })
    expect(result.current.detail?.rows).toEqual(detail.rows)

    vi.mocked(window.muses.codexProposal.read).mockResolvedValueOnce({
      proposal: { ...pendingProposal('p1'), status: 'applied' },
      rows: [],
      conflicts: [],
    })

    await act(async () => {
      await result.current.reload()
    })

    expect(result.current.detail?.proposal.status).toBe('applied')
    expect(result.current.detail?.rows).toEqual(detail.rows)
    expect(result.current.detail?.rows).not.toEqual([])
  })

  it('reload with read=null keeps prev detail (does not clear selection/rows)', async () => {
    const { result } = renderHook(() => useCodexProposals('book-1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.select('p1')
    })
    expect(result.current.detail?.proposal.id).toBe('p1')
    expect(result.current.detail?.rows).toEqual(detail.rows)

    vi.mocked(window.muses.codexProposal.read).mockResolvedValueOnce(null)

    await act(async () => {
      await result.current.reload()
    })

    expect(result.current.selectedId).toBe('p1')
    expect(result.current.detail?.proposal.id).toBe('p1')
    expect(result.current.detail?.rows).toEqual(detail.rows)
  })

  it('codex.onChange proposal-pending reloads; ordinary upsert does not', async () => {
    let proposalCb: (() => void) | null = null
    let codexCb: ((payload: { bookId: string; reason: string }) => void) | null = null
    const proposalUnsub = vi.fn()
    const codexUnsub = vi.fn()
    vi.mocked(window.muses.codexProposal.onChange).mockImplementation((cb) => {
      proposalCb = cb as () => void
      return proposalUnsub
    })
    vi.mocked(window.muses.codex.onChange).mockImplementation((cb) => {
      codexCb = cb as (payload: { bookId: string; reason: string }) => void
      return codexUnsub
    })

    const { unmount } = renderHook(() => useCodexProposals('book-1'))
    await waitFor(() => expect(proposalCb).not.toBeNull())
    await waitFor(() => expect(codexCb).not.toBeNull())

    vi.mocked(window.muses.codexProposal.list).mockClear()

    await act(async () => {
      codexCb?.({ bookId: 'book-1', reason: 'proposal-pending' })
    })
    await waitFor(() => expect(window.muses.codexProposal.list).toHaveBeenCalled())

    vi.mocked(window.muses.codexProposal.list).mockClear()
    await act(async () => {
      codexCb?.({ bookId: 'book-1', reason: 'upsert' })
    })
    expect(window.muses.codexProposal.list).not.toHaveBeenCalled()

    await act(async () => {
      codexCb?.({ bookId: 'other-book', reason: 'proposal-pending' })
    })
    expect(window.muses.codexProposal.list).not.toHaveBeenCalled()

    unmount()
    expect(proposalUnsub).toHaveBeenCalled()
    expect(codexUnsub).toHaveBeenCalled()
  })
})

describe('proposalRailLabel', () => {
  it('prefers rationale then field path', () => {
    expect(proposalRailLabel({
      ...pendingProposal('p'),
      rationale: '林秋迁至皇城',
    })).toBe('林秋迁至皇城')
    expect(proposalRailLabel(pendingProposal('p'))).toBe('data.currentLocation')
  })
})
