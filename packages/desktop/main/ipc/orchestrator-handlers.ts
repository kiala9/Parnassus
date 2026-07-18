import { ipcMain } from 'electron'
import type { Pipeline } from '@muses/writing-core'
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract'
import { bookManager } from '../book/book-manager'

type IpcMainLike = Pick<typeof ipcMain, 'handle'>

type DispatchInput = IpcRequest['orchestrator:dispatch-agent']
type DispatchResult = IpcResponse['orchestrator:dispatch-agent']

/** Only these agents may be dispatched from the orchestrator (P7-1 ship1). */
const ALLOWED_AGENTS = ['planner', 'auditor', 'oracle'] as const
type AllowedAgent = (typeof ALLOWED_AGENTS)[number]

function isAllowedAgent(agent: string): agent is AllowedAgent {
  return (ALLOWED_AGENTS as readonly string[]).includes(agent)
}

const STAGE_FOR_AGENT: Record<'planner' | 'auditor', 'planning' | 'auditing'> = {
  planner: 'planning',
  auditor: 'auditing',
}

interface OrchestratorHandlerDependencies {
  readonly getCurrentBook?: () =>
    | { pipeline: Pick<Pipeline, 'dispatchStandalone'> }
    | null
}

export function registerOrchestratorHandlers(
  handlerIpcMain: IpcMainLike = ipcMain,
  dependencies: OrchestratorHandlerDependencies = {},
): void {
  const getCurrentBook =
    dependencies.getCurrentBook ?? (() => bookManager.getCurrent())

  handlerIpcMain.handle(
    'orchestrator:dispatch-agent',
    async (_event, input: DispatchInput): Promise<DispatchResult> => {
      if (!isAllowedAgent(input.agent)) {
        return { ok: false, error: `agent not dispatchable: ${input.agent}` }
      }
      // Oracle must not bypass chat consent via public IPC (#98375).
      // Chat path uses internal dispatchStandalone after ToolCallCard approve.
      if (input.agent === 'oracle') {
        return {
          ok: false,
          error:
            'oracle cannot be dispatched via public orchestrator:dispatch-agent; use chat tool consent or oracle:run-in-session',
        }
      }
      const current = getCurrentBook()
      if (!current) {
        return { ok: false, error: 'no active book' }
      }
      try {
        const result = await current.pipeline.dispatchStandalone({
          agent: input.agent,
          stage: STAGE_FOR_AGENT[input.agent as 'planner' | 'auditor'],
          input: input.input,
          ...(input.chapter !== undefined ? { chapter: input.chapter } : {}),
        })
        return { ok: true, result }
      } catch (e) {
        // Forward-looking for the Ship 5 pause/cancel surface: no AbortSignal
        // crosses IPC yet, so this branch is currently unreachable over IPC.
        if (e instanceof Error && e.name === 'AbortError') {
          return { ok: false, error: 'aborted' }
        }
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    },
  )
}

export function wireOrchestratorHandlers(): void {
  registerOrchestratorHandlers(ipcMain)
}
