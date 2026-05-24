// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useScratchSessions } from './use-scratch-sessions'
import type { SessionRef } from '../../../shared/session'
import type { RendererEvents } from '../../../shared/ipc-contract'

const ref = (id: string, updatedAt: string): SessionRef => ({
  id,
  title: `scratch-${id}`,
  scope: 'scratch',
  bookId: null,
  updatedAt,
  messageCount: 0,
})

interface Handlers {
  created?: ((p: RendererEvents['event:session-created']) => void) | undefined
  updated?: ((p: RendererEvents['event:session-updated']) => void) | undefined
  deleted?: ((p: RendererEvents['event:session-deleted']) => void) | undefined
}

function installMocks(initial: SessionRef[]): { handlers: Handlers } {
  const handlers: Handlers = {}
  ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  ;(globalThis.window as { muses?: unknown }).muses = {
    session: {
      listScratch: vi.fn(() => Promise.resolve(initial)),
    },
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
  return { handlers }
}

describe('useScratchSessions', () => {
  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
  })

  it('loads initial refs from session:list-scratch sorted by updatedAt desc', async () => {
    installMocks([
      ref('a', '2026-05-24T09:00:00Z'),
      ref('b', '2026-05-24T10:00:00Z'),
    ])
    const { result } = renderHook(() => useScratchSessions())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.refs.map((r) => r.id)).toEqual(['b', 'a'])
  })

  it('event:session-created (scratch) inserts ref', async () => {
    const { handlers } = installMocks([ref('a', '2026-05-24T09:00:00Z')])
    const { result } = renderHook(() => useScratchSessions())
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => {
      handlers.created?.({ ref: ref('b', '2026-05-24T11:00:00Z') })
    })
    expect(result.current.refs.map((r) => r.id)).toEqual(['b', 'a'])
  })

  it('event:session-deleted (scratch) removes ref by id', async () => {
    const { handlers } = installMocks([
      ref('a', '2026-05-24T10:00:00Z'),
      ref('b', '2026-05-24T09:00:00Z'),
    ])
    const { result } = renderHook(() => useScratchSessions())
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => {
      handlers.deleted?.({ id: 'a', scope: 'scratch', bookId: null })
    })
    expect(result.current.refs.map((r) => r.id)).toEqual(['b'])
  })
})
