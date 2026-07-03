import type { Pipeline } from '@muses/writing-core'
import type { RunMeta } from '@muses/writing-contracts'
import { describe, expect, it, vi } from 'vitest'
import {
  GateActionAuthorityError,
  assertGateActionAuthority,
  type GateAuthorityDeps,
} from './gate-resolve-guard.js'
import { LiveRunRegistry } from '../runs/live-run-registry.js'

function makeMeta(over: Partial<RunMeta> = {}): RunMeta {
  return {
    runId: 'r1',
    chapter: 1,
    bookId: 'b1',
    startedAt: 1,
    status: 'staged',
    recordingComplete: true,
    staged: {
      reason: 'user-cancelled',
      phase: 'awaiting_decisions',
      recoverable: true,
      availableActions: ['resume', 'release'],
      gateSurface: { runId: 'r1', chapter: 1, reviseIssues: [] },
    },
    ...over,
  } as RunMeta
}

/**
 * The new lightweight-first authority flow determines bookId (from bound
 * pipeline, registry card, or current-book archive), resolves a bookRoot,
 * then reads the full meta via readArchiveMeta(bookRoot, runId). These tests
 * wire resolveBookRoot + readArchiveMeta to return the makeMeta() fixture.
 */
function makeDeps(over: Partial<GateAuthorityDeps> = {}): GateAuthorityDeps {
  const liveRuns = new LiveRunRegistry(() => {})
  return {
    liveRuns,
    resolveBookRoot: vi.fn((bookId: string) => (bookId === 'b1' ? '/books/b1' : null)),
    getCurrentBook: vi.fn(() => null),
    readArchiveMetaBookId: vi.fn(() => undefined),
    readArchiveMeta: vi.fn((_bookRoot: string, runId: string) => makeMeta({ runId })),
    materializeBookInstance: vi.fn(async () => { throw new Error('not mocked') }),
    pendingReviseGateRunIds: new Set<string>(),
    pendingContinuityGateRunIds: new Set<string>(),
    ...over,
  }
}

