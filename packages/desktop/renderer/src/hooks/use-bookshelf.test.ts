// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useBookshelf } from './use-bookshelf'
import type { BookshelfEntry } from '@muses/writing-contracts'

const entry = (id: string, title: string, status: 'available' | 'missing' = 'available'): BookshelfEntry => ({
  entryId: id,
  bookId: `book-${id}`,
  path: `/tmp/${id}`,
  title,
  genre: '玄幻',
  platform: '起点',
  targetChapters: 300,
  chapterWordCount: 2000,
  createdAt: '2026-01-01T00:00:00Z',
  favorite: false,
  tags: [],
  lastOpenedAt: '2026-06-01T00:00:00Z',
  lastModifiedAt: '2026-06-01T00:00:00Z',
  totalChapters: 10,
  totalWords: 20000,
  hasBookBible: false,
  hasCodex: false,
  currentChapter: 10,
  status,
})

let bookshelfUpdatedCb: (() => void) | null = null

function installMocks(initialEntries: BookshelfEntry[]) {
  const list = vi.fn().mockResolvedValue(initialEntries)
  const updateMeta = vi.fn()
  const updateSynopsis = vi.fn()
  const remove = vi.fn().mockResolvedValue(undefined)
  const discover = vi.fn().mockResolvedValue([])
  const importFn = vi.fn()
  ;(window as unknown as { muses: unknown }).muses = {
    bookshelf: {
      list,
      updateMeta,
      updateSynopsis,
      remove,
      discover,
      import: importFn,
      onBookshelfUpdated: (cb: () => void) => {
        bookshelfUpdatedCb = cb
        return () => { bookshelfUpdatedCb = null }
      },
    },
  } as never
  return { list, updateMeta, updateSynopsis, remove, discover, importFn }
}

afterEach(() => {
  delete (window as unknown as { muses?: unknown }).muses
  bookshelfUpdatedCb = null
})

describe('useBookshelf', () => {
  it('loads entries on mount', async () => {
    installMocks([entry('a', '甲'), entry('b', '乙')])
    const { result } = renderHook(() => useBookshelf())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.entries.map((e) => e.entryId)).toEqual(['a', 'b'])
  })

  it('refreshes when event:bookshelf-updated fires', async () => {
    const { list } = installMocks([entry('a', '甲')])
    const { result } = renderHook(() => useBookshelf())
    await waitFor(() => expect(result.current.loading).toBe(false))
    list.mockResolvedValue([entry('a', '甲'), entry('b', '乙')])
    act(() => { bookshelfUpdatedCb?.() })
    await waitFor(() => expect(result.current.entries).toHaveLength(2))
  })

  it('remove calls IPC then refreshes', async () => {
    const { list, remove } = installMocks([entry('a', '甲')])
    const { result } = renderHook(() => useBookshelf())
    await waitFor(() => expect(result.current.loading).toBe(false))
    list.mockResolvedValue([])
    await act(async () => { await result.current.remove('a') })
    expect(remove).toHaveBeenCalledWith('a')
  })

  it('updateMeta sends { entryId, patch } shape and returns updated entry', async () => {
    const { updateMeta } = installMocks([entry('a', '甲')])
    const updated = { ...entry('a', '甲'), favorite: true }
    updateMeta.mockResolvedValue(updated)
    const { result } = renderHook(() => useBookshelf())
    await waitFor(() => expect(result.current.loading).toBe(false))
    const out = await result.current.updateMeta('a', { favorite: true })
    expect(out?.favorite).toBe(true)
    expect(updateMeta).toHaveBeenCalledWith({ entryId: 'a', patch: { favorite: true } })
  })
})
