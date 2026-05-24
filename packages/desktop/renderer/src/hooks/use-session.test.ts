// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import type { ChatMessage, Session } from '../../../shared/session'
import { useSession } from './use-session'

function fakeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 'session-abc-123456',
    title: 'untitled',
    bookId: null,
    scope: 'scratch',
    systemPromptKey: 'scratch-brainstorm',
    createdAt: '2026-05-24T10:00:00Z',
    updatedAt: '2026-05-24T10:00:00Z',
    messages: [],
    events: [],
    ...overrides,
  }
}

describe('useSession', () => {
  let mockSession: Session
  let mockListeners: { [k: string]: ((...args: unknown[]) => void)[] }
  let appendCalls: { sessionId: string; text: string }[]
  let regenerateCalls: string[]
  let rewindCalls: { sessionId: string; messageId: string }[]
  let editCalls: { sessionId: string; messageId: string; newContent: string }[]

  beforeEach(() => {
    mockSession = fakeSession()
    mockListeners = {}
    appendCalls = []
    regenerateCalls = []
    rewindCalls = []
    editCalls = []
    ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
    ;(globalThis.window as { muses?: unknown }).muses = {
      session: {
        read: vi.fn(async () => mockSession),
        appendMessage: vi.fn(async (sessionId: string, text: string) => {
          appendCalls.push({ sessionId, text })
          const userMsg: ChatMessage = {
            id: 'msg-u',
            role: 'user',
            content: text,
            createdAt: '2026-05-24T10:01:00Z',
          }
          const assistantMsg: ChatMessage = {
            id: 'msg-a',
            role: 'assistant',
            content: 'reply',
            createdAt: '2026-05-24T10:01:01Z',
          }
          mockSession = {
            ...mockSession,
            messages: [...mockSession.messages, userMsg, assistantMsg],
            updatedAt: '2026-05-24T10:01:01Z',
          }
          return { userMsg, assistantMsg }
        }),
        regenerateLast: vi.fn(async (sessionId: string) => {
          regenerateCalls.push(sessionId)
          const assistantMsg: ChatMessage = {
            id: 'msg-regen',
            role: 'assistant',
            content: 'regenerated',
            createdAt: '2026-05-24T10:02:00Z',
          }
          return { assistantMsg }
        }),
        rewindTo: vi.fn(async (sessionId: string, messageId: string) => {
          rewindCalls.push({ sessionId, messageId })
          return {
            id: sessionId,
            title: 'untitled',
            bookId: null,
            scope: 'scratch',
            updatedAt: '2026-05-24T10:03:00Z',
            messageCount: 1,
          }
        }),
        editAndResend: vi.fn(async (sessionId: string, messageId: string, newContent: string) => {
          editCalls.push({ sessionId, messageId, newContent })
          const editedMsg: ChatMessage = {
            id: messageId,
            role: 'user',
            content: newContent,
            createdAt: '2026-05-24T10:01:00Z',
          }
          const assistantMsg: ChatMessage = {
            id: 'msg-edit-reply',
            role: 'assistant',
            content: 'edited reply',
            createdAt: '2026-05-24T10:03:00Z',
          }
          return { editedMsg, assistantMsg }
        }),
        rename: vi.fn(async () => mockSession),
      },
      events: {
        onSessionUpdated: (cb: (p: { id: string }) => void) => {
          ;(mockListeners['session-updated'] ??= []).push(cb as never)
          return () => {
            mockListeners['session-updated'] = (mockListeners['session-updated'] ?? []).filter((c) => c !== cb)
          }
        },
      },
    }
  })

  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
  })

  it('loads session on mount', async () => {
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => {
      expect(result.current.session).not.toBeNull()
    })
    expect(result.current.session?.id).toBe('session-abc-123456')
    expect(result.current.loading).toBe(false)
  })

  it('returns null session when sessionId is null', async () => {
    const { result } = renderHook(() => useSession(null))
    expect(result.current.session).toBeNull()
    expect(result.current.loading).toBe(false)
  })

  it('appendMessage toggles sending true then false', async () => {
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())

    expect(result.current.sending).toBe(false)
    let sendingDuringCall: boolean | null = null
    let p: Promise<void> | null = null
    act(() => {
      p = result.current.appendMessage('hello')
    })
    sendingDuringCall = result.current.sending
    await act(async () => {
      await p
    })
    expect(sendingDuringCall).toBe(true)
    expect(result.current.sending).toBe(false)
    expect(appendCalls).toEqual([{ sessionId: 'session-abc-123456', text: 'hello' }])
  })

  it('appendMessage error sets error state and re-throws', async () => {
    ;(window as { muses?: { session: { appendMessage: unknown } } }).muses!.session.appendMessage = vi.fn(async () => {
      throw new Error('mocked LLM failure')
    })
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())
    await act(async () => {
      await expect(result.current.appendMessage('hello')).rejects.toThrow(/mocked LLM failure/)
    })
    expect(result.current.error).toMatch(/mocked LLM failure/)
    expect(result.current.sending).toBe(false)
  })

  it('regenerate triggers IPC and toggles sending true then false', async () => {
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())

    let sendingDuringCall: boolean | null = null
    let p: Promise<void> | null = null
    act(() => {
      p = result.current.regenerate()
    })
    sendingDuringCall = result.current.sending
    await act(async () => {
      await p
    })
    expect(sendingDuringCall).toBe(true)
    expect(result.current.sending).toBe(false)
    expect(regenerateCalls).toEqual(['session-abc-123456'])
  })

  it('rewindTo triggers IPC without flipping sending', async () => {
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())

    let sendingDuringCall: boolean | null = null
    await act(async () => {
      const p = result.current.rewindTo('msg-1')
      sendingDuringCall = result.current.sending
      await p
    })
    expect(sendingDuringCall).toBe(false)
    expect(result.current.sending).toBe(false)
    expect(rewindCalls).toEqual([{ sessionId: 'session-abc-123456', messageId: 'msg-1' }])
  })

  it('editAndResend triggers IPC with correct args and toggles sending', async () => {
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())

    let sendingDuringCall: boolean | null = null
    let p: Promise<void> | null = null
    act(() => {
      p = result.current.editAndResend('msg-1', 'edited text')
    })
    sendingDuringCall = result.current.sending
    await act(async () => {
      await p
    })
    expect(sendingDuringCall).toBe(true)
    expect(result.current.sending).toBe(false)
    expect(editCalls).toEqual([
      {
        sessionId: 'session-abc-123456',
        messageId: 'msg-1',
        newContent: 'edited text',
      },
    ])
  })

  it('event:session-updated for matching id re-reads session', async () => {
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())

    // Simulate the main process broadcasting a session-updated event
    mockSession = fakeSession({ title: 'renamed externally' })
    await act(async () => {
      mockListeners['session-updated']?.forEach((cb) => cb({ id: 'session-abc-123456' }))
      // give the hook's async re-read a tick
      await new Promise((r) => setTimeout(r, 0))
    })
    await waitFor(() => {
      expect(result.current.session?.title).toBe('renamed externally')
    })
  })

  it('clearError resets error to null', async () => {
    ;(window as { muses?: { session: { appendMessage: unknown } } }).muses!.session.appendMessage = vi.fn(async () => {
      throw new Error('bad')
    })
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())
    await act(async () => {
      try {
        await result.current.appendMessage('x')
      } catch {}
    })
    expect(result.current.error).not.toBeNull()
    act(() => {
      result.current.clearError()
    })
    expect(result.current.error).toBeNull()
  })
})
