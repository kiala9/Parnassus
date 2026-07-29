import { describe, expect, it, vi } from 'vitest'
import type {
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  AgentRuntimeStreamCallbacks,
} from '@muses/writing-core'
import { createFoundationInterview } from '../sessions/foundation-interview'
import { FoundationCallError, runFoundationModelCall } from './foundation-interview-runner'

function readyResult(tokens: AgentRuntimeResult['tokens']): AgentRuntimeResult {
  return {
    content: '',
    sessionId: 'runner',
    ...(tokens ? { tokens } : {}),
    toolCalls: [{
      type: 'toolCall',
      id: 'tool-ready',
      name: 'propose_foundation_ready',
      arguments: {
        readinessRationale: '已具备可测试的长线冲突',
        unresolved: [],
        conflicts: [],
      },
    }],
  }
}

describe('runFoundationModelCall', () => {
  it('uses required tool choice, stable cache boundary, one schema repair, and aggregates both attempts', async () => {
    const requests: AgentRuntimeRequest[] = []
    const results: AgentRuntimeResult[] = [
      {
        content: 'plain text is invalid',
        sessionId: 'first',
        tokens: { prompt: 100, completion: 5, cacheWrite: 90 },
      },
      readyResult({ prompt: 30, completion: 8, cacheRead: 85 }),
    ]
    const runtime: AgentRuntime = {
      execute: vi.fn(),
      stream: vi.fn(async (
        request: AgentRuntimeRequest,
        _callbacks: AgentRuntimeStreamCallbacks,
      ) => {
        requests.push(request)
        return results.shift()!
      }),
    }
    const interview = createFoundationInterview({
      messages: [],
      providerId: 'anthropic',
      modelSlug: 'claude-sonnet',
    })
    const output = await runFoundationModelCall({
      runtime,
      interview,
      action: '开始',
      expected: 'interview',
      route: {
        matched: false,
        provider: 'anthropic',
        model: 'claude-sonnet',
        temperature: 0.4,
      },
    })
    expect(requests).toHaveLength(2)
    expect(requests.every((request) => request.toolChoice === 'required')).toBe(true)
    expect(requests.every((request) => request.cacheBoundaryMessageIndex === 0)).toBe(true)
    expect(requests[1]?.messages.at(-1)?.content).toContain('唯一一次修复机会')
    expect(output.parsed.kind).toBe('ready')
    expect(output.interview.usage).toMatchObject({
      calls: 2,
      promptTokens: 130,
      completionTokens: 13,
      cacheReadTokens: 85,
      cacheReadReportedCalls: 1,
      cacheWriteTokens: 90,
      cacheWriteReportedCalls: 1,
    })
  })

  it('fails closed after the single repair attempt', async () => {
    const runtime: AgentRuntime = {
      execute: vi.fn(),
      stream: vi.fn(async () => ({
        content: 'still no tool',
        sessionId: 'invalid',
        tokens: { prompt: 10, completion: 2 },
      })),
    }
    const interview = createFoundationInterview({
      messages: [],
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    await expect(runFoundationModelCall({
      runtime,
      interview,
      action: '开始',
      expected: 'interview',
      route: {
        matched: false,
        provider: 'codex',
        model: 'gpt-5.6',
        temperature: 0.3,
      },
    })).rejects.toBeInstanceOf(FoundationCallError)
  })
})
