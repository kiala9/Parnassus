import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { SessionStore } from '../sessions/session-store'
import { SessionHandlers } from './session-handlers'
import type { SubagentClient } from '@muses/writing-contracts'

function makeMockSubagent(content = 'mocked assistant reply'): SubagentClient {
  return {
    spawn: vi.fn().mockResolvedValue({
      content,
      sessionId: 'mock-session-1',
      tokens: { prompt: 10, completion: 5 },
    }),
  }
}

describe('SessionHandlers (basic 6 channels)', () => {
  let tmp: string
  let store: SessionStore
  let bus: EventEmitter
  let bookManager: { getCurrent: () => { summary: { path: string; bookId: string } } | null }
  let providerStore: { getActive: () => { defaultModel: string; temperature: number } | null }
  let pipelineHost: {
    buildSubagentClient: () => SubagentClient
    buildLLMClient: () => { chat: (req: unknown) => Promise<unknown> }
  }
  let broadcast: ReturnType<typeof vi.fn>
  let handlers: SessionHandlers

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-handlers-test-'))
    const scratchRoot = join(tmp, 'scratch-sessions')
    store = new SessionStore({ scratchRoot })
    bus = new EventEmitter()
    bookManager = { getCurrent: () => null }
    providerStore = {
      getActive: () => ({ defaultModel: 'gpt-mock', temperature: 0.7 }),
    }
    pipelineHost = {
      buildSubagentClient: () => makeMockSubagent(),
      buildLLMClient: () => ({
        chat: async () => ({
          content: 'mocked reply',
          tokens: { prompt: 5, completion: 3 },
        }),
      }),
    }
    broadcast = vi.fn()
    handlers = new SessionHandlers({
      store,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      broadcast,
    })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('list-scratch returns empty when no sessions', async () => {
    expect(await handlers.listScratch()).toEqual([])
  })

  it('create-scratch then list-scratch returns the new ref', async () => {
    const ref = await handlers.createScratch({ title: 'brainstorm' })
    expect(ref.title).toBe('brainstorm')
    const refs = await handlers.listScratch()
    expect(refs.length).toBe(1)
    expect(refs[0]!.id).toBe(ref.id)
    expect(broadcast).toHaveBeenCalledWith('event:session-created', { ref })
  })

  it('create-in-book errors if no current book', async () => {
    await expect(handlers.createInBook({ bookId: 'b1' })).rejects.toThrow(/no active book/i)
  })

  it('create-in-book succeeds when book matches current', async () => {
    const bookRoot = join(tmp, 'mybook')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    bookManager.getCurrent = () => ({ summary: { path: bookRoot, bookId: 'b1' } })
    const ref = await handlers.createInBook({ bookId: 'b1' })
    expect(ref.scope).toBe('book')
    expect(ref.bookId).toBe('b1')
  })

  it('list-by-book resolves via resolveBookRoot injection when book is not current (multi-book sidebar)', async () => {
    // Scenario: multi-book sidebar renders a WorkspaceFolder for every recent
    // book. Each calls useBookSessions(bookId) → session:list-by-book(bookId).
    // Only the current book's call would otherwise succeed; others throw and
    // leave non-current WorkspaceFolders showing empty lists.
    const otherBookRoot = join(tmp, 'other-book')
    mkdirSync(join(otherBookRoot, '.swarm', 'sessions'), { recursive: true })
    // current STAYS null — simulates "this book is recent but not active".
    const handlersWithLookup = new SessionHandlers({
      store,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      broadcast,
      resolveBookRoot: (bookId) =>
        bookId === 'other-book-id' ? otherBookRoot : null,
    })
    // Seed one session directly via store so listByBook has something to return.
    const seeded = store.createInBook({
      bookRoot: otherBookRoot,
      bookId: 'other-book-id',
      title: 'pre-seeded',
    })

    const refs = await handlersWithLookup.listByBook({ bookId: 'other-book-id' })
    expect(refs.length).toBe(1)
    expect(refs[0]!.id).toBe(seeded.id)
    expect(refs[0]!.bookId).toBe('other-book-id')
  })

  it('create-in-book resolves via resolveBookRoot injection when book is not current', async () => {
    const otherBookRoot = join(tmp, 'other-book-create')
    mkdirSync(join(otherBookRoot, '.swarm'), { recursive: true })
    // current STAYS null.
    const handlersWithLookup = new SessionHandlers({
      store,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      broadcast,
      resolveBookRoot: (bookId) =>
        bookId === 'other-book-id' ? otherBookRoot : null,
    })

    const ref = await handlersWithLookup.createInBook({ bookId: 'other-book-id' })
    expect(ref.scope).toBe('book')
    expect(ref.bookId).toBe('other-book-id')
    expect(broadcast).toHaveBeenCalledWith('event:session-created', { ref })
  })

  it('read returns full session for scratch', async () => {
    const ref = await handlers.createScratch({})
    const session = await handlers.read({ id: ref.id })
    expect(session.id).toBe(ref.id)
  })

  it('read throws for unknown id', async () => {
    await expect(handlers.read({ id: 'session-fake-000000' })).rejects.toThrow(/not found/i)
  })

  it('append-message returns user + assistant, broadcasts session-updated', async () => {
    const ref = await handlers.createScratch({})
    broadcast.mockClear()
    const result = await handlers.appendMessage({ sessionId: ref.id, text: '帮我看一下' })
    expect(result.userMsg.role).toBe('user')
    expect(result.assistantMsg.role).toBe('assistant')
    expect(result.assistantMsg.content).toBe('mocked reply')
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-updated',
      expect.objectContaining({ id: ref.id }),
    )
  })

  it('append-message passes prior session.messages as multi-turn LLM context', async () => {
    const ref = await handlers.createScratch({})
    // Pre-seed two prior user/assistant turns by appending directly to the store
    // (bypass handler so we can isolate "what does handler do with existing history")
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'first user',
      assistantText: 'first assistant',
    })
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'second user',
      assistantText: 'second assistant',
    })

    // Replace pipelineHost.buildLLMClient with a spy that captures the chat() call
    let capturedMessages: { role: string; content: string }[] | null = null
    pipelineHost.buildLLMClient = () => ({
      chat: async (req: { messages: { role: string; content: string }[] }) => {
        capturedMessages = req.messages
        return {
          content: 'third assistant',
          tokens: { prompt: 10, completion: 5 },
        }
      },
    }) as never

    await handlers.appendMessage({ sessionId: ref.id, text: 'third user' })

    // Expect: 1 system + 2 prior user + 2 prior assistant + 1 new user = 6 messages
    expect(capturedMessages).not.toBeNull()
    expect(capturedMessages!.length).toBe(6)
    expect(capturedMessages![0]!.role).toBe('system')
    expect(capturedMessages![1]).toEqual({ role: 'user', content: 'first user' })
    expect(capturedMessages![2]).toEqual({ role: 'assistant', content: 'first assistant' })
    expect(capturedMessages![3]).toEqual({ role: 'user', content: 'second user' })
    expect(capturedMessages![4]).toEqual({ role: 'assistant', content: 'second assistant' })
    expect(capturedMessages![5]).toEqual({ role: 'user', content: 'third user' })
  })

  it('append-message caps history at last 20 user/assistant pairs', async () => {
    const ref = await handlers.createScratch({})
    // Pre-seed 25 turns
    for (let i = 0; i < 25; i++) {
      store.appendMessages({
        id: ref.id,
        scope: 'scratch',
        userText: `u${i}`,
        assistantText: `a${i}`,
      })
    }
    let capturedMessages: { role: string; content: string }[] | null = null
    pipelineHost.buildLLMClient = () => ({
      chat: async (req: { messages: { role: string; content: string }[] }) => {
        capturedMessages = req.messages
        return { content: 'reply', tokens: { prompt: 1, completion: 1 } }
      },
    }) as never

    await handlers.appendMessage({ sessionId: ref.id, text: 'new' })

    // Expect: 1 system + last 20 user + last 20 assistant + 1 new user = 42
    expect(capturedMessages!.length).toBe(42)
    expect(capturedMessages![0]!.role).toBe('system')
    // First captured user/assistant pair should be u5/a5 (since we kept last 20 pairs of 25)
    expect(capturedMessages![1]).toEqual({ role: 'user', content: 'u5' })
    expect(capturedMessages![2]).toEqual({ role: 'assistant', content: 'a5' })
    expect(capturedMessages![capturedMessages!.length - 1]).toEqual({
      role: 'user',
      content: 'new',
    })
  })

  it('append-message errors if no active provider', async () => {
    providerStore.getActive = () => null
    const ref = await handlers.createScratch({})
    await expect(handlers.appendMessage({ sessionId: ref.id, text: 'hi' })).rejects.toThrow(
      /no active provider/i,
    )
  })

  it('append-message errors if session id not found', async () => {
    await expect(
      handlers.appendMessage({ sessionId: 'session-fake-000000', text: 'hi' }),
    ).rejects.toThrow(/not found/i)
  })

  it('rewind-to drops the target message, following messages, and linked events', async () => {
    const ref = await handlers.createScratch({})
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'u1',
      assistantText: 'a1',
    })
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'u2',
      assistantText: 'a2',
    })
    const before = store.read({ id: ref.id, scope: 'scratch' })!
    const targetId = before.messages[2]!.id
    broadcast.mockClear()

    const updated = await handlers.rewindTo({ sessionId: ref.id, messageId: targetId })

    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(updated.messageCount).toBe(2)
    expect(session.messages.map((m) => m.content)).toEqual(['u1', 'a1'])
    expect(session.messages.some((m) => m.id === targetId)).toBe(false)
    expect(session.events).toHaveLength(3)
    expect(session.events.map((e) => e.refMessageId)).toEqual([
      before.messages[0]!.id,
      before.messages[1]!.id,
      before.messages[1]!.id,
    ])
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-updated',
      expect.objectContaining({ id: ref.id, ref: expect.objectContaining({ messageCount: 2 }) }),
    )
  })

  it('regenerate-last throws when no assistant message exists', async () => {
    const ref = await handlers.createScratch({})
    const appended = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'user only',
      assistantText: 'remove me',
    })
    store.dropMessagesAfter({
      id: ref.id,
      scope: 'scratch',
      messageId: appended.assistantMsg.id,
      inclusive: true,
    })

    await expect(handlers.regenerateLast({ sessionId: ref.id })).rejects.toThrow(
      /No assistant message/,
    )
  })

  it('regenerate-last keeps the prior assistant as a version and broadcasts update', async () => {
    const ref = await handlers.createScratch({})
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'u1',
      assistantText: 'a1',
    })
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'u2',
      assistantText: 'stale assistant',
    })
    pipelineHost.buildLLMClient = vi.fn(() => ({
      chat: async () => ({
        content: 'regenerated assistant',
        provider: 'mock',
        model: 'gpt-mock',
        durationMs: 1,
        usage: { prompt: 7, completion: 2 },
      }),
    })) as never
    broadcast.mockClear()

    const result = await handlers.regenerateLast({ sessionId: ref.id })

    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(result.assistantMsg.content).toBe('regenerated assistant')
    expect(session.messages.map((m) => m.content)).toEqual([
      'u1',
      'a1',
      'u2',
      'stale assistant',
      'regenerated assistant',
    ])
    const versions = session.messages.filter((m) => m.versionGroupId)
    expect(versions).toHaveLength(2)
    expect(versions[0]!.versionGroupId).toBe(versions[1]!.versionGroupId)
    expect(versions.map((m) => m.versionIndex)).toEqual([0, 1])
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-updated',
      expect.objectContaining({ id: ref.id }),
    )
  })

  it('regenerate-last first time creates a group with prior assistant as v0 and new as v1', async () => {
    const ref = await handlers.createScratch({})
    await handlers.appendMessage({ sessionId: ref.id, text: 'user input' })
    const sessionBefore = await handlers.read({ id: ref.id })
    const oldAssistant = sessionBefore.messages.find((m) => m.role === 'assistant')!
    expect(oldAssistant.versionGroupId).toBeUndefined()

    pipelineHost.buildLLMClient = () => ({
      chat: async () => ({
        content: 'regenerated reply',
        tokens: { prompt: 5, completion: 5 },
      }),
    }) as never

    await handlers.regenerateLast({ sessionId: ref.id })
    const sessionAfter = await handlers.read({ id: ref.id })
    const assistants = sessionAfter.messages.filter((m) => m.role === 'assistant')
    expect(assistants.length).toBe(2)
    expect(assistants[0]!.versionGroupId).toBeDefined()
    expect(assistants[0]!.versionGroupId).toBe(assistants[1]!.versionGroupId)
    expect(assistants[0]!.versionIndex).toBe(0)
    expect(assistants[1]!.versionIndex).toBe(1)
    expect(sessionAfter.activeVersionByGroup?.[assistants[0]!.versionGroupId!]).toBe(1)
  })

  it('set-active-version IPC mutates active and broadcasts session-updated', async () => {
    const ref = await handlers.createScratch({})
    await handlers.appendMessage({ sessionId: ref.id, text: 'hi' })
    pipelineHost.buildLLMClient = () => ({
      chat: async () => ({
        content: 'regen',
        tokens: { prompt: 3, completion: 3 },
      }),
    }) as never
    await handlers.regenerateLast({ sessionId: ref.id })
    const session = await handlers.read({ id: ref.id })
    const grp = session.messages.find((m) => m.versionGroupId)!.versionGroupId!

    broadcast.mockClear()
    await handlers.setActiveVersion({ sessionId: ref.id, versionGroupId: grp, versionIndex: 0 })
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-updated',
      expect.objectContaining({ id: ref.id }),
    )
    const updated = await handlers.read({ id: ref.id })
    expect(updated.activeVersionByGroup?.[grp]).toBe(0)
  })

  it('appendMessage and regenerate-last use ACTIVE version content for multi-turn LLM context', async () => {
    const ref = await handlers.createScratch({})
    await handlers.appendMessage({ sessionId: ref.id, text: 'first user' })
    pipelineHost.buildLLMClient = () => ({
      chat: async () => ({
        content: 'second-assistant-v2',
        tokens: { prompt: 1, completion: 1 },
      }),
    }) as never
    await handlers.regenerateLast({ sessionId: ref.id })
    const session1 = await handlers.read({ id: ref.id })
    const grp = session1.messages.find((m) => m.versionGroupId)!.versionGroupId!
    await handlers.setActiveVersion({ sessionId: ref.id, versionGroupId: grp, versionIndex: 0 })

    let capturedMessages: { role: string; content: string }[] | null = null
    pipelineHost.buildLLMClient = () => ({
      chat: async (req: { messages: { role: string; content: string }[] }) => {
        capturedMessages = req.messages
        return { content: 'third', tokens: { prompt: 1, completion: 1 } }
      },
    }) as never
    await handlers.appendMessage({ sessionId: ref.id, text: 'second user' })

    expect(capturedMessages).not.toBeNull()
    const assistantInLlm = capturedMessages!.find((m) => m.role === 'assistant')
    expect(assistantInLlm).toBeDefined()
    expect(assistantInLlm!.content).not.toBe('second-assistant-v2')
  })

  it('edit-and-resend excludes the dropped assistant from LLM history (no continuation leak)', async () => {
    const ref = await handlers.createScratch({})
    const appended = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'original',
      assistantText: 'DROPPED assistant — must NOT leak into resend history',
    })

    let capturedMessages: { role: string; content: string }[] | null = null
    pipelineHost.buildLLMClient = () => ({
      chat: async (req: { messages: { role: string; content: string }[] }) => {
        capturedMessages = req.messages
        return { content: 'new reply', tokens: { prompt: 1, completion: 1 } }
      },
    }) as never

    await handlers.editAndResend({
      sessionId: ref.id,
      messageId: appended.userMsg.id,
      newContent: 'edited',
    })

    expect(capturedMessages).not.toBeNull()
    const roles = capturedMessages!.map((m) => m.role)
    expect(roles).toEqual(['system', 'user'])
    expect(capturedMessages![1]!.content).toBe('edited')
    expect(capturedMessages!.some((m) => m.content.includes('DROPPED assistant'))).toBe(false)
  })

  it('regenerate-last excludes the prior assistant from LLM history (no continuation leak)', async () => {
    const ref = await handlers.createScratch({})
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'Hello?',
      assistantText: 'PRIOR assistant — should NOT leak into retry history',
    })

    let capturedMessages: { role: string; content: string }[] | null = null
    pipelineHost.buildLLMClient = () => ({
      chat: async (req: { messages: { role: string; content: string }[] }) => {
        capturedMessages = req.messages
        return { content: 'fresh retry', tokens: { prompt: 1, completion: 1 } }
      },
    }) as never

    await handlers.regenerateLast({ sessionId: ref.id })

    expect(capturedMessages).not.toBeNull()
    // System + user only — the prior assistant must not be in the prompt.
    const roles = capturedMessages!.map((m) => m.role)
    expect(roles).toEqual(['system', 'user'])
    expect(capturedMessages!.some((m) => m.content.includes('PRIOR assistant'))).toBe(false)
  })

  it('edit-and-resend updates user content, drops the prior assistant, and appends a new assistant', async () => {
    const ref = await handlers.createScratch({})
    const appended = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'old user',
      assistantText: 'old assistant',
    })
    pipelineHost.buildLLMClient = vi.fn(() => ({
      chat: async () => ({
        content: 'new assistant',
        provider: 'mock',
        model: 'gpt-mock',
        durationMs: 1,
        usage: { prompt: 6, completion: 3 },
      }),
    })) as never

    const result = await handlers.editAndResend({
      sessionId: ref.id,
      messageId: appended.userMsg.id,
      newContent: 'edited user',
    })

    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(result.editedMsg.content).toBe('edited user')
    expect(result.assistantMsg.content).toBe('new assistant')
    expect(session.messages.map((m) => m.content)).toEqual(['edited user', 'new assistant'])
  })

  it('edit-and-resend throws when targeting an assistant message', async () => {
    const ref = await handlers.createScratch({})
    const appended = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'user',
      assistantText: 'assistant',
    })

    await expect(
      handlers.editAndResend({
        sessionId: ref.id,
        messageId: appended.assistantMsg.id,
        newContent: 'edited assistant',
      }),
    ).rejects.toThrow(/user message/i)
  })

  it('edit-and-resend throws when no active provider is configured', async () => {
    const ref = await handlers.createScratch({})
    const appended = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'user',
      assistantText: 'assistant',
    })
    providerStore.getActive = () => null

    await expect(
      handlers.editAndResend({
        sessionId: ref.id,
        messageId: appended.userMsg.id,
        newContent: 'edited user',
      }),
    ).rejects.toThrow(/No active provider configured/)
  })

  it('rename updates title and broadcasts session-updated', async () => {
    const ref = await handlers.createScratch({})
    broadcast.mockClear()
    const updated = await handlers.rename({ id: ref.id, title: 'renamed' })
    expect(updated.title).toBe('renamed')
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-updated',
      expect.objectContaining({ id: ref.id }),
    )
  })

  it('delete removes session and broadcasts session-deleted', async () => {
    const ref = await handlers.createScratch({})
    broadcast.mockClear()
    await handlers.delete({ id: ref.id })
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-deleted',
      expect.objectContaining({ id: ref.id, scope: 'scratch', bookId: null }),
    )
    expect(await handlers.listScratch()).toEqual([])
  })
})
