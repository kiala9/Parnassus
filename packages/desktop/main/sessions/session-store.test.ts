import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionStore } from './session-store'
import type { Session } from '../../shared/session'

describe('SessionStore', () => {
  let tmp: string
  let scratchDir: string
  let store: SessionStore

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-session-test-'))
    scratchDir = join(tmp, 'scratch-sessions')
    store = new SessionStore({ scratchRoot: scratchDir })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('creates a scratch session with auto-generated id', () => {
    const ref = store.createScratch({})
    expect(ref.scope).toBe('scratch')
    expect(ref.bookId).toBeNull()
    expect(ref.title).toBe('untitled')
    expect(ref.id).toMatch(/^session-/)
    expect(ref.messageCount).toBe(0)
    expect(existsSync(join(scratchDir, `${ref.id}.json`))).toBe(true)
  })

  it('creates a book session under the given book root', () => {
    const bookRoot = join(tmp, 'mybook')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    const ref = store.createInBook({ bookRoot, bookId: 'book-123' })
    expect(ref.scope).toBe('book')
    expect(ref.bookId).toBe('book-123')
    expect(existsSync(join(bookRoot, '.swarm', 'sessions', `${ref.id}.json`))).toBe(true)
  })

  it('list-scratch returns all scratch session refs sorted by updatedAt desc', () => {
    const a = store.createScratch({ title: 'a' })
    const b = store.createScratch({ title: 'b' })
    const refs = store.listScratch()
    expect(refs.map((r) => r.id)).toEqual([b.id, a.id])
  })

  it('list-by-book returns only that book\'s sessions', () => {
    const bookRoot = join(tmp, 'mybook')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    store.createInBook({ bookRoot, bookId: 'book-A' })
    store.createScratch({})
    const refs = store.listByBook({ bookRoot, bookId: 'book-A' })
    expect(refs.length).toBe(1)
    expect(refs[0]!.bookId).toBe('book-A')
  })

  it('read returns full Session including messages and events', () => {
    const ref = store.createScratch({})
    const session = store.read({ id: ref.id, scope: 'scratch' })
    expect(session).not.toBeNull()
    expect(session!.id).toBe(ref.id)
    expect(session!.messages).toEqual([])
    expect(session!.events).toEqual([])
  })

  it('read returns null for unknown id', () => {
    const session = store.read({ id: 'session-doesnotexist-123456', scope: 'scratch' })
    expect(session).toBeNull()
  })

  it('appendMessages adds user + assistant msgs, fires title autogen on first user msg', () => {
    const ref = store.createScratch({})
    const result = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: '帮我看一下这段过渡',
      assistantText: '试试以物写心',
      assistantTokens: { prompt: 12, completion: 8 },
      llmCallDetail: { model: 'gpt-mock', latencyMs: 1100, tokens: { prompt: 12, completion: 8 } },
    })
    expect(result.userMsg.role).toBe('user')
    expect(result.assistantMsg.role).toBe('assistant')
    expect(result.assistantMsg.tokens).toEqual({ prompt: 12, completion: 8 })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.messages.length).toBe(2)
    expect(session.events.length).toBe(3) // user-message, assistant-message, llm-call
    expect(session.title).toBe('帮我看一下这段过渡') // autogen from first user msg (<24 chars)
  })

  it('appendMessages truncates long titles to 24 chars + ellipsis', () => {
    const ref = store.createScratch({})
    const longText = '这是一段非常非常非常非常非常非常长的初始用户消息，远远超过24字符'
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: longText,
      assistantText: 'reply',
    })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title.length).toBe(25) // 24 chars + ellipsis
    expect(session.title.endsWith('…')).toBe(true)
  })

  it('does NOT change title if title is already user-set (not "untitled")', () => {
    const ref = store.createScratch({ title: 'my custom name' })
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'something',
      assistantText: 'reply',
    })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title).toBe('my custom name')
  })

  it('rename updates title and returns updated ref', () => {
    const ref = store.createScratch({})
    const renamed = store.rename({ id: ref.id, scope: 'scratch', title: 'new title' })
    expect(renamed.title).toBe('new title')
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title).toBe('new title')
  })

  it('delete removes the file and subsequent read returns null', () => {
    const ref = store.createScratch({})
    const path = join(scratchDir, `${ref.id}.json`)
    expect(existsSync(path)).toBe(true)
    store.delete({ id: ref.id, scope: 'scratch' })
    expect(existsSync(path)).toBe(false)
    expect(store.read({ id: ref.id, scope: 'scratch' })).toBeNull()
  })

  it('moveScratchToBook moves the file and updates scope/bookId in JSON', () => {
    const ref = store.createScratch({})
    const bookRoot = join(tmp, 'newbook')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    store.moveScratchToBook({ id: ref.id, bookRoot, bookId: 'book-NEW' })
    expect(existsSync(join(scratchDir, `${ref.id}.json`))).toBe(false)
    const moved = store.read({ id: ref.id, scope: 'book', bookRoot })
    expect(moved).not.toBeNull()
    expect(moved!.bookId).toBe('book-NEW')
    expect(moved!.scope).toBe('book')
    expect(moved!.systemPromptKey).toBe('book-revision')
  })

  it('returns null for corrupted JSON files (does not throw)', () => {
    const id = 'session-corrupt-123456'
    mkdirSync(scratchDir, { recursive: true })
    writeFileSync(join(scratchDir, `${id}.json`), '{not valid json')
    const session = store.read({ id, scope: 'scratch' })
    expect(session).toBeNull()
  })

  it('rejects ids with path traversal characters', () => {
    expect(() => store.read({ id: '../../../etc/passwd', scope: 'scratch' })).toThrow(/Invalid session id/)
    expect(() => store.read({ id: 'session-../../bad', scope: 'scratch' })).toThrow(/Invalid session id/)
    expect(() => store.delete({ id: 'session/../bad', scope: 'scratch' })).toThrow(/Invalid session id/)
    expect(() => store.rename({ id: '', scope: 'scratch', title: 'x' })).toThrow(/Invalid session id/)
  })
})
