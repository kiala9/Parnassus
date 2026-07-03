import type { Pipeline } from '@muses/writing-core'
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

describe('LiveRunRegistry pipeline side-table (SP-D Task 1)', () => {
  it('bindPipeline stores pipeline+bookId; pipelineFor returns the same instance', () => {
    const r = new LiveRunRegistry(() => {})
    r.upsert(run())
    const pipeline = {} as Pipeline
    r.bindPipeline('r1', pipeline, 'b1')
    const bound = r.pipelineFor('r1')
    expect(bound).toBeDefined()
    expect(bound!.pipeline).toBe(pipeline)
    expect(bound!.bookId).toBe('b1')
  })

  it('pipelineFor returns undefined for an unbound runId', () => {
    const r = new LiveRunRegistry(() => {})
    r.upsert(run())
    expect(r.pipelineFor('r1')).toBeUndefined()
  })

  it('unbindPipeline clears the binding', () => {
    const r = new LiveRunRegistry(() => {})
    r.upsert(run())
    r.bindPipeline('r1', {} as Pipeline, 'b1')
    r.unbindPipeline('r1')
    expect(r.pipelineFor('r1')).toBeUndefined()
  })

  it('hasBindingsForBook reflects live bindings per book (SP-K T2)', () => {
    const r = new LiveRunRegistry(() => {})
    r.upsert(run())
    expect(r.hasBindingsForBook('b1')).toBe(false)
    r.bindPipeline('r1', {} as Pipeline, 'b1')
    expect(r.hasBindingsForBook('b1')).toBe(true)
    expect(r.hasBindingsForBook('b2')).toBe(false)
    r.unbindPipeline('r1')
    expect(r.hasBindingsForBook('b1')).toBe(false)
  })

  it('unbindPipelinesForBook only clears that book (SP-K T3)', () => {
    const r = new LiveRunRegistry(() => {})
    r.upsert(run())
    r.upsert({ ...run(), id: 'r2' } as LiveRun)
    r.bindPipeline('r1', {} as Pipeline, 'b1')
    r.bindPipeline('r2', {} as Pipeline, 'b2')
    r.unbindPipelinesForBook('b1')
    expect(r.pipelineFor('r1')).toBeUndefined()
    expect(r.pipelineFor('r2')).toBeDefined()
    // Cards untouched — only bindings are released.
    expect(r.list().runs).toHaveLength(2)
  })

  it('remove also clears the pipeline binding (safety net)', () => {
    const r = new LiveRunRegistry(() => {})
    r.upsert(run())
    r.bindPipeline('r1', {} as Pipeline, 'b1')
    r.remove('r1')
    expect(r.pipelineFor('r1')).toBeUndefined()
  })

  it('pipeline handle never leaks into list() snapshot DTO', () => {
    const r = new LiveRunRegistry(() => {})
    r.upsert(run())
    r.bindPipeline('r1', {} as Pipeline, 'b1')
    const snap = r.list()
    expect(snap.runs).toHaveLength(1)
    for (const entry of snap.runs) {
      expect(entry).not.toHaveProperty('pipeline')
    }
  })

  it('pipeline handle never leaks into onChange delta run DTO', () => {
    const deltas: any[] = []
    const r = new LiveRunRegistry(d => deltas.push(d))
    r.upsert(run())
    r.bindPipeline('r1', {} as Pipeline, 'b1')
    r.patch('r1', { phase: 'compose' })
    for (const d of deltas) {
      if (d.kind === 'upsert' && d.run) {
        expect(d.run).not.toHaveProperty('pipeline')
      }
    }
  })

  it('bindPipeline/unbindPipeline do NOT emit onChange deltas or bump version', () => {
    const deltas: any[] = []
    const r = new LiveRunRegistry(d => deltas.push(d))
    r.upsert(run())
    const vAfterUpsert = r.version()
    r.bindPipeline('r1', {} as Pipeline, 'b1')
    r.unbindPipeline('r1')
    expect(r.version()).toBe(vAfterUpsert)
    expect(deltas).toHaveLength(1)
  })
})