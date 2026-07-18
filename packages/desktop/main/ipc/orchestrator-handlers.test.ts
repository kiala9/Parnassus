import { describe, it, expect, vi } from "vitest"
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract'
vi.mock('electron', () => ({ ipcMain: { handle: () => {} } }))
vi.mock('../book/book-manager', () => ({ bookManager: { getCurrent: () => null } }))
import { registerOrchestratorHandlers } from './orchestrator-handlers'

type DispatchInput = IpcRequest['orchestrator:dispatch-agent']
type DispatchResult = IpcResponse['orchestrator:dispatch-agent']

function captureHandler() {
  let fn:
    | ((event: unknown, input: DispatchInput) => Promise<DispatchResult>)
    | undefined
  const fake = {
    handle: (_channel: string, handler: typeof fn) => {
      fn = handler
    },
  }
  return {
    fake,
    call: (input: DispatchInput): Promise<DispatchResult> => {
      if (!fn) throw new Error('handler not registered')
      return fn(undefined, input)
    },
  }
}

describe('orchestrator:dispatch-agent handler', () => {
  it('dispatches planner with the planning stage and returns the result', async () => {
    const { fake, call } = captureHandler()
    let seen: { agent: string; stage: string; input: unknown } | undefined
    registerOrchestratorHandlers(fake as never, {
      getCurrentBook: () => ({
        pipeline: {
          dispatchStandalone: async (req) => {
            seen = req
            return { body: 'OUTLINE' }
          },
        },
      }),
    })

    const res = await call({ agent: 'planner', input: { chapterNumber: 2 } })

    expect(res).toEqual({ ok: true, result: { body: 'OUTLINE' } })
    expect(seen?.stage).toBe('planning')
    expect(seen?.agent).toBe('planner')
    expect(seen?.input).toEqual({ chapterNumber: 2 })
  })

  it('maps auditor to the auditing stage', async () => {
    const { fake, call } = captureHandler()
    let seenStage: string | undefined
    registerOrchestratorHandlers(fake as never, {
      getCurrentBook: () => ({
        pipeline: {
          dispatchStandalone: async (req) => {
            seenStage = req.stage
            return {}
          },
        },
      }),
    })

    await call({ agent: 'auditor', input: {} })
    expect(seenStage).toBe('auditing')
  })

  it('rejects an agent that is not on the allowlist', async () => {
    const { fake, call } = captureHandler()
    registerOrchestratorHandlers(fake as never, {
      getCurrentBook: () => ({
        pipeline: { dispatchStandalone: async () => ({}) },
      }),
    })

    const res = await call({ agent: 'writer' as never, input: {} })
    expect(res.ok).toBe(false)
    expect(res.ok === false && res.error).toContain('writer')
  })

  it('returns an error when no book is active', async () => {
    const { fake, call } = captureHandler()
    registerOrchestratorHandlers(fake as never, {
      getCurrentBook: () => null,
    })

    const res = await call({ agent: 'planner', input: {} })
    expect(res).toEqual({ ok: false, error: 'no active book' })
  })

  it('returns the error message when the agent throws', async () => {
    const { fake, call } = captureHandler()
    registerOrchestratorHandlers(fake as never, {
      getCurrentBook: () => ({
        pipeline: {
          dispatchStandalone: async () => {
            throw new Error('boom')
          },
        },
      }),
    })

    const res = await call({ agent: 'planner', input: {} })
    expect(res).toEqual({ ok: false, error: 'boom' })
  })

  it('rejects public IPC oracle dispatch (no consent bypass)', async () => {
    const { fake, call } = captureHandler()
    registerOrchestratorHandlers(fake as never, {
      getCurrentBook: () => ({
        pipeline: {
          dispatchStandalone: async () => {
            throw new Error('should not run')
          },
        },
      }),
    })
    const res = await call({ agent: 'oracle', input: { query: '扫榜' } })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error).toMatch(/consent|run-in-session|cannot be dispatched/i)
    }
  })
})
