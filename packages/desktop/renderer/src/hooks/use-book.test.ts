// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useBook } from './use-book'
import type { BookSummary } from '../../../shared/ipc-contract'

const summary = (id: string, title: string): BookSummary => ({
  path: `/tmp/${id}`,
  bookId: id,
  bookTitle: title,
  genre: '玄幻',
  platform: '起点',
  targetChapters: 300,
  chapterWordCount: 2000,
  lastOpenedAt: '2026-05-24T10:00:00Z',
  currentChapter: null,
  currentPhase: 'idle',
  totalChapters: 0,
  hasBookBible: false,
})

interface Handlers {
  bookChanged?: (() => void) | undefined
  bibleFinalSet?: (() => void) | undefined
  runCompleted?: ((p: unknown) => void) | undefined
  chapterSaved?: ((p: unknown) => void) | undefined
}

function installMocks(opts: {
  current: BookSummary | null
  recent: BookSummary[]
}): {
  handlers: Handlers
  getCurrent: ReturnType<typeof vi.fn>
  listRecent: ReturnType<typeof vi.fn>
} {
  const handlers: Handlers = {}
  const getCurrent = vi.fn(() => Promise.resolve(opts.current))
  const listRecent = vi.fn(() => Promise.resolve(opts.recent))
  ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  ;(globalThis.window as { muses?: unknown }).muses = {
    book: {
      getCurrent,
      listRecent,
      open: vi.fn(),
      create: vi.fn(),
      close: vi.fn(),
    },
    dialog: { pickFolder: vi.fn() },
    events: {
      onBookChanged: (cb: () => void) => {
        handlers.bookChanged = cb
        return () => {
          handlers.bookChanged = undefined
        }
      },
      onBookBibleFinalSet: (cb: () => void) => {
        handlers.bibleFinalSet = cb
        return () => {
          handlers.bibleFinalSet = undefined
        }
      },
      // P3-2 hotfix B6: useBook subscribes to chapter completion events to
      // refresh currentChapter when the pipeline advances. Mocks no-op
      // unsubscribe; tests for actual refresh-on-completion live alongside
      // BeginChapterButton if needed.
      onRunCompleted: (cb: (p: unknown) => void) => {
        handlers.runCompleted = cb
        return () => {
          handlers.runCompleted = undefined
        }
      },
      onChapterSaved: (cb: (p: unknown) => void) => {
        handlers.chapterSaved = cb
        return () => {
          handlers.chapterSaved = undefined
        }
      },
    },
  }
  return { handlers, getCurrent, listRecent }
}

describe('useBook', () => {
  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
  })

  it('initial mount fetches current + recent', async () => {
    const { getCurrent, listRecent } = installMocks({
      current: summary('a', '甲'),
      recent: [summary('a', '甲'), summary('b', '乙')],
    })
    const { result } = renderHook(() => useBook())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(getCurrent).toHaveBeenCalled()
    expect(listRecent).toHaveBeenCalled()
    expect(result.current.current?.bookId).toBe('a')
    expect(result.current.recent.map((r) => r.bookId)).toEqual(['a', 'b'])
  })

  it('refreshes when event:book-changed fires (multi-instance propagation)', async () => {
    const { handlers, getCurrent, listRecent } = installMocks({
      current: summary('a', '甲'),
      recent: [summary('a', '甲')],
    })
    const { result } = renderHook(() => useBook())
    await waitFor(() => expect(result.current.loading).toBe(false))
    // After mount: 1 call each.
    expect(getCurrent).toHaveBeenCalledTimes(1)
    expect(listRecent).toHaveBeenCalledTimes(1)
    // Swap the mock return values and fire the broadcast.
    getCurrent.mockResolvedValue(summary('b', '乙'))
    listRecent.mockResolvedValue([summary('a', '甲'), summary('b', '乙')])
    act(() => {
      handlers.bookChanged?.()
    })
    await waitFor(() => expect(result.current.current?.bookId).toBe('b'))
    expect(getCurrent).toHaveBeenCalledTimes(2)
    expect(listRecent).toHaveBeenCalledTimes(2)
    expect(result.current.recent.map((r) => r.bookId)).toEqual(['a', 'b'])
  })

  it('refreshes when event:bookbible-final-set fires (P2-8: ArchitectWorkshop → chat handoff)', async () => {
    const initial: BookSummary = { ...summary('a', '甲'), hasBookBible: false }
    const finalized: BookSummary = { ...summary('a', '甲'), hasBookBible: true }
    const { handlers, getCurrent } = installMocks({
      current: initial,
      recent: [initial],
    })
    const { result } = renderHook(() => useBook())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.current?.hasBookBible).toBe(false)
    // Simulate set-bookbible-final lands → main broadcasts event.
    getCurrent.mockResolvedValue(finalized)
    act(() => {
      handlers.bibleFinalSet?.()
    })
    await waitFor(() => expect(result.current.current?.hasBookBible).toBe(true))
  })
})
