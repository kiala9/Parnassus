import type { Pipeline } from '@muses/writing-core'
import { describe, expect, it, vi } from 'vitest'
import { LiveRunRegistry, type LiveRun } from './live-run-registry.js'
import {
  pipelineForOrRehydrate,
  PipelineLocatorError,
  type PipelineLocatorDeps,
} from './pipeline-locator.js'

const run = (over: Partial<LiveRun> = {}): LiveRun =>
  ({ type: 'chapter-write', id: 'r1', bookId: 'b1', chapter: 2, status: 'running', startedAt: 1, ...over } as LiveRun)

function makeDeps(over: Partial<PipelineLocatorDeps> = {}): PipelineLocatorDeps {
  return {
    liveRuns: new LiveRunRegistry(() => {}),
    resolveBookRoot: vi.fn(() => null),
    getCurrentBook: vi.fn(() => null),
    readArchiveMetaBookId: vi.fn(() => undefined),
    materializeBookInstance: vi.fn(async () => { throw new Error('not mocked') }),
    ...over,
  }
}

describe('pipelineForOrRehydrate (SP-D Task 2)', () => {
  it('returns the bound pipeline from the side-table without touching other deps', async () => {
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.upsert(run({ id: 'r1', bookId: 'b1' }))
    const pipeline = {} as Pipeline
    liveRuns.bindPipeline('r1', pipeline, 'b1')

    const getCurrentBook = vi.fn()
    const resolveBookRoot = vi.fn()
    const readArchiveMetaBookId = vi.fn()
    const materializeBookInstance = vi.fn()

    const result = await pipelineForOrRehydrate(
      { liveRuns, getCurrentBook, resolveBookRoot, readArchiveMetaBookId, materializeBookInstance },
      'r1',
    )

    expect(result.pipeline).toBe(pipeline)
    expect(result.bookId).toBe('b1')
    expect(getCurrentBook).not.toHaveBeenCalled()
    expect(resolveBookRoot).not.toHaveBeenCalled()
    expect(materializeBookInstance).not.toHaveBeenCalled()
  })

  it('returns the current book pipeline when run bookId matches current book', async () => {
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.upsert(run({ id: 'r1', bookId: 'b1' }))

    const pipeline = {} as Pipeline
    const deps = makeDeps({
      liveRuns,
      getCurrentBook: vi.fn(() => ({ pipeline, bookId: 'b1', bookRoot: '/books/b1' })),
    })

    const result = await pipelineForOrRehydrate(deps, 'r1')

    expect(result.pipeline).toBe(pipeline)
    expect(result.bookId).toBe('b1')
    expect(deps.resolveBookRoot).not.toHaveBeenCalled()
    expect(deps.materializeBookInstance).not.toHaveBeenCalled()
  })

  it('cross-book: current book ≠ run book → opens the run book and returns its pipeline', async () => {
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.upsert(run({ id: 'r1', bookId: 'book-B' }))

    const currentPipeline = {} as Pipeline
    const bookBPipeline = {} as Pipeline
    const deps = makeDeps({
      liveRuns,
      getCurrentBook: vi.fn(() => ({
        pipeline: currentPipeline,
        bookId: 'book-A',
        bookRoot: '/books/A',
      })),
      resolveBookRoot: vi.fn((bookId: string) =>
        bookId === 'book-B' ? '/books/B' : null,
      ),
      readArchiveMetaBookId: vi.fn(() => 'book-B'),
      materializeBookInstance: vi.fn(async () => ({ pipeline: bookBPipeline, bookId: 'book-B' })),
    })

    const result = await pipelineForOrRehydrate(deps, 'r1')

    expect(result.pipeline).toBe(bookBPipeline)
    expect(result.bookId).toBe('book-B')
    expect(deps.resolveBookRoot).toHaveBeenCalledWith('book-B')
    expect(deps.readArchiveMetaBookId).toHaveBeenCalledWith('/books/B', 'r1')
    expect(deps.materializeBookInstance).toHaveBeenCalledWith('/books/B')
  })

  it('cross-book does NOT fall back to getCurrent() pipeline — returns the run book pipeline, not the current book pipeline', async () => {
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.upsert(run({ id: 'r1', bookId: 'book-B' }))

    const currentPipeline = {} as Pipeline
    const bookBPipeline = {} as Pipeline
    const deps = makeDeps({
      liveRuns,
      getCurrentBook: vi.fn(() => ({
        pipeline: currentPipeline,
        bookId: 'book-A',
        bookRoot: '/books/A',
      })),
      resolveBookRoot: vi.fn(() => '/books/B'),
      readArchiveMetaBookId: vi.fn(() => 'book-B'),
      materializeBookInstance: vi.fn(async () => ({ pipeline: bookBPipeline, bookId: 'book-B' })),
    })

    const result = await pipelineForOrRehydrate(deps, 'r1')

    expect(result.pipeline).not.toBe(currentPipeline)
    expect(result.pipeline).toBe(bookBPipeline)
  })

  it('finds bookId from current book archive when run is not in the registry card', async () => {
    const liveRuns = new LiveRunRegistry(() => {})
    // Run is NOT in the registry (completed + removed)

    const pipeline = {} as Pipeline
    const deps = makeDeps({
      liveRuns,
      getCurrentBook: vi.fn(() => ({
        pipeline,
        bookId: 'b1',
        bookRoot: '/books/b1',
      })),
      readArchiveMetaBookId: vi.fn((_bookRoot: string, runId: string) =>
        runId === 'r-old' ? 'b1' : undefined,
      ),
    })

    const result = await pipelineForOrRehydrate(deps, 'r-old')

    expect(result.pipeline).toBe(pipeline)
    expect(result.bookId).toBe('b1')
    expect(deps.readArchiveMetaBookId).toHaveBeenCalledWith('/books/b1', 'r-old')
  })

  it('NoSilentFallback: throws when bookId cannot be determined (not in registry, not in current archive)', async () => {
    const liveRuns = new LiveRunRegistry(() => {})
    const deps = makeDeps({
      liveRuns,
      getCurrentBook: vi.fn(() => ({
        pipeline: {} as Pipeline,
        bookId: 'b1',
        bookRoot: '/books/b1',
      })),
      readArchiveMetaBookId: vi.fn(() => undefined),
    })

    await expect(pipelineForOrRehydrate(deps, 'r-ghost')).rejects.toThrow(PipelineLocatorError)
    await expect(pipelineForOrRehydrate(deps, 'r-ghost')).rejects.toThrow(/cannot determine bookId/)
  })

  it('NoSilentFallback: throws when resolveBookRoot returns null (book root unknown)', async () => {
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.upsert(run({ id: 'r1', bookId: 'b-missing' }))

    const deps = makeDeps({
      liveRuns,
      getCurrentBook: vi.fn(() => ({
        pipeline: {} as Pipeline,
        bookId: 'b1',
        bookRoot: '/books/b1',
      })),
      resolveBookRoot: vi.fn(() => null),
    })

    await expect(pipelineForOrRehydrate(deps, 'r1')).rejects.toThrow(PipelineLocatorError)
    await expect(pipelineForOrRehydrate(deps, 'r1')).rejects.toThrow(/cannot resolve book root/)
  })

  it('NoSilentFallback: throws when archive is missing for the run (readArchiveMetaBookId returns undefined)', async () => {
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.upsert(run({ id: 'r1', bookId: 'book-B' }))

    const deps = makeDeps({
      liveRuns,
      getCurrentBook: vi.fn(() => ({
        pipeline: {} as Pipeline,
        bookId: 'book-A',
        bookRoot: '/books/A',
      })),
      resolveBookRoot: vi.fn(() => '/books/B'),
      readArchiveMetaBookId: vi.fn(() => undefined),
      materializeBookInstance: vi.fn(async () => ({ pipeline: {} as Pipeline, bookId: 'book-B' })),
    })

    await expect(pipelineForOrRehydrate(deps, 'r1')).rejects.toThrow(PipelineLocatorError)
    await expect(pipelineForOrRehydrate(deps, 'r1')).rejects.toThrow(/not found in archive/)
    expect(deps.materializeBookInstance).not.toHaveBeenCalled()
  })

  it('NoSilentFallback: does NOT fall back to getCurrent() when run belongs to a different book and archive is missing', async () => {
    const liveRuns = new LiveRunRegistry(() => {})
    liveRuns.upsert(run({ id: 'r1', bookId: 'book-B' }))

    const currentPipeline = {} as Pipeline
    const deps = makeDeps({
      liveRuns,
      getCurrentBook: vi.fn(() => ({
        pipeline: currentPipeline,
        bookId: 'book-A',
        bookRoot: '/books/A',
      })),
      resolveBookRoot: vi.fn(() => '/books/B'),
      readArchiveMetaBookId: vi.fn(() => undefined),
    })

    await expect(pipelineForOrRehydrate(deps, 'r1')).rejects.toThrow(PipelineLocatorError)
  })
})
