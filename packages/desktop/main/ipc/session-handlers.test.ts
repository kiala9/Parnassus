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
  let pipelineHost: { buildSubagentClient: () => SubagentClient }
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
    pipelineHost = { buildSubagentClient: () => makeMockSubagent() }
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
    expect(result.assistantMsg.content).toBe('mocked assistant reply')
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-updated',
      expect.objectContaining({ id: ref.id }),
    )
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
