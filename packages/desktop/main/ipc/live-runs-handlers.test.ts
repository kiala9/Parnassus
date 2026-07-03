import { describe, expect, it, vi, beforeEach } from 'vitest'
import { ipcMain, BrowserWindow } from 'electron'
import { LiveRunRegistry } from '../runs/live-run-registry.js'
import { registerLiveRunsHandlers, type LiveRunsHandlerDeps } from './live-runs-handlers.js'
import type { LiveRun, LiveRunCommandResult, LiveRunDelta } from '../../shared/live-run-types.js'

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn(),
  },
  BrowserWindow: {
    getAllWindows: vi.fn(() => []),
  },
}))

const makeRun = (over: Partial<LiveRun> = {}): LiveRun =>
  ({
    type: 'chapter-write',
    id: 'r1',
    bookId: 'b1',
    chapter: 2,
    status: 'running',
    startedAt: 1,
    ...over,
  }) as LiveRun

describe('live-runs handlers', () => {
  function setup(extra: Partial<LiveRunsHandlerDeps> = {}) {
    const broadcast = vi.fn()
    const registry = new LiveRunRegistry(broadcast)
    const abortChapterWrite = vi.fn()
    const cancelOutliner = vi.fn().mockResolvedValue({ cancelled: true })
    const abortGeneratePlan = vi.fn().mockReturnValue({ ok: true })
    const resumeStagedRun = vi.fn().mockResolvedValue(undefined)
    const retryStagedStage = vi.fn().mockResolvedValue(undefined)
    const hasPendingReviseGate = vi.fn().mockReturnValue(false)
    const hasPendingContinuityGate = vi.fn().mockReturnValue(false)
    const hasPendingProposal = vi.fn().mockReturnValue(false)
    const deps: LiveRunsHandlerDeps = {
      registry,
      broadcast,
      abortChapterWrite,
      cancelOutliner,
      abortGeneratePlan,
      resumeStagedRun,
      retryStagedStage,
      hasPendingReviseGate,
      hasPendingContinuityGate,
      hasPendingProposal,
      ...extra,
    }
    vi.clearAllMocks()
    registerLiveRunsHandlers(deps)
    return {
      registry,
      deps,
      broadcast,
      abortChapterWrite,
      cancelOutliner,
      abortGeneratePlan,
      resumeStagedRun,
      retryStagedStage,
      hasPendingReviseGate,
      hasPendingContinuityGate,
      hasPendingProposal,
    }
  }

  function getHandler(channel: string) {
    const handleFn = vi.mocked(ipcMain.handle)
    return handleFn.mock.calls.find((c) => c[0] === channel)?.[1] as
      | ((e: unknown, input: unknown) => Promise<unknown>)
      | undefined
  }

  it('live-runs:list returns registry snapshot with snapshotVersion', async () => {
    const { registry } = setup()
    registry.upsert(makeRun())
    const listHandler = getHandler('live-runs:list')!
    const result = await listHandler({}, undefined)
    expect(result).toMatchObject({
      snapshotVersion: 1,
      runs: expect.arrayContaining([expect.objectContaining({ id: 'r1' })]),
    })
  })

  it('command(abort, chapter-write) calls abortChapterWrite and returns done', async () => {
    const { registry, abortChapterWrite } = setup()
    registry.upsert(makeRun({ type: 'chapter-write', id: 'r1' }))
    const cmdHandler = getHandler('live-runs:command')!
    const result = await cmdHandler({}, { runId: 'r1', command: 'abort' })
    expect(abortChapterWrite).toHaveBeenCalledWith('r1')
    expect(result).toMatchObject({ kind: 'done' })
  })

  it('command(abort) converts a throwing abortChapterWrite into {kind:error} (SP-K T6)', async () => {
    const { registry, abortChapterWrite } = setup()
    abortChapterWrite.mockImplementationOnce(() => {
      throw new Error('pipeline:abort: no abortable run r1')
    })
    registry.upsert(makeRun({ type: 'chapter-write', id: 'r1' }))
    const cmdHandler = getHandler('live-runs:command')!
    const result = await cmdHandler({}, { runId: 'r1', command: 'abort' })
    // NOT an unhandled rejection, NOT a fake {kind:'done'}.
    expect(result).toMatchObject({
      kind: 'error',
      reason: expect.stringContaining('no abortable run'),
    })
  })

  it('command(abort, outline-planner) calls cancelOutliner and returns done', async () => {
    const { registry, cancelOutliner } = setup()
    registry.upsert(
      makeRun({ type: 'outline-planner', id: 'r2', mode: 'plan', status: 'running' }),
    )
    const cmdHandler = getHandler('live-runs:command')!
    const result = await cmdHandler({}, { runId: 'r2', command: 'abort' })
    expect(cancelOutliner).toHaveBeenCalled()
    expect(result).toMatchObject({ kind: 'done' })
  })

  it('command(abort, generate-plan) calls abortGeneratePlan(bookId) and returns done', async () => {
    const { registry, abortGeneratePlan } = setup()
    registry.upsert(
      makeRun({ type: 'generate-plan', id: 'gp-b1', bookId: 'b1', status: 'running' }),
    )
    const cmdHandler = getHandler('live-runs:command')!
    const result = await cmdHandler({}, { runId: 'gp-b1', command: 'abort' })
    expect(abortGeneratePlan).toHaveBeenCalledWith('b1')
    expect(result).toMatchObject({ kind: 'done' })
  })

  it('command(unblock, revise with pending gate) returns surface openReviseGate', async () => {
    const { registry, hasPendingReviseGate } = setup()
    hasPendingReviseGate.mockReturnValue(true)
    registry.upsert(
      makeRun({ type: 'revise', id: 'r3', chapter: 5, status: 'blocked', blockReason: 'awaiting-gate' }),
    )
    const cmdHandler = getHandler('live-runs:command')!
    const result = (await cmdHandler({}, { runId: 'r3', command: 'unblock' })) as LiveRunCommandResult
    expect(result.kind).toBe('surface')
    if (result.kind === 'surface') {
      expect(result.route).toEqual({ name: 'openReviseGate', runId: 'r3' })
    }
  })

  it('command(unblock, continuity-audit with pending gate) returns surface openContinuityGate', async () => {
    const { registry, hasPendingContinuityGate } = setup()
    hasPendingContinuityGate.mockReturnValue(true)
    registry.upsert(
      makeRun({ type: 'continuity-audit', id: 'r4', status: 'blocked', blockReason: 'awaiting-gate' }),
    )
    const cmdHandler = getHandler('live-runs:command')!
    const result = (await cmdHandler({}, { runId: 'r4', command: 'unblock' })) as LiveRunCommandResult
    expect(result.kind).toBe('surface')
    if (result.kind === 'surface') {
      expect(result.route).toEqual({ name: 'openContinuityGate', runId: 'r4' })
    }
  })

  it('command(unblock, outline-planner with pending proposal) returns surface openWorkshopProposal', async () => {
    const { registry, hasPendingProposal } = setup()
    hasPendingProposal.mockReturnValue(true)
    registry.upsert(
      makeRun({ type: 'outline-planner', id: 'r5', mode: 'plan', status: 'blocked', blockReason: 'pending-proposal' }),
    )
    const cmdHandler = getHandler('live-runs:command')!
    const result = (await cmdHandler({}, { runId: 'r5', command: 'unblock' })) as LiveRunCommandResult
    expect(result.kind).toBe('surface')
    if (result.kind === 'surface') {
      expect(result.route.name).toBe('openWorkshopProposal')
    }
  })

  it('command(retry, continuity-audit with no pending resolver) returns disabled', async () => {
    const { registry, hasPendingContinuityGate } = setup()
    hasPendingContinuityGate.mockReturnValue(false)
    registry.upsert(
      makeRun({ type: 'continuity-audit', id: 'r6', status: 'done' }),
    )
    const cmdHandler = getHandler('live-runs:command')!
    const result = (await cmdHandler({}, { runId: 'r6', command: 'retry' })) as LiveRunCommandResult
    expect(result.kind).toBe('disabled')
    if (result.kind === 'disabled') {
      expect(typeof result.reason).toBe('string')
      expect(result.reason.length).toBeGreaterThan(0)
    }
  })

  it('command on unknown runId returns disabled', async () => {
    setup()
    const cmdHandler = getHandler('live-runs:command')!
    const result = (await cmdHandler({}, { runId: 'nope', command: 'abort' })) as LiveRunCommandResult
    expect(result.kind).toBe('disabled')
  })

  it('registry onChange broadcasts event:live-runs-changed to all windows', () => {
    const sendSpy = vi.fn()
    vi.mocked(BrowserWindow.getAllWindows).mockReturnValueOnce([
      { webContents: { send: sendSpy } } as never,
    ])
    const broadcast = (delta: LiveRunDelta) => {
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send('event:live-runs-changed', delta)
      }
    }
    const registry = new LiveRunRegistry(broadcast)
    setup({ registry, broadcast })
    registry.upsert(makeRun())
    expect(sendSpy).toHaveBeenCalledWith('event:live-runs-changed', expect.objectContaining({ version: 1 }))
  })

  it('abort on a finished card returns disabled and does not call abortChapterWrite', async () => {
    const { registry, abortChapterWrite } = setup()
    registry.upsert(makeRun({ id: 'stale', status: 'done', endedAt: 100 }))
    registry.upsert(makeRun({ id: 'active', status: 'running' }))
    const cmdHandler = getHandler('live-runs:command')!
    const result = (await cmdHandler({}, { runId: 'stale', command: 'abort' })) as LiveRunCommandResult
    expect(result.kind).toBe('disabled')
    expect(abortChapterWrite).not.toHaveBeenCalled()
  })

  it('abort on a running card targets the correct runId via abortChapterWrite', async () => {
    const { registry, abortChapterWrite } = setup()
    registry.upsert(makeRun({ id: 'stale', status: 'done', endedAt: 100 }))
    registry.upsert(makeRun({ id: 'active', status: 'running' }))
    const cmdHandler = getHandler('live-runs:command')!
    const result = (await cmdHandler({}, { runId: 'active', command: 'abort' })) as LiveRunCommandResult
    expect(result.kind).toBe('done')
    expect(abortChapterWrite).toHaveBeenCalledWith('active')
    expect(abortChapterWrite).not.toHaveBeenCalledWith('stale')
  })
})