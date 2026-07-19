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
    }, null)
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
    }, null)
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
    const res = h.seed(e, 'b')
    expect(res.ok).toBe(true)
    expect(res.seeded).toBeGreaterThan(0)
    expect(h.read('b', 'codex:character:lin')?.name).toBe('林')
    expect((e.sender.send as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith(
      'event:codex-changed',
      expect.objectContaining({ reason: 'seed' }),
    )
    // codexSeeded flip + persist delegated to the Pipeline via the callback.
    expect(markCodexSeeded).toHaveBeenCalledWith('b')
    expect(res.markedSeeded).toBe(true)
  })

  it('seed does not flip codexSeeded when nothing was seeded (empty state)', () => {
    const markCodexSeeded = vi.fn()
    const d = makeDeps({
      stateOverride: emptyRuntimeState(),
      markCodexSeeded,
    })
    const h = new CodexHandlers(d)
    const e = fakeEvent()
    const res = h.seed(e, 'b')
    expect(res.ok).toBe(true)
    expect(res.seeded).toBe(0)
    expect(markCodexSeeded).not.toHaveBeenCalled()
  })

  it('seed-status eligible with create counts; never BookSummary', () => {
    const d = makeDeps()
    const h = new CodexHandlers(d)
    const status = h.seedStatus('b')
    expect(status.status).toBe('eligible')
    expect(status.counts.create).toBeGreaterThan(0)
    expect(status).not.toHaveProperty('bookId')
    expect(status).not.toHaveProperty('title')
    expect(status).not.toHaveProperty('path')
  })

  it('seed marks codexSeeded when create=0 but candidates already covered (#103118)', () => {
    const markCodexSeeded = vi.fn()
    const d = makeDeps({ markCodexSeeded })
    const h = new CodexHandlers(d)
    const e = fakeEvent()
    // First seed creates entries + marks
    expect(h.seed(e, 'b').ok).toBe(true)
    markCodexSeeded.mockClear()
    // Simulate flag not yet flipped in runtime (stale state) but entries present
    const state = d.getRuntimeState('b')!
    state.codexSeeded = false
    const second = h.seed(e, 'b')
    expect(second.ok).toBe(true)
    expect(second.seeded).toBe(0)
    expect(second.markedSeeded).toBe(true)
    expect(markCodexSeeded).toHaveBeenCalledWith('b')
  })

  it('seed-status blocked + seed zero-writes on orphan secret', () => {
    const markCodexSeeded = vi.fn()
    const d = makeDeps({ markCodexSeeded })
    d.store.create({
      kind: 'secret',
      id: 'codex:secret:orphan',
      name: '孤儿',
      legacyKeys: ['secrets/orphan'],
      data: { text: 'x', secretKind: 'other', status: 'hidden', clues: [] },
    }, 'manual')
    const h = new CodexHandlers(d)
    const status = h.seedStatus('b')
    expect(status.status).toBe('blocked')
    expect(status.blockers.some((b) => b.code === 'orphan_secret')).toBe(true)
    const before = d.store.list().length
    const res = h.seed(fakeEvent(), 'b')
    expect(res.ok).toBe(false)
    expect(d.store.list()).toHaveLength(before)
    expect(markCodexSeeded).not.toHaveBeenCalled()
  })

  it('G: seed fails safely when store missing; re-plans between status and accept', () => {
    const markCodexSeeded = vi.fn()
    const d = makeDeps({ markCodexSeeded })
    const h = new CodexHandlers({
      ...d,
      getCodexStore: () => null,
    })
    const missing = h.seed(fakeEvent(), 'b')
    expect(missing.ok).toBe(false)
    expect(missing.code).toBe('no_store')
    expect(missing.markedSeeded).toBe(false)

    // status eligible → mutate store → accept still ok via replan
    const h2 = new CodexHandlers(d)
    expect(h2.seedStatus('b').status).toBe('eligible')
    // Pre-create entries as if another path wrote them
    d.store.create({
      kind: 'character',
      id: 'codex:character:lin',
      name: '林',
      legacyKeys: ['characters/lin'],
      data: { role: 'protagonist', knownInfo: [], unknownInfo: [], behavioralConstraints: [] },
    }, 'migrated')
    const res = h2.seed(fakeEvent(), 'b')
    expect(res.ok).toBe(true)
    expect(res.markedSeeded).toBe(true)
  })

  it('delete returns an integrity report', () => {
    const d = makeDeps()
    const h = new CodexHandlers(d)
    const e = fakeEvent()
    const created = h.upsert(e, 'b', {
      kind: 'glossary',
      id: 'codex:glossary:g',
      name: 'g',
      data: { fields: {} },
    }, null)
    ;(e.sender.send as ReturnType<typeof vi.fn>).mockClear()
    const res = h.delete(e, 'b', 'codex:glossary:g', created.version)
    expect(res.deleted).toBe(true)
    expect(res.report.internalDangling).toEqual([])
    expect(d.store.get(created.id)?.status).toBe('archived')
    expect(e.sender.send).toHaveBeenCalledWith(
      'event:codex-changed',
      { bookId: 'b', changedIds: [created.id], reason: 'archive' },
    )

    ;(e.sender.send as ReturnType<typeof vi.fn>).mockClear()
    const noOp = h.delete(e, 'b', created.id, created.version + 1)
    expect(noOp.deleted).toBe(false)
    expect(e.sender.send).not.toHaveBeenCalled()
    expect(d.store.get(created.id)?.version).toBe(created.version + 1)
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
    const v1 = h.upsert(e, 'b', input, null)
    expect(v1.version).toBe(1)
    // OCC update must pass the version the caller actually read (not null).
    const v2 = h.upsert(e, 'b', { ...input, data: { fields: { 影: '杀手网络' } } }, v1.version)
    expect(v2.version).toBe(2)
    const refs = h.history('b', v2.id)
    expect(refs.length).toBeGreaterThanOrEqual(1)
    expect(refs[0]).toMatchObject({ id: v2.id, version: 1 })
  })

  // ── cross-observation E2E (tuna fast-follow #2) ──────────────────────────
  // Prove CodexHandlers and the Pipeline share ONE store instance: writes in
  // either direction are immediately visible to the other. The makeDeps
  // harness injects the same store into getCodexStore (the BookManager
  // surface the handler reads) — this is the exact wiring main/index.ts
  // builds (bookManager.getCurrent().codexStore). No second self-loaded copy.
  describe('cross-observation: IPC ↔ Pipeline share one store', () => {
    it('IPC → Pipeline: codex:upsert write is visible to the injected (BookManager-held) store', () => {
      const d = makeDeps()
      const h = new CodexHandlers(d)
      const e = fakeEvent()
      const saved = h.upsert(e, 'b', {
        kind: 'character',
        name: '苏',
        data: { role: 'ally' },
      }, null)
      // The store the Pipeline reads (d.store === getCodexStore('b')) sees
      // the IPC write without a reload.
      const injected = d.getCodexStore('b')
      expect(injected).toBe(d.store)
      expect(injected?.get(saved.id)?.name).toBe('苏')
    })

    it('Pipeline → IPC: store.applyOps write is visible to codex:list handler', () => {
      const d = makeDeps()
      const h = new CodexHandlers(d)
      // Simulate a Pipeline approve path: the reconciler emits codexOps and
      // Pipeline.approve applies them via store.applyOps (the real write
      // surface — fs-codex-store.ts:180). Apply a character upsert through
      // the shared store directly (same as Pipeline would).
      d.store.applyOps(
        [
          {
            type: 'upsert',
            expectedVersion: null,
            entry: {
              kind: 'character',
              id: 'codex:character:mu',
              name: '慕',
              legacyKeys: ['characters/mu'],
              data: { role: 'minor' },
            },
          },
        ],
        'extracted',
      )
      // The IPC handler's list() — reading the SAME store — sees it.
      const list = h.list('b')
      expect(list.find((e) => e.id === 'codex:character:mu')).toMatchObject({
        name: '慕',
        kind: 'character',
      })
      // And read() by id resolves it too.
      expect(h.read('b', 'codex:character:mu')?.name).toBe('慕')
    })
  })
})
