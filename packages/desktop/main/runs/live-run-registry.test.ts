import { describe, expect, it, vi } from 'vitest'
import { LiveRunRegistry, type LiveRun } from './live-run-registry.js'

const run = (over: Partial<LiveRun> = {}): LiveRun =>
  ({ type: 'chapter-write', id: 'r1', bookId: 'b1', chapter: 2, status: 'running', startedAt: 1, ...over } as LiveRun)

describe('LiveRunRegistry', () => {
  it('upsert adds a run and bumps version; list reflects it', () => {
    const seen: any[] = []
    const r = new LiveRunRegistry(d => seen.push(d))
    r.upsert(run())
    expect(r.list().runs).toHaveLength(1)
    expect(r.list().snapshotVersion).toBe(1)
    expect(seen.at(-1)).toMatchObject({ version: 1, kind: 'upsert' })
  })

  it('patch updates fields without replacing identity; no-op on unknown id', () => {
    const r = new LiveRunRegistry(() => {})
    r.upsert(run())
    r.patch('r1', { phase: 'compose' })
    expect((r.list().runs[0] as any).phase).toBe('compose')
    const v = r.version()
    r.patch('nope', { phase: 'x' })
    expect(r.version()).toBe(v) // unknown → no bump
  })

  it('block sets status+reason', () => {
    const r = new LiveRunRegistry(() => {})
    r.upsert(run())
    r.block('r1', 'stale-base')
    expect(r.list().runs[0]).toMatchObject({ status: 'blocked', blockReason: 'stale-base' })
  })

  it('finish marks done+endedAt but keeps the card; remove deletes it', () => {
    const r = new LiveRunRegistry(() => {})
    r.upsert(run())
    r.finish('r1', 'done')
    expect(r.list().runs[0]).toMatchObject({ status: 'done' })
    expect((r.list().runs[0] as any).endedAt).toBeGreaterThan(0)
    r.remove('r1')
    expect(r.list().runs).toHaveLength(0)
  })

  it('every mutation emits a monotonically increasing version', () => {
    const seen: any[] = []
    const r = new LiveRunRegistry(d => seen.push(d))
    r.upsert(run())
    r.patch('r1', { phase: 'a' })
    r.finish('r1', 'done')
    r.remove('r1')
    expect(seen.map(d => d.version)).toEqual([1, 2, 3, 4])
  })

  it('upsert clones the run — mutating the caller object does not change registry state', () => {
    const r = new LiveRunRegistry(() => {})
    const input = run()
    r.upsert(input)
    ;(input as any).phase = 'caller-mutated'
    expect((r.list().runs[0] as any).phase).toBeUndefined()
    expect(r.version()).toBe(1)
  })

  it('list() returns clones — mutating the returned array elements does not change registry state', () => {
    const r = new LiveRunRegistry(() => {})
    r.upsert(run())
    const snap = r.list()
    ;(snap.runs[0] as any).phase = 'egress-mutated'
    expect((r.list().runs[0] as any).phase).toBeUndefined()
    expect(r.version()).toBe(1)
  })

  it('onChange delta upsert run is a clone — mutating it does not change registry state', () => {
    const seen: any[] = []
    const r = new LiveRunRegistry(d => seen.push(d))
    r.upsert(run())
    const emitted = seen[0]
    ;(emitted.run as any).phase = 'delta-mutated'
    expect((r.list().runs[0] as any).phase).toBeUndefined()
    expect(r.version()).toBe(1)
  })

  it('patch cannot change run identity — id in patch data is stripped, Map key and run.id stay r1', () => {
    const seen: any[] = []
    const r = new LiveRunRegistry(d => seen.push(d))
    r.upsert(run())
    const vBefore = r.version()
    r.patch('r1', { id: 'r2', phase: 'compose' } as any)
    const list = r.list()
    expect(list.runs).toHaveLength(1)
    expect((list.runs[0] as any).id).toBe('r1')
    expect((list.runs[0] as any).phase).toBe('compose')
    expect(r.version()).toBe(vBefore + 1)
    r.remove('r1')
    expect(r.list().runs).toHaveLength(0)
    expect(seen.at(-1)).toMatchObject({ kind: 'remove', id: 'r1' })
  })
})