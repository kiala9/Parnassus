import type { AgentRuntime, AgentRuntimeRequest, AgentMessage } from '@muses/writing-core'
import type { Tool, ToolCall } from '@earendil-works/pi-ai'

export type ConsentDecision =
  | { decision: 'approve'; editedArgs?: unknown }
  | { decision: 'decline' }

export interface ToolProposal {
  readonly toolCallId: string
  readonly name: string
  readonly args: unknown
}

export interface OrchestratorSegmentUpdate {
  readonly toolCallId: string
  readonly state: 'pending' | 'running' | 'done' | 'declined'
  readonly resultText?: string
}

export interface RunOrchestratorTurnArgs {
  readonly runtime: AgentRuntime
  readonly baseRequest: AgentRuntimeRequest
  readonly tools: Tool[]
  readonly dispatch: (agent: string, args: unknown) => Promise<{ ok: boolean; result?: unknown; error?: string }>
  readonly isReadTool?: (name: string) => boolean
  readonly executeRead?: (name: string, args: unknown) => Promise<{ text: string }>
  readonly requestConsent: (p: ToolProposal) => Promise<ConsentDecision>
  readonly onSegment: (u: OrchestratorSegmentUpdate & { name: string; args: unknown }) => void
  readonly onTextDelta?: (d: string) => void
  readonly onThinkingDelta?: (d: string) => void
  readonly maxRounds?: number
}

export interface OrchestratorTurnResult {
  readonly finalText: string
  readonly rounds: number
}

const AGENT_FOR_TOOL: Record<string, 'planner' | 'auditor'> = { plan: 'planner', audit: 'auditor' }

export async function runOrchestratorTurn(
  args: RunOrchestratorTurnArgs,
): Promise<OrchestratorTurnResult> {
  const messages: AgentMessage[] = [...args.baseRequest.messages]
  const maxRounds = args.maxRounds ?? 8
  let finalText = ''
  let rounds = 0

  for (; rounds < maxRounds; rounds++) {
    const result = await args.runtime.stream(
      { ...args.baseRequest, messages, tools: args.tools },
      {
        ...(args.onTextDelta ? { onTextDelta: args.onTextDelta } : {}),
        ...(args.onThinkingDelta ? { onThinkingDelta: args.onThinkingDelta } : {}),
      },
    )
    finalText = result.content
    const calls = result.toolCalls ?? []
    if (calls.length === 0) return { finalText, rounds: rounds + 1 }

    // record the assistant's tool-call turn in history
    messages.push({ role: 'assistant', content: result.content })

    for (const call of calls) {
      args.onSegment({ toolCallId: call.id, name: call.name, args: call.arguments, state: 'pending' })
      if (args.isReadTool?.(call.name) && args.executeRead) {
        args.onSegment({ toolCallId: call.id, name: call.name, args: call.arguments, state: 'running' })
        const out = await args.executeRead(call.name, call.arguments)
        args.onSegment({ toolCallId: call.id, name: call.name, args: call.arguments, state: 'done', resultText: out.text })
        messages.push({ role: 'user', content: `[tool ${call.name} result]\n${out.text}` })
        continue
      }
      const decision = await args.requestConsent({ toolCallId: call.id, name: call.name, args: call.arguments })
      if (decision.decision === 'decline') {
        args.onSegment({ toolCallId: call.id, name: call.name, args: call.arguments, state: 'declined' })
        messages.push({ role: 'user', content: `[tool ${call.name} declined by user]` })
        continue
      }
      args.onSegment({ toolCallId: call.id, name: call.name, args: call.arguments, state: 'running' })
      const dispatchArgs = decision.editedArgs ?? call.arguments
      const agent = AGENT_FOR_TOOL[call.name] ?? call.name
      const out = await args.dispatch(agent, dispatchArgs)
      const resultText = out.ok ? safeJson(out.result) : `ERROR: ${out.error ?? 'dispatch failed'}`
      args.onSegment({ toolCallId: call.id, name: call.name, args: dispatchArgs, state: 'done', resultText })
      messages.push({ role: 'user', content: `[tool ${call.name} result]\n${resultText}` })
    }
  }
  return { finalText, rounds }
}

function safeJson(v: unknown): string {
  try { return typeof v === 'string' ? v : JSON.stringify(v, null, 2) } catch { return String(v) }
}
