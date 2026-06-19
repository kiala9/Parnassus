// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useBook } from './use-book.js'
import {
  setWorkshopDirtyGuardForTesting,
  clearWorkshopDirtyGuardForTesting,
} from '../components/canvas/outline-workshop/workshop-dirty-registry.js'

const mockGetCurrent = vi.fn()
const mockListRecent = vi.fn()
const mockOpen = vi.fn()
const mockCreate = vi.fn()
const mockClose = vi.fn()
const mockOnBookChanged = vi.fn()
const mockOnBookBibleFinalSet = vi.fn()
const mockOnRunCompleted = vi.fn()
const mockOnChapterSaved = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  mockGetCurrent.mockResolvedValue(null)
  mockListRecent.mockResolvedValue([])
  mockOpen.mockResolvedValue({ bookId: 'book-2', bookTitle: 'Book Two' })
  mockCreate.mockResolvedValue({ bookId: 'book-new', bookTitle: 'Brand New' })
  mockClose.mockResolvedValue(undefined)
  mockOnBookChanged.mockReturnValue(() => {})
  mockOnBookBibleFinalSet.mockReturnValue(() => {})
  mockOnRunCompleted.mockReturnValue(() => {})
  mockOnChapterSaved.mockReturnValue(() => {})

  Object.defineProperty(window, 'muses', {
    value: {
      book: {
        getCurrent: mockGetCurrent,
        listRecent: mockListRecent,
        open: mockOpen,
        create: mockCreate,
        close: mockClose,
      },
      events: {
        onBookChanged: mockOnBookChanged,
        onBookBibleFinalSet: mockOnBookBibleFinalSet,
        onRunCompleted: mockOnRunCompleted,
        onChapterSaved: mockOnChapterSaved,
      },
    },
    writable: true,
    configurable: true,
  })
})

afterEach(() => {
  clearWorkshopDirtyGuardForTesting()
})

describe('useBook — workshop dirty guard intercept', () => {
  it('open aborts before IPC when guard returns false', async () => {
    setWorkshopDirtyGuardForTesting(() => false)
    const { result } = renderHook(() => useBook())

    let returned: unknown = 'not-set'
    await act(async () => {
      returned = await result.current.open('/path/to/book')
    })

    expect(returned).toBeNull()
    expect(mockOpen).not.toHaveBeenCalled()
  })

  it('open proceeds when guard returns true', async () => {
    setWorkshopDirtyGuardForTesting(() => true)
    const { result } = renderHook(() => useBook())

    await act(async () => {
      await result.current.open('/path/to/book')
    })
    expect(mockOpen).toHaveBeenCalledWith('/path/to/book')
  })

  it('open proceeds when no guard is registered', async () => {
    const { result } = renderHook(() => useBook())
    await act(async () => {
      await result.current.open('/path/to/book')
    })
    expect(mockOpen).toHaveBeenCalledWith('/path/to/book')
  })

  it('create aborts before IPC when guard returns false', async () => {
    setWorkshopDirtyGuardForTesting(() => false)
    const { result } = renderHook(() => useBook())

    let returned: unknown = 'not-set'
    await act(async () => {
      returned = await result.current.create({
        bookId: 'b1',
        bookTitle: 'T',
        genre: 'urban',
        platform: 'web',
        targetChapters: 10,
        chapterWordCount: 3000,
        path: '/tmp',
      } as never)
    })

    expect(returned).toBeNull()
    expect(mockCreate).not.toHaveBeenCalled()
  })
  it('close aborts before IPC when guard returns false (returns false)', async () => {
    setWorkshopDirtyGuardForTesting(() => false)
    const { result } = renderHook(() => useBook())

    let returned: boolean | null | string = 'not-set'
    await act(async () => {
      returned = await result.current.close()
    })
    expect(returned).toBe(false)
    expect(mockClose).not.toHaveBeenCalled()
  })

  it('close proceeds when guard returns true (returns true)', async () => {
    setWorkshopDirtyGuardForTesting(() => true)
    const { result } = renderHook(() => useBook())

    let returned: boolean | null | string = 'not-set'
    await act(async () => {
      returned = await result.current.close()
    })
    expect(returned).toBe(true)
    expect(mockClose).toHaveBeenCalledTimes(1)
  })
})
