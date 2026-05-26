import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventBus } from '@muses/writing-core'
import { SessionStore } from '../sessions/session-store'
import { SessionHandlers } from './session-handlers'

describe('SessionHandlers.adoptToBook', () => {
  let tmp: string
  let store: SessionStore
  let bus: EventBus
  let bookManager: { getCurrent: () => { summary: { path: string; bookId: string } } | null }
  let providerStore: { getActive: () => { id: string; defaultModel: string; temperature: number } | null }
  let pipelineHost: { buildAgentRuntime: () => never }
  let bookManagerCreate: ReturnType<typeof vi.fn>
  let broadcast: ReturnType<typeof vi.fn>
  let handlers: SessionHandlers

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-adopt-test-'))
    store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    bus = new EventBus()
    bookManager = { getCurrent: () => null }
    providerStore = { getActive: () => ({ id: 'provider-1', defaultModel: 'gpt', temperature: 0.7 }) }
    pipelineHost = {
      buildAgentRuntime: () => {
        throw new Error('not used in adopt tests')
      },
    }
    broadcast = vi.fn()
    bookManagerCreate = vi.fn().mockImplementation(async (input: { bookTitle: string }) => {
      const bookRoot = join(tmp, `book-${input.bookTitle.replace(/\s+/g, '-')}`)
      mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
      return { path: bookRoot, bookId: 'newbook-1', bookTitle: input.bookTitle }
    })
    handlers = new SessionHandlers({
      store,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
      bookManagerCreate,
    })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('happy path: moves scratch session file to book + updates scope', async () => {
    const scratch = await handlers.createScratch({ title: 'idea' })
    broadcast.mockClear()
    const result = await handlers.adoptToBook({
      sessionId: scratch.id,
      bookCreate: { path: '', bookTitle: 'New Book', genre: '玄幻', platform: '起点', targetChapters: 300, chapterWordCount: 2000 } as never,
    })
    expect(result.book.bookId).toBe('newbook-1')
    expect(result.sessionId).toBe(scratch.id)
    expect(existsSync(join(tmp, 'scratch-sessions', `${scratch.id}.json`))).toBe(false)
    expect(existsSync(join(result.book.path, '.swarm', 'sessions', `${scratch.id}.json`))).toBe(true)
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-deleted',
      expect.objectContaining({ id: scratch.id, scope: 'scratch' }),
    )
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-created',
      expect.objectContaining({ ref: expect.objectContaining({ scope: 'book' }) }),
    )
    expect(result.book.path).toBe(join(tmp, 'book-New-Book'))
    expect(result.book.bookId).toBe('newbook-1')
  })

  it('rolls back when book creation fails: scratch session unchanged', async () => {
    bookManagerCreate.mockRejectedValueOnce(new Error('book create failed'))
    const scratch = await handlers.createScratch({})
    await expect(
      handlers.adoptToBook({
        sessionId: scratch.id,
        bookCreate: { path: '', bookTitle: 'X', genre: '玄幻', platform: '起点', targetChapters: 300, chapterWordCount: 2000 } as never,
      }),
    ).rejects.toThrow(/book create failed/)
    expect(existsSync(join(tmp, 'scratch-sessions', `${scratch.id}.json`))).toBe(true)
  })

  it('rejects when sessionId is not a scratch session', async () => {
    await expect(
      handlers.adoptToBook({
        sessionId: 'session-notexisting-x',
        bookCreate: { path: '', bookTitle: 'X', genre: '玄幻', platform: '起点', targetChapters: 300, chapterWordCount: 2000 } as never,
      }),
    ).rejects.toThrow(/scratch session not found/i)
  })
})
