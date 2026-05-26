/**
 * pi-mock — MockAgentRuntime test helper. API mirrors the old MockSubagentClient
 * (onAgent + setDefault) so the 11 agent tests migrate by import-path swap only.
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
  private readonly responders = new Map<AgentName | 'chat', AgentResponder>()
  private defaultResponder?: AgentResponder

  onAgent(name: AgentName | 'chat', responder: AgentResponder): this {
    this.responders.set(name, responder)
    return this
  }

  setDefault(responder: AgentResponder): this {
    this.defaultResponder = responder
    return this
  }

  async execute(req: AgentRuntimeRequest): Promise<AgentRuntimeResult> {
    const responder = this.responders.get(req.agent) ?? this.defaultResponder
    if (!responder) {
      throw new Error(
        `MockAgentRuntime: no responder registered for agent='${req.agent}' and no default set`,
      )
    }
    return responder(req)
  }
}
