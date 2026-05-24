// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import type { SessionRef } from '../../../shared/session'
import { useActiveSession } from './use-active-session'

function ref(overrides: Partial<SessionRef> = {}): SessionRef {
  return {
    id: 'session-abc-111111',
    title: 'whatever',
    scope: 'scratch',
    bookId: null,
    updatedAt: '2026-05-24T10:00:00Z',
    messageCount: 0,
    ...overrides,
  }
}

describe('useActiveSession', () => {
  beforeEach(() => {
    ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  })

  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
  })

  it('returns existing scratch id when listScratch is non-empty', async () => {
    const existing = ref({ id: 'session-existing-222222', updatedAt: '2026-05-24T10:30:00Z' })
    const older = ref({ id: 'session-older-333333', updatedAt: '2026-05-24T09:00:00Z' })
    ;(globalThis.window as { muses?: unknown }).muses = {
      session: {
        listScratch: vi.fn(async () => [existing, older]),
        createScratch: vi.fn(),
      },
    }
    const { result } = renderHook(() => useActiveSession())
    await waitFor(() => expect(result.current.activeSessionId).toBe('session-existing-222222'))
    expect(result.current.loading).toBe(false)
    expect(result.current.error).toBeNull()
    expect((globalThis.window as any).muses.session.createScratch.mock.calls.length).toBe(0)
  })

  it('calls createScratch and returns new id when listScratch is empty', async () => {
    const created = ref({ id: 'session-fresh-444444' })
    ;(globalThis.window as { muses?: unknown }).muses = {
      session: {
        listScratch: vi.fn(async () => []),
        createScratch: vi.fn(async () => created),
      },
    }
    const { result } = renderHook(() => useActiveSession())
    await waitFor(() => expect(result.current.activeSessionId).toBe('session-fresh-444444'))
    expect(result.current.loading).toBe(false)
  })

  it('error state set when listScratch fails', async () => {
    ;(globalThis.window as { muses?: unknown }).muses = {
      session: {
        listScratch: vi.fn(async () => {
          throw new Error('IPC down')
        }),
        createScratch: vi.fn(),
      },
    }
    const { result } = renderHook(() => useActiveSession())
    await waitFor(() => expect(result.current.error).toMatch(/IPC down/))
    expect(result.current.activeSessionId).toBeNull()
    expect(result.current.loading).toBe(false)
  })

  it('retry re-runs init and recovers from previous error', async () => {
    let fail = true
    const created = ref({ id: 'session-retry-555555' })
    ;(globalThis.window as { muses?: unknown }).muses = {
      session: {
        listScratch: vi.fn(async () => {
          if (fail) throw new Error('first attempt failed')
          return []
        }),
        createScratch: vi.fn(async () => created),
      },
    }
    const { result } = renderHook(() => useActiveSession())
    await waitFor(() => expect(result.current.error).not.toBeNull())

    fail = false
    await act(async () => {
      await result.current.retry()
    })
    await waitFor(() => expect(result.current.activeSessionId).toBe('session-retry-555555'))
    expect(result.current.error).toBeNull()
  })
})
