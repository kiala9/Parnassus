/**
 * pi-mock — MockAgentRuntime test helper for unit tests and harnesses.
 */

import type { AgentName } from '@muses/writing-contracts'
import type {
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  AgentRuntimeStreamCallbacks,
} from './agent-runtime.js'

export type AgentResponder = (
  req: AgentRuntimeRequest,
) => Promise<AgentRuntimeResult> | AgentRuntimeResult

export type AgentStreamResponder = (
  req: AgentRuntimeRequest,
  callbacks: AgentRuntimeStreamCallbacks,
) => Promise<AgentRuntimeResult> | AgentRuntimeResult

export class MockAgentRuntime implements AgentRuntime {
  private readonly responders = new Map<AgentName | 'chat', AgentResponder>()
  private defaultResponder?: AgentResponder
  private readonly streamResponders = new Map<AgentName | 'chat', AgentStreamResponder>()
  private defaultStreamResponder?: AgentStreamResponder

  onAgent(name: AgentName | 'chat', responder: AgentResponder): this {
    this.responders.set(name, responder)
    return this
  }

  setDefault(responder: AgentResponder): this {
    this.defaultResponder = responder
    return this
  }

  onAgentStream(name: AgentName | 'chat', responder: AgentStreamResponder): this {
    this.streamResponders.set(name, responder)
    return this
  }

  setDefaultStream(responder: AgentStreamResponder): this {
    this.defaultStreamResponder = responder
    return this
  }

  async execute(req: AgentRuntimeRequest): Promise<AgentRuntimeResult> {
    const responder = this.responders.get(req.agent) ?? this.defaultResponder
    if (!responder) {
      throw new Error(
        `MockAgentRuntime: no responder registered for agent='${req.agent}' and no default set`,
      )
    }
    req.beforePhysicalProviderCall?.('MODEL_REQUEST')
    return responder(req)
  }

  async executeWithPhysicalProviderFence(
    req: AgentRuntimeRequest,
    beforePhysicalProviderCall: () => void,
  ): Promise<AgentRuntimeResult> {
    let consumed = 0
    const result = await this.execute({
      ...req,
      beforePhysicalProviderCall: (phase) => {
        beforePhysicalProviderCall()
        if (phase === 'MODEL_REQUEST') consumed += 1
      },
    })
    if (consumed === 0) {
      throw new Error('CONTRACT_EDGE_MISMATCH: MockAgentRuntime did not consume the physical-call fence')
    }
    return result
  }

  async stream(
    req: AgentRuntimeRequest,
    callbacks: AgentRuntimeStreamCallbacks,
  ): Promise<AgentRuntimeResult> {
    if (req.signal?.aborted) {
      const err = new Error('aborted')
      err.name = 'AbortError'
      throw err
    }
    const streamResponder = this.streamResponders.get(req.agent) ?? this.defaultStreamResponder
    if (streamResponder) {
      req.beforePhysicalProviderCall?.('MODEL_REQUEST')
      return streamResponder(req, callbacks)
    }
    // Fallback: use the non-stream responder; emit the whole final content as
    // one text_delta so consumers exercising only the streaming path still see
    // it arrive via callbacks.
    const responder = this.responders.get(req.agent) ?? this.defaultResponder
    if (!responder) {
      throw new Error(
        `MockAgentRuntime: no stream responder for agent='${req.agent}' and no fallback non-stream responder either`,
      )
    }
    req.beforePhysicalProviderCall?.('MODEL_REQUEST')
    const result = await responder(req)
    callbacks.onTextDelta?.(result.content)
    result.toolCalls?.forEach((tc) => callbacks.onToolCall?.(tc))
    return result
  }
}
