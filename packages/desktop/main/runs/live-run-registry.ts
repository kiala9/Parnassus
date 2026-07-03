import type { Pipeline } from '@muses/writing-core'
import type {
  LiveRun,
  LiveRunPatch,
  LiveRunDelta,
  LiveRunBlockReason,
  LiveRunSnapshot,
  LiveRunBase,
} from '../../shared/live-run-types.js'

export type {
  LiveRun,
  LiveRunPatch,
  LiveRunDelta,
  LiveRunBlockReason,
  LiveRunSnapshot,
  LiveRunType,
  LiveRunStatus,
  LiveRunBase,
  LiveRunCommand,
  LiveRunCommandResult,
  LiveRunDTO,
} from '../../shared/live-run-types.js'

export class LiveRunRegistry {
  private readonly runs = new Map<string, LiveRun>()
  private readonly pipelines = new Map<string, { pipeline: Pipeline; bookId: string }>()
  private readonly onChange: (delta: LiveRunDelta) => void
  private ver = 0

  constructor(onChange: (delta: LiveRunDelta) => void) {
    this.onChange = onChange
  }

  upsert(run: LiveRun): void {
    const stored: LiveRun = { ...run } as LiveRun
    this.ver += 1
    this.runs.set(stored.id, stored)
    this.onChange({ version: this.ver, kind: 'upsert', run: { ...stored } as LiveRun })
  }

  patch(id: string, d: LiveRunPatch): void {
    const cur = this.runs.get(id)
    if (!cur) return
    const { id: _stripped, ...rest } = d as Partial<LiveRunBase>
    const next: LiveRun = { ...cur, ...rest } as LiveRun
    next.id = id
    this.ver += 1
    this.runs.set(id, next)
    this.onChange({ version: this.ver, kind: 'upsert', run: { ...next } as LiveRun })
  }

  block(id: string, reason: NonNullable<LiveRunBlockReason>): void {
    this.patch(id, { status: 'blocked', blockReason: reason })
  }

  finish(id: string, outcome: 'done' | 'failed', error?: string): void {
    const cur = this.runs.get(id)
    if (!cur) return
    const next: LiveRun = {
      ...cur,
      status: outcome,
      endedAt: Date.now(),
      ...(error !== undefined ? { error } : {}),
    } as LiveRun
    this.ver += 1
    this.runs.set(id, next)
    this.onChange({ version: this.ver, kind: 'upsert', run: { ...next } as LiveRun })
  }

  remove(id: string): void {
    if (!this.runs.has(id)) return
    this.ver += 1
    this.runs.delete(id)
    this.pipelines.delete(id)
    this.onChange({ version: this.ver, kind: 'remove', id })
  }

  list(): LiveRunSnapshot {
    return { snapshotVersion: this.ver, runs: [...this.runs.values()].map(r => ({ ...r }) as LiveRun) }
  }

  version(): number {
    return this.ver
  }

  bindPipeline(runId: string, pipeline: Pipeline, bookId: string): void {
    this.pipelines.set(runId, { pipeline, bookId })
  }

  pipelineFor(runId: string): { pipeline: Pipeline; bookId: string } | undefined {
    return this.pipelines.get(runId)
  }

  unbindPipeline(runId: string): void {
    this.pipelines.delete(runId)
  }

  /** SP-K T3: release every pipeline binding of one book (cards untouched). */
  unbindPipelinesForBook(bookId: string): void {
    for (const [runId, bound] of this.pipelines) {
      if (bound.bookId === bookId) this.pipelines.delete(runId)
    }
  }

  /** SP-K T2: does any run of this book still hold a pipeline binding? */
  hasBindingsForBook(bookId: string): boolean {
    for (const bound of this.pipelines.values()) {
      if (bound.bookId === bookId) return true
    }
    return false
  }
}
