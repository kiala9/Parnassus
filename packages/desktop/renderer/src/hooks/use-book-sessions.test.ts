// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useBookSessions } from './use-book-sessions'
import type { SessionRef } from '../../../shared/session'
import type { RendererEvents } from '../../../shared/ipc-contract'

const bookRef = (id: string, bookId: string, updatedAt: string): SessionRef => ({
  id,
  title: `book-${id}`,
  scope: 'book',
  bookId,
  updatedAt,
  messageCount: 0,
})

interface Handlers {
  created?: ((p: RendererEvents['event:session-created']) => void) | undefined
  updated?: ((p: RendererEvents['event:session-updated']) => void) | undefined
  deleted?: ((p: RendererEvents['event:session-deleted']) => void) | undefined
}

function installMocks(initial: SessionRef[]): {
  handlers: Handlers
  listByBook: ReturnType<typeof vi.fn>
} {
  const handlers: Handlers = {}
  const listByBook = vi.fn(() => Promise.resolve(initial))
  ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  ;(globalThis.window as { muses?: unknown }).muses = {
    session: { listByBook },
    events: {
      onSessionCreated: (cb: (p: RendererEvents['event:session-created']) => void) => {
        handlers.created = cb
        return () => { handlers.created = undefined }
      },
      onSessionUpdated: (cb: (p: RendererEvents['event:session-updated']) => void) => {
        handlers.updated = cb
        return () => { handlers.updated = undefined }
      },
      onSessionDeleted: (cb: (p: RendererEvents['event:session-deleted']) => void) => {
        handlers.deleted = cb
        return () => { handlers.deleted = undefined }
      },
    },
  }
  return { handlers, listByBook }
}

describe('useBookSessions', () => {
  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
  })

  it('filters events by ref.bookId — other books ignored', async () => {
    const { handlers } = installMocks([
      bookRef('a', 'book-1', '2026-05-24T10:00:00Z'),
    ])
    const { result } = renderHook(() => useBookSessions('book-1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => {
      // event for book-2 should be ignored
      handlers.created?.({ ref: bookRef('x', 'book-2', '2026-05-24T11:00:00Z') })
    })
    expect(result.current.refs.map((r) => r.id)).toEqual(['a'])
  })

  it('bookId=null returns empty + does not call listByBook', async () => {
    const { listByBook } = installMocks([])
    const { result } = renderHook(() => useBookSessions(null))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.refs).toEqual([])
    expect(listByBook).not.toHaveBeenCalled()
  })
})
