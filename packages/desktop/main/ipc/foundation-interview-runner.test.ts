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

  it('repairs an invalid dedicated Fusion payload once and accepts exactly three structured candidates', async () => {
    const results: AgentRuntimeResult[] = [{
      content: '',
      sessionId: 'fusion-invalid',
      tokens: { prompt: 40, completion: 7 },
      toolCalls: [{
        type: 'toolCall',
        id: 'fusion-invalid-tool',
        name: 'submit_foundation_fusion',
        arguments: {
          questionId: 'q-1',
          revision: 2,
          candidates: [{
            id: 'fusion-a',
            label: '缺少结构标签',
            description: '非法候选',
            consequence: '必须触发修复',
          }],
        },
      }],
    }, {
      content: '',
      sessionId: 'fusion-valid',
      tokens: { prompt: 24, completion: 11, cacheRead: 30 },
      toolCalls: [{
        type: 'toolCall',
        id: 'fusion-valid-tool',
        name: 'submit_foundation_fusion',
        arguments: {
          questionId: 'q-1',
          revision: 2,
          candidates: [{
            id: 'fusion-a',
            structureLabel: '因果闭环',
            label: '罪证夺名',
            description: '审判罪证触发夺名',
            consequence: '历史随胜利被改写',
          }, {
            id: 'fusion-b',
            structureLabel: '阶段递进',
            label: '真名终审',
            description: '罪证链最终进入真名终审',
            consequence: '主角同时失去一段关系',
          }, {
            id: 'fusion-c',
            structureLabel: '并行分工',
            label: '众证销名',
            description: '调查与夺名在不同场景协同',
            consequence: '证人失去相关记忆',
          }],
        },
      }],
    }]
    const runtime: AgentRuntime = {
      execute: vi.fn(),
      stream: vi.fn(async () => results.shift()!),
    }
    const interview = createFoundationInterview({
      messages: [],
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })

    const output = await runFoundationModelCall({
      runtime,
      interview,
      action: '生成 Fusion 候选',
      expected: 'fusion',
      route: {
        matched: false,
        provider: 'codex',
        model: 'gpt-5.6',
        temperature: 0.3,
      },
    })

    expect(runtime.stream).toHaveBeenCalledTimes(2)
    expect(output.parsed).toMatchObject({
      kind: 'fusion',
      value: {
        questionId: 'q-1',
        revision: 2,
        candidates: [
          { id: 'fusion-a', structureLabel: '因果闭环' },
          { id: 'fusion-b', structureLabel: '阶段递进' },
          { id: 'fusion-c', structureLabel: '并行分工' },
        ],
      },
    })
    expect(output.interview.usage).toMatchObject({
      calls: 2,
      promptTokens: 64,
      completionTokens: 18,
      cacheReadTokens: 30,
      cacheReadReportedCalls: 1,
    })
  })
})
