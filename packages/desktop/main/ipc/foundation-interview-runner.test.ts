import { describe, expect, it, vi } from 'vitest'
import type {
  AgentMessage,
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  AgentRuntimeStreamCallbacks,
} from '@muses/writing-core'
import { createFoundationInterview } from '../sessions/foundation-interview'
import {
  FoundationCallError,
  runFoundationBriefToolLoop,
  runFoundationBriefV3ToolLoop,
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

  it('uses the dedicated Canon-only workset and readiness tool', async () => {
    const requests: AgentRuntimeRequest[] = []
    const runtime: AgentRuntime = {
      execute: vi.fn(),
      stream: vi.fn(async (request: AgentRuntimeRequest) => {
        requests.push(request)
        return readyResult({ prompt: 12, completion: 3 })
      }),
    }
    const sourceSentinel = 'SOURCE_ONLY_SENTINEL'
    const commentSentinel = 'AUTHOR_COMMENT_SENTINEL'
    const questionSentinel = 'MODEL_QUESTION_SENTINEL'
    const supplementalIdSentinel = 'MODEL_QUESTION_ID_SENTINEL'
    const optionIdSentinel = 'MODEL_OPTION_ID_SENTINEL'
    const slotIdSentinel = 'MODEL_SLOT_ID_SENTINEL'
    const base = createFoundationInterview({
      messages: [{
        id: 'source',
        role: 'user',
        content: sourceSentinel,
        createdAt: '2026-08-02T00:00:00.000Z',
      }],
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const interview = {
      ...base,
      anchors: {
        ...base.anchors,
        premise_hook: {
          ...base.anchors.premise_hook,
          status: 'answered' as const,
          option: {
            id: optionIdSentinel,
            slotId: slotIdSentinel,
            label: '注销神籍',
            description: '注销神籍是全书的前提。',
            consequence: '主角必须承担代价。',
          },
          reason: commentSentinel,
        },
      },
      supplementalQuestions: [{
        id: supplementalIdSentinel,
        question: questionSentinel,
        status: 'answered' as const,
        option: {
          id: optionIdSentinel,
          slotId: slotIdSentinel,
          label: '拒绝供奉',
          description: '主角不能依赖供奉。',
          consequence: '必须寻找替代资源。',
        },
        createdAt: '2026-08-02T00:00:00.000Z',
        updatedAt: '2026-08-02T00:00:00.000Z',
      }],
    }
    const output = await runFoundationModelCall({
      runtime,
      interview,
      action: `作者回答：${commentSentinel}`,
      expected: 'readiness',
      route: {
        matched: false,
        provider: 'codex',
        model: 'gpt-5.6',
        temperature: 0.3,
      },
    })

    expect(output.parsed.kind).toBe('ready')
    expect(requests).toHaveLength(1)
    expect(requests[0]?.tools?.map((tool) => tool.name)).toEqual(['propose_foundation_ready'])
    const workset = requests[0]?.messages.map((message) => message.content).join('\n') ?? ''
    expect(workset).not.toContain(sourceSentinel)
    expect(workset).not.toContain(commentSentinel)
    expect(workset).not.toContain(questionSentinel)
    expect(workset).not.toContain(supplementalIdSentinel)
    expect(workset).not.toContain(optionIdSentinel)
    expect(workset).not.toContain(slotIdSentinel)
    expect(workset).toContain('supplemental-1')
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

describe('runFoundationBriefV3ToolLoop', () => {
  it('keeps post-Grill source bodies in the bounded comment phase and out of the clean synthesis phase', async () => {
    const requests: AgentRuntimeRequest[] = []
    const sourceOnlyBody = 'SOURCE_ONLY_SENTINEL：Grill 结束后，作者补充神父会保管注销册。'
    const anchorComment = 'ANCHOR_COMMENT_ONLY_SENTINEL：旧神父照旧追捕主角。'
    const supplementalComment = 'SUPPLEMENTAL_COMMENT_ONLY_SENTINEL：第一卷必须留下失败样本。'
    const skippedQuestion = 'SKIPPED_QUESTION_SENTINEL：既然神父保管注销册，该如何处置？'
    const needsReviewComment = 'NEEDS_REVIEW_COMMENT_SENTINEL：旧决定已经不再适用。'
    const needsReviewSupplement = 'NEEDS_REVIEW_SUPPLEMENT_SENTINEL：旧神父保管注销册。'
    const customComment = 'CUSTOM_COMMENT_SENTINEL：自定义代价需要保留。'
    const customSupplement = 'CUSTOM_SUPPLEMENT_SENTINEL：第一卷必须展示代价样本。'
    const legacyNestedField = 'LEGACY_NESTED_FIELD_SENTINEL：旧证据快照不能进入 clean synthesis。'
    const base = createFoundationInterview({
      messages: [{
        id: 'post-grill-author-message',
        role: 'user',
        content: sourceOnlyBody,
        createdAt: '2026-08-02T00:00:00.000Z',
      }],
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const artifact = base.evidenceArchive!.artifacts.find((candidate) =>
      candidate.sourceMessageId === 'post-grill-author-message')!
    const evidenceRef = {
      artifactId: artifact.artifactId,
      revision: artifact.revision,
      contentHash: artifact.contentHash,
      excerptHash: foundationExcerptHash(artifact.content),
      excerptSnapshot: artifact.content,
    }
    const interview = {
      ...base,
      anchors: {
        ...base.anchors,
        premise_hook: {
          ...base.anchors.premise_hook,
          status: 'answered' as const,
          option: {
            id: 'canonical-option',
            label: '神籍注销',
            description: '主角以可验证的程序注销神籍。',
            consequence: '每次注销都引发新的神权反扑。',
            legacyExcerptSnapshot: legacyNestedField,
          },
          fusion: {
            generation: 1,
            sourceOptions: [{
              id: 'fusion-source',
              label: '旧源卡',
              description: '用于验证 legacy 字段不会透传。',
              consequence: '代价留在卡片中。',
              legacyExcerptSnapshot: legacyNestedField,
            }],
            strategy: 'causal' as const,
            legacyExcerptSnapshot: legacyNestedField,
          },
          reason: anchorComment,
        },
        protagonist_core: {
          ...base.anchors.protagonist_core,
          status: 'needs_review' as const,
          option: {
            id: 'stale-option',
            label: 'STALE_OPTION_SENTINEL：旧神父档案员',
            description: 'STALE_OPTION_DESCRIPTION_SENTINEL：已经失效的卡片。',
            consequence: '旧决定不能继续作为 canon。',
          },
          customText: 'STALE_CUSTOM_SENTINEL：旧身份。',
          fusion: {
            generation: 1,
            sourceOptions: [{
              id: 'stale-fusion-source',
              label: 'STALE_FUSION_SENTINEL：旧来源',
              description: '旧融合也不能进入 clean synthesis。',
              consequence: '旧代价。',
            }],
            strategy: 'causal' as const,
          },
          reason: needsReviewComment,
        },
        long_term_opponent: {
          ...base.anchors.long_term_opponent,
          status: 'na' as const,
          option: {
            id: 'na-stale-option',
            label: 'NA_STALE_OPTION_SENTINEL：旧对手',
            description: 'NA_STALE_DESCRIPTION_SENTINEL：不应进入 clean synthesis。',
          },
          customText: 'NA_STALE_CUSTOM_SENTINEL：旧对手身份。',
          fusion: {
            generation: 1,
            sourceOptions: [{
              id: 'na-stale-fusion-source',
              label: 'NA_STALE_FUSION_SENTINEL：旧来源',
              description: '旧 Fusion 不能进入 clean synthesis。',
            }],
            strategy: 'causal' as const,
          },
        },
        irreversible_cost: {
          ...base.anchors.irreversible_cost,
          status: 'custom' as const,
          customText: 'CUSTOM_CANONICAL_SENTINEL：每次注销都会失去一个可验证的关系。',
          option: {
            id: 'custom-stale-option',
            label: 'CUSTOM_STALE_OPTION_SENTINEL：旧代价卡',
            description: '自定义决定不应携带这张旧卡。',
          },
          fusion: {
            generation: 1,
            sourceOptions: [{
              id: 'custom-stale-fusion-source',
              label: 'CUSTOM_STALE_FUSION_SENTINEL：旧融合',
              description: '自定义决定不应携带旧融合。',
            }],
            strategy: 'causal' as const,
          },
          reason: customComment,
        },
      },
      supplementalQuestions: [{
        id: 'supplemental-1',
        question: '第一卷必须预留什么验证？',
        status: 'custom' as const,
        customText: '第一卷留下可验证的失败样本。',
        reason: supplementalComment,
        createdAt: '2026-08-02T00:00:00.000Z',
        updatedAt: '2026-08-02T00:00:00.000Z',
      }, {
        id: 'supplemental-skipped',
        question: skippedQuestion,
        status: 'skipped' as const,
        createdAt: '2026-08-02T00:00:00.000Z',
        updatedAt: '2026-08-02T00:00:00.000Z',
      }],
    }
    const runtime: AgentRuntime = {
      execute: vi.fn(),
      stream: vi.fn(async (request) => {
        requests.push({
          ...request,
          messages: request.messages.map((message: AgentMessage) => ({ ...message })),
        })
        const turn = requests.length
        if (turn === 1) return {
          content: '',
          sessionId: 'v3-query',
          toolCalls: [{
            type: 'toolCall',
            id: 'brief-v3-query-1',
            name: 'query_foundation_evidence',
            arguments: { query: '注销册' },
          }, {
            type: 'toolCall',
            id: 'brief-v3-query-2',
            name: 'query_foundation_evidence',
            arguments: { query: '注销册' },
          }, {
            type: 'toolCall',
            id: 'brief-v3-query-3',
            name: 'query_foundation_evidence',
            arguments: { query: '注销册' },
          }, {
            type: 'toolCall',
            id: 'brief-v3-query-4',
            name: 'query_foundation_evidence',
            arguments: { query: '注销册' },
          }],
        } satisfies AgentRuntimeResult
        if (turn === 2) return {
          content: '',
          sessionId: 'v3-comment-resolution',
          toolCalls: [{
            type: 'toolCall',
            id: 'brief-v3-comment-resolution',
            name: 'resolve_foundation_comments_v3',
            arguments: {
              commentResolutions: [{
                commentId: 'anchor:premise_hook',
                commentHash: foundationExcerptHash(anchorComment),
                status: 'grounded',
                interpretation: '作者指定旧神父保持追捕关系。',
                canonicalSupplement: '旧神父持续追捕主角。',
                evidenceRefs: [evidenceRef],
              }, {
                commentId: 'supplemental:supplemental-1',
                commentHash: foundationExcerptHash(supplementalComment),
                status: 'self_contained',
                interpretation: '作者要求第一卷留下可验证的失败样本。',
                canonicalSupplement: '第一卷必须留下可验证的失败样本。',
                evidenceRefs: [],
              }, {
                commentId: 'anchor:protagonist_core',
                commentHash: foundationExcerptHash(needsReviewComment),
                status: 'self_contained',
                interpretation: '旧决定已经进入 review。',
                canonicalSupplement: needsReviewSupplement,
                evidenceRefs: [],
              }, {
                commentId: 'anchor:irreversible_cost',
                commentHash: foundationExcerptHash(customComment),
                status: 'self_contained',
                interpretation: '作者确认自定义代价。',
                canonicalSupplement: customSupplement,
                evidenceRefs: [],
              }],
            },
          }],
        } satisfies AgentRuntimeResult
        return {
          content: '',
          sessionId: 'v3-synthesis',
          toolCalls: [{
            type: 'toolCall',
            id: 'brief-v3-tool',
            name: 'submit_foundation_brief_v3',
            arguments: {
              synthesis: {
                projectDefinition: {
                  text: '一个靠注销神籍撬动神权秩序的长篇项目。',
                  decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
                },
                coherenceClaims: [],
                serializationLogic: {
                  repeatableLoop: {
                    text: '每次注销都迫使主角面对新的神权反扑。',
                    decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
                  },
                  escalationPath: {
                    text: '注销对象逐步从个人神籍升级为制度核心。',
                    decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
                  },
                },
                terminalPromise: {
                  text: '主角最终必须决定是否保留神权本身。',
                  decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
                },
                weakLinks: [],
              },
            },
          }],
        } satisfies AgentRuntimeResult
      }),
    }
    const validateCommentResolutions = vi.fn((resolutions, disclosedRefs) => {
      expect(disclosedRefs.has(`${evidenceRef.artifactId}:${evidenceRef.excerptHash}`)).toBe(true)
      expect(resolutions).toEqual([
        expect.objectContaining({
          commentId: 'anchor:premise_hook',
          evidenceRefs: [evidenceRef],
        }),
        expect.objectContaining({
          commentId: 'supplemental:supplemental-1',
          evidenceRefs: [],
        }),
        expect.objectContaining({
          commentId: 'anchor:protagonist_core',
          canonicalSupplement: needsReviewSupplement,
        }),
        expect.objectContaining({
          commentId: 'anchor:irreversible_cost',
          canonicalSupplement: customSupplement,
        }),
      ])
      return [{
        commentId: 'anchor:premise_hook',
        commentHash: foundationExcerptHash(anchorComment),
        authorCommentRaw: anchorComment,
        status: 'grounded' as const,
        interpretation: '作者指定旧神父保持追捕关系。',
        canonicalSupplement: '旧神父持续追捕主角。',
        evidenceRefs: [evidenceRef],
        resolvedAt: '2026-08-02T00:00:01.000Z',
        model: {
          providerId: 'codex',
          modelSlug: 'gpt-5.6',
          cacheLineageId: interview.cacheLineageId,
        },
      }, {
        commentId: 'supplemental:supplemental-1',
        commentHash: foundationExcerptHash(supplementalComment),
        authorCommentRaw: supplementalComment,
        status: 'self_contained' as const,
        interpretation: '作者要求第一卷留下可验证的失败样本。',
        canonicalSupplement: '第一卷必须留下可验证的失败样本。',
        evidenceRefs: [],
        resolvedAt: '2026-08-02T00:00:01.000Z',
        model: {
          providerId: 'codex',
          modelSlug: 'gpt-5.6',
          cacheLineageId: interview.cacheLineageId,
        },
      }, {
        commentId: 'anchor:protagonist_core',
        commentHash: foundationExcerptHash(needsReviewComment),
        authorCommentRaw: needsReviewComment,
        status: 'self_contained' as const,
        interpretation: '旧决定已经进入 review。',
        canonicalSupplement: needsReviewSupplement,
        evidenceRefs: [],
        resolvedAt: '2026-08-02T00:00:01.000Z',
        model: {
          providerId: 'codex',
          modelSlug: 'gpt-5.6',
          cacheLineageId: interview.cacheLineageId,
        },
      }, {
        commentId: 'anchor:irreversible_cost',
        commentHash: foundationExcerptHash(customComment),
        authorCommentRaw: customComment,
        status: 'self_contained' as const,
        interpretation: '作者确认自定义代价。',
        canonicalSupplement: customSupplement,
        evidenceRefs: [],
        resolvedAt: '2026-08-02T00:00:01.000Z',
        model: {
          providerId: 'codex',
          modelSlug: 'gpt-5.6',
          cacheLineageId: interview.cacheLineageId,
        },
      }]
    })

    const output = await runFoundationBriefV3ToolLoop({
      runtime,
      interview,
      basisFingerprint: 'basis-v3',
      route: {
        matched: false,
        provider: 'codex',
        model: 'gpt-5.6',
        temperature: 0.3,
      },
      validateCommentResolutions,
    })

    expect(output.value.synthesis.projectDefinition.text).toContain('注销神籍')
    expect(output.value.commentResolutions[0]?.evidenceRefs[0]?.excerptSnapshot).toBe(sourceOnlyBody)
    expect(validateCommentResolutions).toHaveBeenCalledTimes(1)
    expect(requests).toHaveLength(3)
    expect(requests[0]?.tools?.map((tool) => tool.name)).toEqual([
      'query_foundation_evidence',
      'read_foundation_evidence',
      'resolve_foundation_comments_v3',
    ])
    expect(requests[0]?.messages.some((message) => message.content.includes(sourceOnlyBody))).toBe(false)
    expect(requests[0]?.messages.some((message) => message.content.includes('STALE_OPTION_SENTINEL'))).toBe(true)
    expect(requests[1]?.messages.some((message) => message.content.includes(sourceOnlyBody))).toBe(true)
    const boundedRetrievalResults = requests[1]?.messages.filter((message) =>
      message.role === 'user'
      && message.content.startsWith('[tool query_foundation_evidence result]')) ?? []
    expect(boundedRetrievalResults).toHaveLength(3)
    expect(requests[1]?.messages.some((message) =>
      message.content.includes('本轮其余检索请求未执行'))).toBe(true)
    expect(requests[2]?.tools?.map((tool) => tool.name)).toEqual([
      'submit_foundation_brief_v3',
    ])
    expect(requests[2]?.messages.some((message) => message.content.includes(sourceOnlyBody))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes(anchorComment))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes(supplementalComment))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes(needsReviewComment))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes(needsReviewSupplement))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes(skippedQuestion))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes('STALE_OPTION_SENTINEL'))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes('STALE_CUSTOM_SENTINEL'))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes('STALE_FUSION_SENTINEL'))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes('CUSTOM_STALE_OPTION_SENTINEL'))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes('CUSTOM_STALE_FUSION_SENTINEL'))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes('NA_STALE_OPTION_SENTINEL'))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes('NA_STALE_CUSTOM_SENTINEL'))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes('NA_STALE_FUSION_SENTINEL'))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes(legacyNestedField))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes('excerptSnapshot'))).toBe(false)
    expect(requests[2]?.messages.some((message) => message.content.includes('神籍注销'))).toBe(true)
    expect(requests[2]?.messages.some((message) => message.content.includes('CUSTOM_CANONICAL_SENTINEL'))).toBe(true)
    expect(requests[2]?.messages.some((message) => message.content.includes(customSupplement))).toBe(true)
    expect(requests[2]?.messages.some((message) => message.content.includes('旧神父持续追捕主角。'))).toBe(true)
    expect(requests[2]?.messages.some((message) => message.content.includes('第一卷必须留下可验证的失败样本。'))).toBe(true)
  })
})
