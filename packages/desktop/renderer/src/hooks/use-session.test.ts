// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import type { ChatMessage, ChatMessageMetadata, Session } from '../../../shared/session'
import type { IpcRequest } from '../../../shared/ipc-contract'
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

function fakeMessage(id: string, role: ChatMessage['role'], content: string): ChatMessage {
  return {
    id,
    role,
    content,
    createdAt: '2026-05-24T10:01:00Z',
  }
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('useSession', () => {
  let mockSession: Session
  let mockListeners: { [k: string]: ((...args: unknown[]) => void)[] }
  let appendCalls: { sessionId: string; text: string; metadata?: ChatMessageMetadata }[]
  let regenerateCalls: string[]
  let rewindCalls: { sessionId: string; messageId: string }[]
  let editCalls: { sessionId: string; messageId: string; newContent: string }[]
  let activeVersionCalls: { sessionId: string; versionGroupId: string; versionIndex: number }[]
  let foundationCalls: IpcRequest['foundation:command'][]

  beforeEach(() => {
    mockSession = fakeSession()
    mockListeners = {}
    appendCalls = []
    regenerateCalls = []
    rewindCalls = []
    editCalls = []
    activeVersionCalls = []
    foundationCalls = []
    ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
    ;(globalThis.window as { muses?: unknown }).muses = {
      session: {
        read: vi.fn(async () => mockSession),
        appendMessage: vi.fn(async (sessionId: string, text: string, metadata?: ChatMessageMetadata) => {
          appendCalls.push({ sessionId, text, ...(metadata ? { metadata } : {}) })
          const userMsg: ChatMessage = {
            id: 'msg-u',
            role: 'user',
            content: text,
            createdAt: '2026-05-24T10:01:00Z',
            ...(metadata ? { metadata } : {}),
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
        answerQuestion: vi.fn(async () => mockSession),
        foundationCommand: vi.fn(async (input: IpcRequest['foundation:command']) => {
          foundationCalls.push(input)
          return mockSession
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
        setActiveVersion: vi.fn(async (sessionId: string, versionGroupId: string, versionIndex: number) => {
          activeVersionCalls.push({ sessionId, versionGroupId, versionIndex })
          return {
            id: sessionId,
            title: 'untitled',
            bookId: null,
            scope: 'scratch',
            updatedAt: '2026-05-24T10:04:00Z',
            messageCount: mockSession.messages.length,
          }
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
        onChatStreaming: vi.fn(() => () => {}),
        onChatStreamingDone: vi.fn(() => () => {}),
        onChatStreamingRollback: vi.fn(() => () => {}),
      },
      chat: {
        resolveToolCall: vi.fn(async () => ({ ok: true })),
        onToolCallProposal: vi.fn(() => () => {}),
        onToolCallState: vi.fn(() => () => {}),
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

  it('/grill dispatches a Foundation start command without an optimistic or persisted chat message', async () => {
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())
    await act(async () => {
      await result.current.appendMessage('/grill', {
        modelOverride: 'openai::gpt-5',
        reasoningLevel: 'high',
      })
    })
    expect(appendCalls).toEqual([])
    expect(foundationCalls).toEqual([{
      sessionId: 'session-abc-123456',
      command: {
        kind: 'start',
        modelOverride: 'openai::gpt-5',
        reasoningLevel: 'high',
      },
    }])
    expect(result.current.session?.messages).toHaveLength(0)
  })

  it('persists debounced Fusion draft edits without putting the whole Composer into sending state', async () => {
    const pending = deferred<Session>()
    ;(window as {
      muses?: {
        session: {
          foundationCommand: (
            input: IpcRequest['foundation:command'],
          ) => Promise<Session>
        }
      }
    }).muses!.session.foundationCommand = vi.fn(
      async (input: IpcRequest['foundation:command']) => {
        foundationCalls.push(input)
        return pending.promise
      },
    )
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())

    let p: Promise<void> | null = null
    act(() => {
      p = result.current.foundationCommand({
        kind: 'update-fusion-draft',
        messageId: 'message-1',
        questionId: 'question-1',
        revision: 1,
        draft: {
          sourceOptionIds: ['a', 'c'],
          strategy: 'causal',
          instruction: 'A 调查，B 终结',
        },
      })
    })
    expect(result.current.sending).toBe(false)

    await act(async () => {
      pending.resolve(mockSession)
      await p
    })
    expect(result.current.sending).toBe(false)
    expect(foundationCalls).toEqual([{
      sessionId: 'session-abc-123456',
      command: {
        kind: 'update-fusion-draft',
        messageId: 'message-1',
        questionId: 'question-1',
        revision: 1,
        draft: {
          sourceOptionIds: ['a', 'c'],
          strategy: 'causal',
          instruction: 'A 调查，B 终结',
        },
      },
    }])
  })

  it('appendMessage passes metadata to IPC and optimistic user bubble', async () => {
    const pending = deferred<{ userMsg: ChatMessage; assistantMsg: ChatMessage }>()
    ;(window as {
      muses?: {
        session: {
          appendMessage: (
            sessionId: string,
            text: string,
            metadata?: ChatMessageMetadata,
          ) => Promise<{ userMsg: ChatMessage; assistantMsg: ChatMessage }>
        }
      }
    }).muses!.session.appendMessage = vi.fn(
      (sessionId: string, text: string, metadata?: ChatMessageMetadata) => {
        appendCalls.push({ sessionId, text, ...(metadata ? { metadata } : {}) })
        return pending.promise
      },
    )
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())

    const metadata: ChatMessageMetadata = {
      modelOverride: 'openai::gpt-5',
      reasoningLevel: 'minimal',
    }

    let p: Promise<void> | null = null
    act(() => {
      p = result.current.appendMessage('hello', metadata)
    })

    expect(appendCalls).toEqual([{ sessionId: 'session-abc-123456', text: 'hello', metadata }])
    expect(result.current.session?.messages.at(-1)?.metadata).toEqual(metadata)

    await act(async () => {
      pending.resolve({
        userMsg: {
          id: 'msg-u',
          role: 'user',
          content: 'hello',
          createdAt: '2026-05-24T10:01:00Z',
          metadata,
        },
        assistantMsg: {
          id: 'msg-a',
          role: 'assistant',
          content: 'reply',
          createdAt: '2026-05-24T10:01:01Z',
        },
      })
      await p
    })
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

  it('regenerate hides the last assistant while IPC is in flight', async () => {
    mockSession = fakeSession({
      messages: [
        fakeMessage('msg-u1', 'user', 'first'),
        fakeMessage('msg-a1', 'assistant', 'first reply'),
        fakeMessage('msg-u2', 'user', 'second'),
        fakeMessage('msg-a2', 'assistant', 'stale reply'),
      ],
    })
    const pending = deferred<{ assistantMsg: ChatMessage }>()
    ;(window as {
      muses?: { session: { regenerateLast: (sessionId: string) => Promise<{ assistantMsg: ChatMessage }> } }
    }).muses!.session.regenerateLast = vi.fn((sessionId: string) => {
      regenerateCalls.push(sessionId)
      return pending.promise
    })
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session?.messages).toHaveLength(4))

    let p: Promise<void> | null = null
    act(() => {
      p = result.current.regenerate()
    })

    expect(result.current.session?.messages.map((m) => m.id)).toEqual([
      'msg-u1',
      'msg-a1',
      'msg-u2',
    ])
    expect(result.current.sending).toBe(true)

    await act(async () => {
      pending.resolve({ assistantMsg: fakeMessage('msg-regen', 'assistant', 'regenerated') })
      await p
    })
    expect(result.current.session?.messages.map((m) => m.id)).toEqual([
      'msg-u1',
      'msg-a1',
      'msg-u2',
      'msg-a2',
    ])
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

  it('editAndResend hides the old assistant after the edited user while IPC is in flight', async () => {
    mockSession = fakeSession({
      messages: [
        fakeMessage('msg-u1', 'user', 'old prompt'),
        fakeMessage('msg-a1', 'assistant', 'old reply'),
        fakeMessage('msg-u2', 'user', 'later prompt'),
        fakeMessage('msg-a2', 'assistant', 'later reply'),
      ],
    })
    const pending = deferred<{ editedMsg: ChatMessage; assistantMsg: ChatMessage }>()
    ;(window as {
      muses?: {
        session: {
          editAndResend: (
            sessionId: string,
            messageId: string,
            newContent: string,
          ) => Promise<{ editedMsg: ChatMessage; assistantMsg: ChatMessage }>
        }
      }
    }).muses!.session.editAndResend = vi.fn(
      (sessionId: string, messageId: string, newContent: string) => {
        editCalls.push({ sessionId, messageId, newContent })
        return pending.promise
      },
    )
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session?.messages).toHaveLength(4))

    let p: Promise<void> | null = null
    act(() => {
      p = result.current.editAndResend('msg-u1', 'edited prompt')
    })

    expect(result.current.session?.messages.map((m) => m.id)).toEqual([
      'msg-u1',
      'msg-u2',
      'msg-a2',
    ])
    expect(result.current.sending).toBe(true)

    await act(async () => {
      pending.resolve({
        editedMsg: fakeMessage('msg-u1', 'user', 'edited prompt'),
        assistantMsg: fakeMessage('msg-edit-reply', 'assistant', 'edited reply'),
      })
      await p
    })
    expect(result.current.session?.messages.map((m) => m.id)).toEqual([
      'msg-u1',
      'msg-a1',
      'msg-u2',
      'msg-a2',
    ])
  })

  it('setActiveVersion calls IPC without flipping sending', async () => {
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())

    let sendingDuringCall: boolean | null = null
    await act(async () => {
      const p = result.current.setActiveVersion('grp-1', 0)
      sendingDuringCall = result.current.sending
      await p
    })

    expect(sendingDuringCall).toBe(false)
    expect(result.current.sending).toBe(false)
    expect(activeVersionCalls).toEqual([
      { sessionId: 'session-abc-123456', versionGroupId: 'grp-1', versionIndex: 0 },
    ])
  })

  it('visibleSession filters non-active group members and messageGroups exposes raw groups', async () => {
    const v0 = {
      ...fakeMessage('msg-a-v0', 'assistant', 'version zero'),
      versionGroupId: 'grp-visible',
      versionIndex: 0,
    }
    const v1 = {
      ...fakeMessage('msg-a-v1', 'assistant', 'version one'),
      versionGroupId: 'grp-visible',
      versionIndex: 1,
    }
    mockSession = fakeSession({
      activeVersionByGroup: { 'grp-visible': 1 },
      messages: [fakeMessage('msg-u1', 'user', 'first'), v0, v1],
    })

    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())

    expect(result.current.session?.messages.map((m) => m.id)).toEqual(['msg-u1', 'msg-a-v1'])
    expect(result.current.messageGroups.get('grp-visible')?.map((m) => m.id)).toEqual([
      'msg-a-v0',
      'msg-a-v1',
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

  describe('useSession streaming reducer', () => {
    it('appends same-kind deltas to last segment', async () => {
      const { result, emit } = renderUseSessionWithIpcMock()
      act(() => {
        emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'text', delta: 'Hello' })
        emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'text', delta: ' world' })
      })
      expect(result.current.streamingSegmentsByMsgId['m1']).toEqual([
        { kind: 'text', text: 'Hello world' },
      ])
    })

    it('opens new segment on kind change', async () => {
      const { result, emit } = renderUseSessionWithIpcMock()
      act(() => {
        emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'thinking', delta: 'analyzing' })
        emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'text', delta: 'answer' })
        emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'thinking', delta: ' wait more' })
      })
      expect(result.current.streamingSegmentsByMsgId['m1']).toEqual([
        { kind: 'thinking', text: 'analyzing' },
        { kind: 'text', text: 'answer' },
        { kind: 'thinking', text: ' wait more' },
      ])
    })

    it('clears msgId state when chat-streaming-done fires', async () => {
      const { result, emit } = renderUseSessionWithIpcMock()
      act(() => {
        emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'text', delta: 'hi' })
      })
      expect(result.current.streamingSegmentsByMsgId['m1']).toBeDefined()
      act(() => {
        emit('event:chat-streaming-done', { sessionId: 's1', messageId: 'm1', ok: true })
      })
      expect(result.current.streamingSegmentsByMsgId['m1']).toBeUndefined()
    })

    it('Ship 5: chat-streaming-rollback drops the trailing thinking run from the buffer', async () => {
      const { result, emit } = renderUseSessionWithIpcMock()
      act(() => {
        emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'thinking', delta: 'failed' })
        emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'thinking', delta: ' attempt' })
      })
      expect(result.current.streamingSegmentsByMsgId['m1']).toEqual([
        { kind: 'thinking', text: 'failed attempt' },
      ])
      act(() => {
        emit('event:chat-streaming-rollback', { sessionId: 's1', messageId: 'm1' })
      })
      expect(result.current.streamingSegmentsByMsgId['m1']).toEqual([])
      // The retried attempt streams fresh thinking into the cleared tail.
      act(() => {
        emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'thinking', delta: 'recovered' })
      })
      expect(result.current.streamingSegmentsByMsgId['m1']).toEqual([
        { kind: 'thinking', text: 'recovered' },
      ])
    })

    it('Ship 5: chat-streaming-rollback keeps a trailing text segment intact', async () => {
      const { result, emit } = renderUseSessionWithIpcMock()
      act(() => {
        emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'text', delta: 'answer' })
        emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'thinking', delta: 'tail' })
      })
      act(() => {
        emit('event:chat-streaming-rollback', { sessionId: 's1', messageId: 'm1' })
      })
      expect(result.current.streamingSegmentsByMsgId['m1']).toEqual([
        { kind: 'text', text: 'answer' },
      ])
    })

    it('resolveVisible substitutes streaming segments for pending message', async () => {
      const { result, emit, seedSession } = renderUseSessionWithIpcMock()
      seedSession({
        id: 's1',
        title: 'untitled',
        bookId: null,
        scope: 'scratch',
        systemPromptKey: 'scratch-brainstorm',
        createdAt: '2026-05-24T10:00:00Z',
        updatedAt: '2026-05-24T10:00:00Z',
        messages: [
          { id: 'um', role: 'user', content: 'q', createdAt: 't' },
          { id: 'm1', role: 'assistant', content: '', segments: [], pending: true, createdAt: 't' },
        ],
        events: [],
      })

      // Wait for hook to load the seeded session
      await waitFor(() => {
        expect(result.current.session?.messages).toHaveLength(2)
      })

      act(() => {
        emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'text', delta: 'Hi' })
      })
      const visible = result.current.session?.messages.find((m) => m.id === 'm1')
      expect(visible?.segments).toEqual([{ kind: 'text', text: 'Hi' }])
    })

    it('tool-call proposal injects a pending toolCall segment for the streaming message', async () => {
      const { result, emit } = renderUseSessionWithIpcMock()
      act(() => {
        emit('event:tool-call-proposal', {
          sessionId: 's1',
          messageId: 'm1',
          toolCallId: 'c1',
          agent: 'planner',
          summary: '出第 51-55 章细纲',
          args: { chapterRange: '51-55', brief: 'x' },
        })
      })
      expect(result.current.streamingSegmentsByMsgId['m1']).toEqual([
        {
          kind: 'toolCall',
          toolCallId: 'c1',
          agent: 'planner',
          summary: '出第 51-55 章细纲',
          args: { chapterRange: '51-55', brief: 'x' },
          state: 'pending',
        },
      ])
    })

    it('tool-call state event transitions the matching segment (running → done + resultText)', async () => {
      const { result, emit } = renderUseSessionWithIpcMock()
      act(() => {
        emit('event:tool-call-proposal', {
          sessionId: 's1',
          messageId: 'm1',
          toolCallId: 'c1',
          agent: 'planner',
          summary: 's',
          args: {},
        })
        emit('event:tool-call-state', { sessionId: 's1', messageId: 'm1', toolCallId: 'c1', state: 'running' })
      })
      expect(result.current.streamingSegmentsByMsgId['m1']?.[0]).toMatchObject({ state: 'running' })
      act(() => {
        emit('event:tool-call-state', {
          sessionId: 's1',
          messageId: 'm1',
          toolCallId: 'c1',
          state: 'done',
          resultText: 'OUTLINE',
        })
      })
      expect(result.current.streamingSegmentsByMsgId['m1']?.[0]).toMatchObject({
        state: 'done',
        resultText: 'OUTLINE',
      })
    })

    it('tool-call state event applies per-chapter progress items to the segment', async () => {
      const { result, emit } = renderUseSessionWithIpcMock()
      act(() => {
        emit('event:tool-call-proposal', {
          sessionId: 's1',
          messageId: 'm1',
          toolCallId: 'c1',
          agent: 'planner',
          summary: '出第 2-3 章细纲',
          args: { chapterRange: '2-3', brief: 'x' },
        })
        emit('event:tool-call-state', {
          sessionId: 's1',
          messageId: 'm1',
          toolCallId: 'c1',
          state: 'running',
          items: [
            { label: '第 2 章 细纲', state: 'doing' },
            { label: '第 3 章 细纲', state: 'pending' },
          ],
        })
      })
      expect(result.current.streamingSegmentsByMsgId['m1']?.[0]).toMatchObject({
        state: 'running',
        items: [
          { label: '第 2 章 细纲', state: 'doing' },
          { label: '第 3 章 细纲', state: 'pending' },
        ],
      })
      // a later tick advances chapter 2 → done
      act(() => {
        emit('event:tool-call-state', {
          sessionId: 's1',
          messageId: 'm1',
          toolCallId: 'c1',
          state: 'running',
          items: [
            { label: '第 2 章 细纲', state: 'done' },
            { label: '第 3 章 细纲', state: 'doing' },
          ],
        })
      })
      const seg = result.current.streamingSegmentsByMsgId['m1']?.[0]
      expect(seg).toMatchObject({ state: 'running' })
      expect((seg as { items?: unknown }).items).toEqual([
        { label: '第 2 章 细纲', state: 'done' },
        { label: '第 3 章 细纲', state: 'doing' },
      ])
    })

    it('toolCall segment interleaves after streamed text in arrival order', async () => {
      const { result, emit } = renderUseSessionWithIpcMock()
      act(() => {
        emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'text', delta: '好，我来' })
        emit('event:tool-call-proposal', {
          sessionId: 's1',
          messageId: 'm1',
          toolCallId: 'c1',
          agent: 'planner',
          summary: 's',
          args: {},
        })
      })
      const segs = result.current.streamingSegmentsByMsgId['m1']
      expect(segs?.map((s) => s.kind)).toEqual(['text', 'toolCall'])
    })

    it('Ship 2: readonly read-tool proposal lands as a consent-free segment and transitions to done', async () => {
      const { result, emit } = renderUseSessionWithIpcMock()
      act(() => {
        emit('event:tool-call-proposal', {
          sessionId: 's1',
          messageId: 'm1',
          toolCallId: 'r1',
          agent: 'orchestrator',
          summary: '读取设定圣经',
          args: {},
          readonly: true,
        })
        emit('event:tool-call-state', {
          sessionId: 's1',
          messageId: 'm1',
          toolCallId: 'r1',
          state: 'done',
          resultText: '圣经内容',
        })
      })
      expect(result.current.streamingSegmentsByMsgId['m1']).toEqual([
        {
          kind: 'toolCall',
          toolCallId: 'r1',
          agent: 'orchestrator',
          summary: '读取设定圣经',
          args: {},
          state: 'done',
          resultText: '圣经内容',
          readonly: true,
        },
      ])
    })

    it('resolveToolCall forwards decision + editedArgs to the preload', async () => {
      const { result } = renderUseSessionWithIpcMock()
      await act(async () => {
        await result.current.resolveToolCall('c1', 'approve', { chapterRange: '60-61', brief: 'y' })
      })
      expect((window as any).muses.chat.resolveToolCall).toHaveBeenCalledWith({
        toolCallId: 'c1',
        decision: 'approve',
        editedArgs: { chapterRange: '60-61', brief: 'y' },
      })
    })

    it('resolveToolCall omits editedArgs when not provided', async () => {
      const { result } = renderUseSessionWithIpcMock()
      await act(async () => {
        await result.current.resolveToolCall('c1', 'decline')
      })
      expect((window as any).muses.chat.resolveToolCall).toHaveBeenCalledWith({
        toolCallId: 'c1',
        decision: 'decline',
      })
    })

    it('pending retry sibling is visible even when activeVersionByGroup still points at the old version', async () => {
      const { result, seedSession } = renderUseSessionWithIpcMock()
      // Simulate a retry mid-stream: old assistant at versionIndex 0 (active),
      // new pending assistant at versionIndex 1 (NOT yet active until ok finalize).
      seedSession({
        id: 's1',
        title: 'untitled',
        bookId: null,
        scope: 'scratch',
        systemPromptKey: 'scratch-brainstorm',
        createdAt: '2026-05-24T10:00:00Z',
        updatedAt: '2026-05-24T10:00:00Z',
        messages: [
          { id: 'um', role: 'user', content: 'q', createdAt: 't' },
          { id: 'm-old', role: 'assistant', content: 'old reply', createdAt: 't', versionGroupId: 'grp-1', versionIndex: 0 },
          { id: 'm-new', role: 'assistant', content: '', segments: [], pending: true, createdAt: 't', versionGroupId: 'grp-1', versionIndex: 1 },
        ],
        events: [],
        activeVersionByGroup: { 'grp-1': 0 },
      })

      await waitFor(() => {
        // Visible messages should include both the user and the pending streaming sibling.
        // The old version is filtered (active=0 but the pending sibling overrides because pending && versionGroupId).
        const ids = result.current.session?.messages.map((m) => m.id) ?? []
        expect(ids).toContain('um')
        expect(ids).toContain('m-new')
      })
    })
  })

  function renderUseSessionWithIpcMock() {
    const localListeners: { [k: string]: ((...args: any[]) => void)[] } = {}

    const subscribe = (channel: string, cb: (...args: any[]) => void) => {
      ;(localListeners[channel] ??= []).push(cb)
      return () => {
        localListeners[channel] = (localListeners[channel] ?? []).filter((c) => c !== cb)
      }
    }

    const musesObj = (window as any).muses
    ;(window as any).muses = {
      ...musesObj,
      events: {
        ...musesObj.events,
        onChatStreaming: vi.fn((cb: (...args: any[]) => void) => subscribe('event:chat-streaming', cb)),
        onChatStreamingDone: vi.fn((cb: (...args: any[]) => void) => subscribe('event:chat-streaming-done', cb)),
        onChatStreamingRollback: vi.fn((cb: (...args: any[]) => void) => subscribe('event:chat-streaming-rollback', cb)),
      },
      chat: {
        ...musesObj.chat,
        onToolCallProposal: vi.fn((cb: (...args: any[]) => void) => subscribe('event:tool-call-proposal', cb)),
        onToolCallState: vi.fn((cb: (...args: any[]) => void) => subscribe('event:tool-call-state', cb)),
      },
    }

    const emit = (channel: string, payload: any) => {
      localListeners[channel]?.forEach((cb) => cb(payload))
    }

    const seedSession = (session: Session) => {
      mockSession = session
      mockListeners['session-updated']?.forEach((cb) => cb({ id: session.id }))
    }

    const hookResult = renderHook(() => useSession('s1'))

    return {
      result: hookResult.result,
      emit,
      seedSession,
    }
  }
})

