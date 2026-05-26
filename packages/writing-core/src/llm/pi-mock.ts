/**
 * pi-mock — MockAgentRuntime test helper. API mirrors the old MockSubagentClient
 * (onAgent + setDefault) so the 11 agent tests migrate by import-path swap only.
 *
 * T1: skeleton. T4 lands real implementation.
 */

import type { AgentName } from '@muses/writing-contracts'
import type {
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
} from './agent-runtime.js'

export type AgentResponder = (
  req: AgentRuntimeRequest,
) => Promise<AgentRuntimeResult> | AgentRuntimeResult

export class MockAgentRuntime implements AgentRuntime {
  onAgent(_name: AgentName | 'chat', _responder: AgentResponder): this {
    throw new Error('pi-mock: not implemented (T4 lands impl)')
  }

  setDefault(_responder: AgentResponder): this {
    throw new Error('pi-mock: not implemented (T4 lands impl)')
  }

  async execute(_req: AgentRuntimeRequest): Promise<AgentRuntimeResult> {
    throw new Error('pi-mock: not implemented (T4 lands impl)')
  }
}
