import { describe, expect, it } from 'vitest'
import { authorCodexId, type AuthorCodexCallIdentity } from './author-codex-identity'

const BASE: AuthorCodexCallIdentity = {
  bookId: 'book-1',
  sessionId: 'sess-1',
  assistantMsgId: 'msg-1',
  toolCallId: 'call-1',
}

/** Every generated id must be usable as a single path segment. */
const PATH_SAFE = /^[a-z]+-[0-9a-f]{32}$/

/**
 * Built rather than written as a literal: a raw NUL in source makes git treat
 * the file as binary.
 */
const NUL = String.fromCharCode(0)
const SPACE = String.fromCharCode(32)

describe('authorCodexId', () => {
  it('is deterministic for identical call coordinates', () => {
    expect(authorCodexId('transaction', BASE)).toBe(authorCodexId('transaction', BASE))
    expect(authorCodexId('secret', BASE)).toBe(authorCodexId('secret', BASE))
    expect(authorCodexId('clue', BASE)).toBe(authorCodexId('clue', BASE))
  })

  it('separates domains so a transaction and its entity never share a name', () => {
    const tx = authorCodexId('transaction', BASE)
    const secret = authorCodexId('secret', BASE)
    const clue = authorCodexId('clue', BASE)
    expect(new Set([tx, secret, clue]).size).toBe(3)
  })

  it('changes when any single coordinate changes', () => {
    const baseline = authorCodexId('transaction', BASE)
    const variants: AuthorCodexCallIdentity[] = [
      { ...BASE, bookId: 'book-2' },
      { ...BASE, sessionId: 'sess-2' },
      { ...BASE, assistantMsgId: 'msg-2' },
      { ...BASE, toolCallId: 'call-2' },
    ]
    for (const variant of variants) {
      expect(authorCodexId('transaction', variant)).not.toBe(baseline)
    }
  })

  it('is length-prefixed, so field boundaries cannot be shifted to collide', () => {
    // Without length prefixing these two tuples would concatenate identically.
    const left = authorCodexId('transaction', { ...BASE, sessionId: 'ab', assistantMsgId: 'c' })
    const right = authorCodexId('transaction', { ...BASE, sessionId: 'a', assistantMsgId: 'bc' })
    expect(left).not.toBe(right)
  })

  it('never lets hostile input reach the id', () => {
    const hostile = authorCodexId('transaction', {
      bookId: 'book-1',
      sessionId: '../../escape',
      assistantMsgId: 'C:\\Windows\\system32',
      toolCallId: `a/b/c:${SPACE}${NUL}${SPACE}x`,
    })
    expect(hostile).toMatch(PATH_SAFE)
    for (const bad of ['..', '/', '\\', ':', SPACE, NUL]) {
      expect(hostile).not.toContain(bad)
    }
  })

  it('emits a path-safe shape for ordinary input too', () => {
    expect(authorCodexId('transaction', BASE)).toMatch(PATH_SAFE)
    expect(authorCodexId('secret', BASE)).toMatch(PATH_SAFE)
  })

  it('rejects blank coordinates rather than silently widening the id space', () => {
    const fields: Array<keyof AuthorCodexCallIdentity> = [
      'bookId',
      'sessionId',
      'assistantMsgId',
      'toolCallId',
    ]
    for (const field of fields) {
      expect(() => authorCodexId('transaction', { ...BASE, [field]: '' })).toThrow(field)
      expect(() => authorCodexId('transaction', { ...BASE, [field]: '   ' })).toThrow(field)
    }
  })
})
