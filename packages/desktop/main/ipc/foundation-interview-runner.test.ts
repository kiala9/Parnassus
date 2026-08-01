import { describe, expect, it, vi } from 'vitest'
import type {
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  AgentRuntimeStreamCallbacks,
} from '@muses/writing-core'
import { createFoundationInterview } from '../sessions/foundation-interview'
import {
  FoundationCallError,
  runFoundationBriefToolLoop,
  runFoundationModelCall,
} from './foundation-interview-runner'
import {
  appendFoundationEvidence,
  foundationExcerptHash,
} from '../sessions/foundation-evidence'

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
      stream: vi.fn(async (): Promise<AgentRuntimeResult> => ({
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

describe('runFoundationBriefToolLoop', () => {
  it('retrieves bounded immutable evidence, discloses verifiable refs, and aggregates every call', async () => {
    const base = createFoundationInterview({
      messages: [],
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const source = appendFoundationEvidence(base.evidenceArchive!, {
      kind: 'source_message',
      revision: 1,
      authority: 'author',
      sourceMessageId: 'message-priest',
      title: '作者消息',
      content: '之前聊天里的神父负责保管被抹去的神籍注销册。',
    })
    const interview = {
      ...base,
      evidenceArchive: source.archive,
      anchors: {
        ...base.anchors,
        protagonist_core: {
          ...base.anchors.protagonist_core,
          status: 'answered' as const,
          option: {
            id: 'option-2',
            label: '逃祭活牲',
            description: '主角从祭典中逃生。',
            consequence: '神父持续追捕。',
          },
          reason: '让之前聊天里的神父成为中期对手。',
        },
      },
    }
    const artifact = source.artifact
    const ref = {
      artifactId: artifact.artifactId,
      revision: artifact.revision,
      contentHash: artifact.contentHash,
      excerptHash: foundationExcerptHash(artifact.content),
    }
    const results: AgentRuntimeResult[] = [{
      content: '',
      sessionId: 'query',
      tokens: { prompt: 100, completion: 5, cacheWrite: 80 },
      toolCalls: [{
        type: 'toolCall',
        id: 'query-tool',
        name: 'query_foundation_evidence',
        arguments: { query: '神父' },
      }],
    }, {
      content: '',
      sessionId: 'read',
      tokens: { prompt: 40, completion: 4, cacheRead: 90 },
      toolCalls: [{
        type: 'toolCall',
        id: 'read-tool',
        name: 'read_foundation_evidence',
        arguments: { artifactIds: [artifact.artifactId] },
      }],
    }, {
      content: '',
      sessionId: 'final',
      tokens: { prompt: 30, completion: 12, cacheRead: 110 },
      toolCalls: [{
        type: 'toolCall',
        id: 'brief-tool',
        name: 'submit_foundation_brief_v2',
        arguments: {
          sourceSummary: '作者在神权秩序中安排了追捕关系。',
          narrativeSummary: '逃祭者会被掌握旧神籍的神父持续追捕。',
          commentResolutions: [{
            commentId: 'anchor:protagonist_core',
            commentHash: 'a'.repeat(64),
            status: 'grounded',
            interpretation: '神父来自更早的作者消息。',
            canonicalSupplement: '神父作为中期对手持续追捕主角。',
            evidenceRefs: [ref],
          }],
        },
      }],
    }]
    const requests: AgentRuntimeRequest[] = []
    const runtime: AgentRuntime = {
      execute: vi.fn(),
      stream: vi.fn(async (request) => {
        requests.push(request)
        return results.shift()!
      }),
    }
    const onUsage = vi.fn()
    const output = await runFoundationBriefToolLoop({
      runtime,
      interview,
      basisFingerprint: 'basis-1',
      route: {
        matched: false,
        provider: 'codex',
        model: 'gpt-5.6',
        temperature: 0.3,
      },
      onUsage,
    })

    expect(requests).toHaveLength(3)
    expect(requests.every((request) => request.toolChoice === 'required')).toBe(true)
    expect(requests.every((request) => request.cacheBoundaryMessageIndex === 0)).toBe(true)
    expect(requests[0]?.tools?.map((tool) => tool.name)).toEqual([
      'query_foundation_evidence',
      'read_foundation_evidence',
      'submit_foundation_brief_v2',
    ])
    expect(onUsage).toHaveBeenCalledTimes(3)
    expect(output.interview.usage).toMatchObject({
      calls: 3,
      promptTokens: 170,
      completionTokens: 21,
      cacheReadTokens: 200,
      cacheWriteTokens: 80,
    })
    expect(output.disclosedRefs.has(`${ref.artifactId}:${ref.excerptHash}`)).toBe(true)
    expect(requests[2]?.messages.some((message) => message.content.includes('神籍注销册')))
      .toBe(true)
  })

  it('uses only one repair for an invalid final schema', async () => {
    const interview = createFoundationInterview({
      messages: [],
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const runtime: AgentRuntime = {
      execute: vi.fn(),
      stream: vi.fn(async (): Promise<AgentRuntimeResult> => ({
        content: '',
        sessionId: 'invalid-final',
        toolCalls: [{
          type: 'toolCall',
          id: 'invalid-final-tool',
          name: 'submit_foundation_brief_v2',
          arguments: { sourceSummary: '', narrativeSummary: '' },
        }],
      })),
    }
    await expect(runFoundationBriefToolLoop({
      runtime,
      interview,
      basisFingerprint: 'basis-2',
      route: {
        matched: false,
        provider: 'codex',
        model: 'gpt-5.6',
        temperature: 0.3,
      },
    })).rejects.toBeInstanceOf(FoundationCallError)
    expect(runtime.stream).toHaveBeenCalledTimes(2)
  })

  it('uses the same single final repair for host-rejected evidence semantics', async () => {
    const interview = createFoundationInterview({
      messages: [],
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const runtime: AgentRuntime = {
      execute: vi.fn(),
      stream: vi.fn(async (): Promise<AgentRuntimeResult> => ({
        content: '',
        sessionId: 'semantic-final',
        toolCalls: [{
          type: 'toolCall',
          id: 'semantic-final-tool',
          name: 'submit_foundation_brief_v2',
          arguments: {
            sourceSummary: '来源摘要',
            narrativeSummary: '连贯摘要',
            commentResolutions: [],
          },
        }],
      })),
    }
    const validateFinal = vi.fn()
      .mockImplementationOnce(() => {
        throw new Error('虚构 artifact')
      })
    const result = await runFoundationBriefToolLoop({
      runtime,
      interview,
      basisFingerprint: 'basis-3',
      route: {
        matched: false,
        provider: 'codex',
        model: 'gpt-5.6',
        temperature: 0.3,
      },
      validateFinal,
    })
    expect(result.value.sourceSummary).toBe('来源摘要')
    expect(validateFinal).toHaveBeenCalledTimes(2)
    expect(runtime.stream).toHaveBeenCalledTimes(2)
  })
})
