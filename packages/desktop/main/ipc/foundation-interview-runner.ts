import type {
  AgentReasoningEffort,
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
} from '@muses/writing-core'
import type { FoundationInterviewV1 } from '../../shared/session'
import {
  FOUNDATION_BRIEF_TOOLS,
  FOUNDATION_INTERVIEW_TOOLS,
  addFoundationUsage,
  buildFoundationBriefMessages,
  buildFoundationMessages,
  parseFoundationToolCall,
  type ParsedFoundationToolCall,
} from '../sessions/foundation-interview'
import { streamWithStallGuard } from './streaming-turn'

export class FoundationCallError extends Error {
  constructor(
    message: string,
    readonly interview: FoundationInterviewV1,
  ) {
    super(message)
    this.name = 'FoundationCallError'
  }
}

export async function runFoundationModelCall(input: {
  runtime: AgentRuntime
  interview: FoundationInterviewV1
  action: string
  expected: 'interview' | 'brief' | 'fusion'
  route: AgentRuntimeRequest['route']
  reasoningEffort?: AgentReasoningEffort
  signal?: AbortSignal
  validateParsed?: (parsed: ParsedFoundationToolCall) => void
}): Promise<{
  parsed: ParsedFoundationToolCall
  result: AgentRuntimeResult
  interview: FoundationInterviewV1
}> {
  let interview = input.interview
  let lastError = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const action = attempt === 0
      ? input.action
      : `${input.action}\n上一次工具输出无效：${lastError}。这是唯一一次修复机会；必须调用一个合法工具。`
    const result = await streamWithStallGuard(
      input.runtime,
      {
        agent: 'chat',
        stage: 'chat',
        bookId: 'scratch',
        messages: input.expected === 'brief'
          ? buildFoundationBriefMessages(interview)
          : buildFoundationMessages(interview, action),
        route: input.route,
        ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
        tools: input.expected === 'brief'
          ? FOUNDATION_BRIEF_TOOLS
          : FOUNDATION_INTERVIEW_TOOLS,
        toolChoice: 'required',
        cacheBoundaryMessageIndex: 0,
        ...(input.signal ? { signal: input.signal } : {}),
      },
      {},
    )
    interview = addFoundationUsage(interview, result)
    const calls = result.toolCalls ?? []
    if (calls.length === 1) {
      try {
        const parsed = parseFoundationToolCall(calls[0]!, input.expected)
        input.validateParsed?.(parsed)
        return {
          parsed,
          result,
          interview,
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error)
      }
    } else {
      lastError = calls.length === 0
        ? '模型没有调用工具'
        : `模型调用了 ${calls.length} 个工具，预期恰好 1 个`
    }
  }
  throw new FoundationCallError(`立项访谈工具输出无效：${lastError}`, interview)
}
