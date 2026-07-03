/**
 * Cross-process types for the live-run registry projection (Agents Kanban).
 *
 * Storage:
 *   - registry state is main-process only (LiveRunRegistry class in
 *     main/runs/live-run-registry.ts); the renderer consumes it via IPC
 *     (live-runs:list / event:live-runs-changed / live-runs:command).
 *
 * This module is the single source of truth for the LiveRun type family so
 * that `shared/` never imports from `main/` (which would drag main-side
 * Node/Electron code into the renderer bundle and crash Vite).
 */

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

export interface LiveRunBase {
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

export type LiveRunCommand = 'abort' | 'retry' | 'unblock'

export type LiveRunCommandResult =
  | { kind: 'done' }
  | {
      kind: 'surface'
      route:
        | { name: 'openWorkshopProposal'; proposalId: string }
        | { name: 'openReviseGate'; runId: string }
        | { name: 'openContinuityGate'; runId: string }
    }
  | { kind: 'disabled'; reason: string }
  // SP-K T6: a command that threw — surfaced instead of a fake 'done' or an
  // unhandled IPC rejection.
  | { kind: 'error'; reason: string }

export type LiveRunDTO = LiveRun
