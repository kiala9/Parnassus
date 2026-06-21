// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useOutline } from './useOutline.js'
import type { OutlineDocument } from '@muses/writing-contracts'

function makeMockDoc(version = 0): OutlineDocument {
  const now = new Date().toISOString()
  return {
    schemaVersion: 1,
    bookId: 'test-book',
    version,
    rootId: 'root',
    nodes: {
      root: {
        id: 'root',
        type: 'book',
        version: 0,
        title: 'Book',
        synopsis: {
          synopsisTemplate: 'volume-default',
          summary: '',
          beats: [],
          constraints: { mustInclude: [], mustAvoid: [] },
          reviewState: 'human_draft',
        },
        contentStatus: 'planned',
        provenance: { source: 'human' },
        children: [],
        wordCount: 0,
        createdAt: now,
        updatedAt: now,
      },
    },
    plans: {},
    certifications: {},
    proposals: {},
    transactionJournals: {},
    proposalImpacts: {},
    codexLinks: {},
    synopsisTemplates: {},
    createdAt: now,
    updatedAt: now,
  } as OutlineDocument
}

const mockLoad = vi.fn()
const mockOnChange = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  mockLoad.mockResolvedValue(makeMockDoc(0))
  mockOnChange.mockReturnValue(() => {})

  Object.defineProperty(window, 'muses', {
    value: {
      outline: {
        load: mockLoad,
        onChange: mockOnChange,
      },
    },
    writable: true,
    configurable: true,
  })
})

describe('useOutline', () => {
  it('loads document on mount', async () => {
    const { result } = renderHook(() => useOutline('test-book'))
    await waitFor(() => {
      expect(result.current.doc).not.toBeNull()
    })
    expect(mockLoad).toHaveBeenCalledWith('test-book')
  })

  it('sets loading state correctly', async () => {
    const { result } = renderHook(() => useOutline('test-book'))
    expect(result.current.loading).toBe(true)
    await waitFor(() => {
      expect(result.current.loading).toBe(false)
    })
  })

  it('sets error on load failure', async () => {
    mockLoad.mockRejectedValue(new Error('load failed'))
    const { result } = renderHook(() => useOutline('test-book'))
    await waitFor(() => {
      expect(result.current.error).not.toBeNull()
    })
    expect(result.current.error?.type).toBe('load')
  })

  it('deduplicates onChange by version', async () => {
    let changeCallback: ((doc: OutlineDocument) => void) | null = null
    mockOnChange.mockImplementation((cb: (doc: OutlineDocument) => void) => {
      changeCallback = cb
      return () => {
        changeCallback = null
      }
    })

    const { result } = renderHook(() => useOutline('test-book'))
    await waitFor(() => expect(result.current.doc).not.toBeNull())

    act(() => {
      changeCallback?.(makeMockDoc(0))
    })
    expect(result.current.doc?.version).toBe(0)

    act(() => {
      changeCallback?.(makeMockDoc(1))
    })
    expect(result.current.doc?.version).toBe(1)
  })

  it('unsubscribes on unmount', async () => {
    const unsub = vi.fn()
    mockOnChange.mockReturnValue(unsub)

    const { unmount } = renderHook(() => useOutline('test-book'))
    await waitFor(() => expect(mockLoad).toHaveBeenCalled())
    unmount()
    expect(unsub).toHaveBeenCalled()
  })

  it('returns null doc and loading=false when bookId is null', async () => {
    const { result } = renderHook(() => useOutline(null))
    expect(result.current.doc).toBeNull()
    expect(result.current.loading).toBe(false)
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it('filters onChange events by bookId', async () => {
    let changeCallback: ((doc: OutlineDocument) => void) | null = null
    mockOnChange.mockImplementation((cb: (doc: OutlineDocument) => void) => {
      changeCallback = cb
      return () => {
        changeCallback = null
      }
    })

    const { result } = renderHook(() => useOutline('test-book'))
    await waitFor(() => expect(result.current.doc).not.toBeNull())

    const wrongBookDoc = { ...makeMockDoc(99), bookId: 'other-book' }
    act(() => {
      changeCallback?.(wrongBookDoc)
    })
    expect(result.current.doc?.version).toBe(0)
  })
})
