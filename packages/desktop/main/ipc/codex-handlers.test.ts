import { describe, it, expect, vi, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptyRuntimeState, CharacterSchema } from '@muses/writing-contracts'
import { CodexHandlers } from './codex-handlers.js'

const dirs: string[] = []
function deps() {
  const root = mkdtempSync(join(tmpdir(), 'codex-h-'))
  dirs.push(root)
  const state = emptyRuntimeState()
  state.characters = [CharacterSchema.parse({ id: 'lin', name: '林', role: 'protagonist' })]
  return { getBookRoot: () => root, getRuntimeState: () => state }
}
function fakeEvent() {
  return { sender: { send: vi.fn() } } as unknown as Electron.IpcMainInvokeEvent
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('CodexHandlers', () => {
  it('upsert → list round-trips and broadcasts', () => {
    const h = new CodexHandlers(deps())
    const e = fakeEvent()
    const saved = h.upsert(e, 'b', {
      kind: 'glossary',
      name: '暗影',
      data: { fields: { 暗影: '杀手网络' } },
    })
    expect(saved.kind).toBe('glossary')
    expect(h.list('b')).toHaveLength(1)
    expect((e.sender.send as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith(
      'event:codex-changed',
      expect.objectContaining({ reason: 'upsert' }),
    )
  })

  it('seed writes migrated entries and reports the count', () => {
    const h = new CodexHandlers(deps())
    const e = fakeEvent()
    const { seeded } = h.seed(e, 'b')
    expect(seeded).toBeGreaterThan(0)
    expect(h.read('b', 'codex:character:lin')?.name).toBe('林')
    expect((e.sender.send as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith(
      'event:codex-changed',
      expect.objectContaining({ reason: 'seed' }),
    )
  })

  it('delete returns an integrity report', () => {
    const h = new CodexHandlers(deps())
    const e = fakeEvent()
    h.upsert(e, 'b', {
      kind: 'glossary',
      id: 'codex:glossary:g',
      name: 'g',
      data: { fields: {} },
    })
    const res = h.delete(e, 'b', 'codex:glossary:g')
    expect(res.deleted).toBe(true)
    expect(res.report.internalDangling).toEqual([])
  })

  it('integrity returns the dangling-id report', () => {
    const h = new CodexHandlers(deps())
    expect(h.integrity('b').internalDangling).toEqual([])
  })

  it('history returns refs for a versioned entry', () => {
    const h = new CodexHandlers(deps())
    const e = fakeEvent()
    // Upsert with an explicit id twice: the second upsert archives v1
    // into .history, so history() returns the v1 ref while the live
    // entry is v2.
    const input = {
      kind: 'glossary' as const,
      id: 'codex:glossary:ying',
      name: '影',
      data: { fields: { 影: '组织' } },
    }
    const v1 = h.upsert(e, 'b', input)
    expect(v1.version).toBe(1)
    const v2 = h.upsert(e, 'b', { ...input, data: { fields: { 影: '杀手网络' } } })
    expect(v2.version).toBe(2)
    const refs = h.history('b', v2.id)
    expect(refs.length).toBeGreaterThanOrEqual(1)
    expect(refs[0]).toMatchObject({ id: v2.id, version: 1 })
  })
})