describe('assertGateActionAuthority (SP-D round-3 — lightweight-first + returns located)', () => {
  it('rejects a completed run even with a stale live resolver (Invariant 1 — no bypass)', async () => {
    const pipeline = {} as Pipeline
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.bindPipeline('r1', pipeline, 'b1')

    // A stale resolver is still registered, but meta shows completed → must reject.
    const deps = makeDeps({
      liveRuns,
      readArchiveMeta: vi.fn(() => makeMeta({ runId: 'r1', status: 'completed' })),
      pendingReviseGateRunIds: new Set(['r1']),
    })

    await expect(assertGateActionAuthority(deps, 'r1')).rejects.toThrow(GateActionAuthorityError)
    await expect(assertGateActionAuthority(deps, 'r1')).rejects.toThrow(/completed/)
  })

  it('rejects a live run when meta bookId does not match bound pipeline bookId (Invariant 2 — cross-book defense)', async () => {
    const pipeline = {} as Pipeline
    const liveRuns = new LiveRunRegistry(() => {})
    // Bound to b1, but meta says bookId b2 (book switch happened)
    liveRuns.bindPipeline('r1', pipeline, 'b1')

    const deps = makeDeps({
      liveRuns,
      readArchiveMeta: vi.fn(() => makeMeta({ runId: 'r1', bookId: 'b2', status: 'running' })),
      pendingReviseGateRunIds: new Set(['r1']),
    })

    await expect(assertGateActionAuthority(deps, 'r1')).rejects.toThrow(GateActionAuthorityError)
    await expect(assertGateActionAuthority(deps, 'r1')).rejects.toThrow(/book/)
  })

  it('accepts a staged run with a persisted gateSurface and returns the located pipeline', async () => {
    const pipeline = {} as Pipeline
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.bindPipeline('r1', pipeline, 'b1')

    const deps = makeDeps({
      liveRuns,
      readArchiveMeta: vi.fn(() => makeMeta({ runId: 'r1', status: 'staged' })),
    })

    const result = await assertGateActionAuthority(deps, 'r1')
    expect(result.pipeline).toBe(pipeline)
    expect(result.bookId).toBe('b1')
    expect(result.meta?.status).toBe('staged')
  })

  it('accepts a live run with a pending resolver and returns the located pipeline (regression)', async () => {
    const pipeline = {} as Pipeline
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.bindPipeline('r1', pipeline, 'b1')

    const deps = makeDeps({
      liveRuns,
      readArchiveMeta: vi.fn(() => makeMeta({ runId: 'r1', status: 'running' })),
      pendingReviseGateRunIds: new Set(['r1']),
    })

    const result = await assertGateActionAuthority(deps, 'r1')
    expect(result.pipeline).toBe(pipeline)
    expect(result.bookId).toBe('b1')
  })

  it('rejects a completed run (gate is read-only)', async () => {
    const pipeline = {} as Pipeline
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.bindPipeline('r1', pipeline, 'b1')

    const deps = makeDeps({
      liveRuns,
      readArchiveMeta: vi.fn(() => makeMeta({ runId: 'r1', status: 'completed' })),
    })

    await expect(assertGateActionAuthority(deps, 'r1')).rejects.toThrow(GateActionAuthorityError)
    await expect(assertGateActionAuthority(deps, 'r1')).rejects.toThrow(/completed/)
  })

  it('rejects when bookId from meta does not match the located pipeline bookId', async () => {
    const pipeline = {} as Pipeline
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.bindPipeline('r1', pipeline, 'b1')

    const deps = makeDeps({
      liveRuns,
      readArchiveMeta: vi.fn(() => makeMeta({ runId: 'r1', bookId: 'b2', status: 'staged' })),
    })

    await expect(assertGateActionAuthority(deps, 'r1')).rejects.toThrow(GateActionAuthorityError)
    await expect(assertGateActionAuthority(deps, 'r1')).rejects.toThrow(/book/)
  })

  it('rejects a staged run with no gateSurface (no pending gate evidence)', async () => {
    const pipeline = {} as Pipeline
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.bindPipeline('r1', pipeline, 'b1')

    const deps = makeDeps({
      liveRuns,
      readArchiveMeta: vi.fn(() =>
        makeMeta({
          runId: 'r1',
          status: 'staged',
          staged: {
            reason: 'user-cancelled',
            phase: 'writing',
            recoverable: true,
            availableActions: ['resume'],
          },
        }),
      ),
    })

    await expect(assertGateActionAuthority(deps, 'r1')).rejects.toThrow(GateActionAuthorityError)
    await expect(assertGateActionAuthority(deps, 'r1')).rejects.toThrow(/pending gate/)
  })

  it('rejects when no pipeline can be located (NoSilentFallback)', async () => {
    const liveRuns = new LiveRunRegistry(() => {})
    const deps = makeDeps({
      liveRuns,
      readArchiveMeta: vi.fn(() => undefined),
      getCurrentBook: vi.fn(() => null),
    })

    await expect(assertGateActionAuthority(deps, 'r-ghost')).rejects.toThrow(GateActionAuthorityError)
  })

  it('rejects when readArchiveMeta returns undefined and no live resolver (NoSilentFallback)', async () => {
    const pipeline = {} as Pipeline
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.bindPipeline('r1', pipeline, 'b1')

    const deps = makeDeps({
      liveRuns,
      readArchiveMeta: vi.fn(() => undefined),
    })

    // Pipeline is bound, but meta is unreadable and no live resolver →
    // no pending gate evidence → reject.
    await expect(assertGateActionAuthority(deps, 'r1')).rejects.toThrow(GateActionAuthorityError)
    await expect(assertGateActionAuthority(deps, 'r1')).rejects.toThrow(/pending gate/)
  })

  it('accepts a staged run located via cross-book rehydrate (not bound, not current)', async () => {
    const pipeline = {} as Pipeline
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.upsert({ type: 'chapter-write', id: 'r1', bookId: 'b1', chapter: 1, status: 'running', startedAt: 1 } as never)

    const deps = makeDeps({
      liveRuns,
      getCurrentBook: vi.fn(() => ({
        pipeline: {} as Pipeline,
        bookId: 'b-current',
        bookRoot: '/books/current',
      })),
      resolveBookRoot: vi.fn((bookId: string) =>
        bookId === 'b1' ? '/books/b1' : null,
      ),
      readArchiveMetaBookId: vi.fn((_root: string, runId: string) =>
        runId === 'r1' ? 'b1' : undefined,
      ),
      readArchiveMeta: vi.fn((_root: string, _runId: string) => makeMeta({ runId: 'r1', bookId: 'b1', status: 'staged' })),
      materializeBookInstance: vi.fn(async () => ({ pipeline, bookId: 'b1' })),
    })

    const result = await assertGateActionAuthority(deps, 'r1')
    expect(result.pipeline).toBe(pipeline)
    expect(result.bookId).toBe('b1')
  })

  it('returns bookRoot in the result for handlers that need to open the book', async () => {
    const pipeline = {} as Pipeline
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.bindPipeline('r1', pipeline, 'b1')

    const deps = makeDeps({
      liveRuns,
      readArchiveMeta: vi.fn(() => makeMeta({ runId: 'r1', status: 'staged' })),
    })

    const result = await assertGateActionAuthority(deps, 'r1')
    expect(result.bookRoot).toBe('/books/b1')
  })
})