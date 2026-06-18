import { describe, it, expect, vi, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptyRuntimeState, CharacterSchema } from '@muses/writing-contracts'
import { CodexStore } from '@muses/writing-core'
import { CodexHandlers, type CodexHandlersDeps } from './codex-handlers.js'

const dirs: string[] = []

function makeDeps(opts?: {
  stateOverride?: ReturnType<typeof emptyRuntimeState>
  markCodexSeeded?: ReturnType<typeof vi.fn>
}): CodexHandlersDeps & { store: CodexStore } {
  const root = mkdtempSync(join(tmpdir(), 'codex-h-'))
  dirs.push(root)
  // Single CodexStore instance — mirrors BookManager holding one store and
  // injecting it into both the Pipeline and the codex handlers. The handler
  // must NOT self-load a second instance.
  const store = CodexStore.load(root)
  const state = opts?.stateOverride ?? emptyRuntimeState()
  if (!opts?.stateOverride) {
    state.characters = [CharacterSchema.parse({ id: 'lin', name: '林', role: 'protagonist' })]
  }
  return {
    store,
    getCodexStore: () => store,
    getRuntimeState: () => state,
    markCodexSeeded: opts?.markCodexSeeded ?? vi.fn(),
  }
}
function fakeEvent() {
  return { sender: { send: vi.fn() } } as unknown as Electron.IpcMainInvokeEvent
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('CodexHandlers', () => {
  it('upsert → list round-trips and broadcasts', () => {
    const d = makeDeps()
    const h = new CodexHandlers(d)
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

  it('uses the injected store — writes are visible to the BookManager-held instance (single-store)', () => {
    const d = makeDeps()
    const h = new CodexHandlers(d)
    const e = fakeEvent()
    const saved = h.upsert(e, 'b', {
      kind: 'glossary',
      name: '影',
      data: { fields: { 影: '组织' } },
    })
    // The store the handler used IS the injected instance — no second
    // self-loaded copy. The Pipeline (which holds the same instance) sees
    // the write immediately.
    expect(d.getCodexStore('b')).toBe(d.store)
    expect(d.store.get(saved.id)?.name).toBe('影')
  })

  it('seed writes migrated entries, reports the count, and flips codexSeeded', () => {
    const markCodexSeeded = vi.fn()
    const d = makeDeps({ markCodexSeeded })
    const h = new CodexHandlers(d)
    const e = fakeEvent()
    const { seeded } = h.seed(e, 'b')
    expect(seeded).toBeGreaterThan(0)
    expect(h.read('b', 'codex:character:lin')?.name).toBe('林')
    expect((e.sender.send as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith(
      'event:codex-changed',
      expect.objectContaining({ reason: 'seed' }),
    )
    // codexSeeded flip + persist delegated to the Pipeline via the callback.
    expect(markCodexSeeded).toHaveBeenCalledWith('b')
  })

  it('seed does not flip codexSeeded when nothing was seeded (empty state)', () => {
    const markCodexSeeded = vi.fn()
    const d = makeDeps({
      stateOverride: emptyRuntimeState(),
      markCodexSeeded,
    })
    const h = new CodexHandlers(d)
    const e = fakeEvent()
    const { seeded } = h.seed(e, 'b')
    expect(seeded).toBe(0)
    expect(markCodexSeeded).not.toHaveBeenCalled()
  })

  it('delete returns an integrity report', () => {
    const d = makeDeps()
    const h = new CodexHandlers(d)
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
    const d = makeDeps()
    const h = new CodexHandlers(d)
    expect(h.integrity('b').internalDangling).toEqual([])
  })

  it('history returns refs for a versioned entry', () => {
    const d = makeDeps()
    const h = new CodexHandlers(d)
    const e = fakeEvent()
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
