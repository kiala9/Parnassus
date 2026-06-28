export type LiveRunType =
  | 'chapter-write'
  | 'outline-planner'
  | 'generate-plan'
  | 'revise'
  | 'continuity-audit'
  | 'audit-gate'
  | 'bookbible'

export type LiveRunStatus = 'running' | 'blocked' | 'done' | 'failed'

export type LiveRunBlockReason =
  | 'pending-proposal'
  | 'awaiting-gate'
  | 'stale-base'
  | 'stalled'

interface LiveRunBase {
  id: string
  status: LiveRunStatus
  phase?: string
  blockReason?: LiveRunBlockReason
  startedAt: number
  endedAt?: number
  tokens?: number
  error?: string
}

export type LiveRun =
  | ({ type: 'chapter-write'; bookId: string; chapter: number } & LiveRunBase)
  | ({ type: 'outline-planner'; bookId: string; mode: string; nodeId?: string } & LiveRunBase)
  | ({ type: 'generate-plan'; bookId: string; runningNodeId?: string } & LiveRunBase)
  | ({ type: 'revise'; bookId: string; chapter: number } & LiveRunBase)
  | ({ type: 'continuity-audit'; bookId: string; chapter?: number } & LiveRunBase)
  | ({ type: 'audit-gate'; bookId: string; chapter: number } & LiveRunBase)
  | ({ type: 'bookbible'; bookId: string; kind: string } & LiveRunBase)

export interface LiveRunSnapshot {
  snapshotVersion: number
  runs: LiveRun[]
}

export type LiveRunPatch = Partial<Omit<LiveRunBase, 'id'>>

export type LiveRunDelta =
  | ({ version: number; kind: 'upsert'; run: LiveRun })
  | ({ version: number; kind: 'remove'; id: string })

export class LiveRunRegistry {
  private readonly runs = new Map<string, LiveRun>()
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
    this.onChange({ version: this.ver, kind: 'remove', id })
  }

  list(): LiveRunSnapshot {
    return { snapshotVersion: this.ver, runs: [...this.runs.values()].map(r => ({ ...r }) as LiveRun) }
  }

  version(): number {
    return this.ver
  }
}