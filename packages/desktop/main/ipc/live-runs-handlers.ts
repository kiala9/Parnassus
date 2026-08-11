import { ipcMain, BrowserWindow, type IpcMain } from 'electron'
import type { LiveRunRegistry } from '../runs/live-run-registry.js'
import type {
  LiveRun,
  LiveRunCommand,
  LiveRunCommandResult,
  LiveRunDelta,
} from '../../shared/live-run-types.js'

export interface LiveRunsHandlerDeps {
  readonly registry: LiveRunRegistry
  /** Broadcast a live-runs delta to all renderer windows (defaults to broadcastLiveRunsDelta). */
  readonly broadcast?: (delta: LiveRunDelta) => void
  /** Abort a chapter-write run by runId (delegates to pipeline:abort path). */
  readonly abortChapterWrite: (runId: string) => void
  /** Cancel an outline-planner run (delegates to outline:cancel-outliner). */
  readonly cancelOutliner: (runId: string, bookId: string) => Promise<{ cancelled: boolean }>
  /** Abort a generate-plan run by bookId (delegates to abortGeneratePlan). */
  readonly abortGeneratePlan: (bookId: string) => { ok: boolean }
  /** Resume a staged run (delegates to pipeline:resume-staged-run). */
  readonly resumeStagedRun: (runId: string, chapter: number) => Promise<void>
  /** Retry a staged stage (delegates to pipeline:retry-staged-stage). */
  readonly retryStagedStage: (runId: string, chapter: number) => Promise<void>
  /** Does a revise gate resolver exist for this runId? */
  readonly hasPendingReviseGate: (runId: string) => boolean
  /** Does a continuity gate resolver exist for this runId? */
  readonly hasPendingContinuityGate: (runId: string) => boolean
  /** Does a pending proposal exist for this outline-planner run? */
  readonly hasPendingProposal: (runId: string) => boolean
}

function routeCommand(run: LiveRun, command: LiveRunCommand, deps: LiveRunsHandlerDeps): LiveRunCommandResult {
  const { type, id, bookId } = run

  if (command === 'abort') {
    if (run.status !== 'running' && run.status !== 'blocked') {
      return { kind: 'disabled', reason: `cannot abort a run with status ${run.status}` }
    }
    switch (type) {
      case 'chapter-write':
        deps.abortChapterWrite(id)
        return { kind: 'done' }
      case 'outline-planner':
        void deps.cancelOutliner(id, bookId)
        return { kind: 'done' }
      case 'generate-plan':
        deps.abortGeneratePlan(bookId)
        return { kind: 'done' }
      case 'revise':
      case 'continuity-audit':
      case 'audit-gate':
        deps.abortChapterWrite(id)
        return { kind: 'done' }
      case 'bookbible':
        deps.abortChapterWrite(id)
        return { kind: 'done' }
      default:
        return { kind: 'disabled', reason: `abort not supported for run type ${type}` }
    }
  }

  if (command === 'retry') {
    switch (type) {
      case 'chapter-write':
      case 'revise':
      case 'audit-gate': {
        if (!('chapter' in run) || typeof run.chapter !== 'number') {
          return { kind: 'disabled', reason: 'retry requires a caller-sourced chapter on the live-run card' }
        }
        void deps.retryStagedStage(id, run.chapter)
        return { kind: 'done' }
      }
      case 'continuity-audit':
        if (deps.hasPendingContinuityGate(id)) {
          return { kind: 'surface', route: { name: 'openContinuityGate', runId: id } }
        }
        return { kind: 'disabled', reason: 'no pending continuity gate resolver to retry' }
      case 'generate-plan':
      case 'outline-planner':
      case 'bookbible':
        return { kind: 'disabled', reason: `retry not supported for run type ${type}` }
      default:
        return { kind: 'disabled', reason: `retry not supported for run type ${type}` }
    }
  }

  if (command === 'unblock') {
    switch (type) {
      case 'outline-planner':
        if (deps.hasPendingProposal(id)) {
          return { kind: 'surface', route: { name: 'openWorkshopProposal', proposalId: id } }
        }
        return { kind: 'disabled', reason: 'no pending proposal to unblock' }
      case 'revise':
        if (deps.hasPendingReviseGate(id)) {
          return { kind: 'surface', route: { name: 'openReviseGate', runId: id } }
        }
        return { kind: 'disabled', reason: 'no pending revise gate resolver to unblock' }
      case 'continuity-audit':
        if (deps.hasPendingContinuityGate(id)) {
          return { kind: 'surface', route: { name: 'openContinuityGate', runId: id } }
        }
        return { kind: 'disabled', reason: 'no pending continuity gate resolver to unblock' }
      case 'chapter-write':
      case 'generate-plan':
      case 'audit-gate':
      case 'bookbible':
        return { kind: 'disabled', reason: `unblock not supported for run type ${type}` }
      default:
        return { kind: 'disabled', reason: `unblock not supported for run type ${type}` }
    }
  }

  return { kind: 'disabled', reason: `unknown command ${command}` }
}

function broadcastLiveRunsDelta(delta: LiveRunDelta): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('event:live-runs-changed', delta)
  }
}

export function registerLiveRunsHandlers(
  deps: LiveRunsHandlerDeps,
  handlerIpcMain: IpcMain = ipcMain,
): void {
  const { registry } = deps

  handlerIpcMain.handle('live-runs:list', async () => {
    const snap = registry.list()
    return { snapshotVersion: snap.snapshotVersion, runs: snap.runs }
  })

  handlerIpcMain.handle('live-runs:command', async (_e, input: { runId: string; command: LiveRunCommand }) => {
    const snap = registry.list()
    const run = snap.runs.find((r) => r.id === input.runId)
    if (!run) {
      return { kind: 'disabled', reason: `run ${input.runId} not found` } satisfies LiveRunCommandResult
    }
    // SP-K T6: a throwing command (e.g. abort on a stale card) becomes a
    // typed result, not an unhandled IPC rejection.
    try {
      return routeCommand(run, input.command, deps)
    } catch (error) {
      return {
        kind: 'error',
        reason: error instanceof Error ? error.message : String(error),
      } satisfies LiveRunCommandResult
    }
  })
}