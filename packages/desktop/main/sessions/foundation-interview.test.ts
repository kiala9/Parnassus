import { describe, expect, it } from 'vitest'
import type { AgentRuntimeResult } from '@muses/writing-core'
import type { AskQuestionSegment, ChatMessage } from '../../shared/session'
import {
  addFoundationUsage,
  applyImpactReview,
  buildFoundationBriefV3SynthesisMessages,
  buildFoundationMessages,
  buildFoundationReadinessMessages,
  createFoundationBrief,
  createFoundationBriefV2,
  createFoundationBriefV3,
  createFoundationInterview,
  foundationFusionGenerationIsCurrent,
  foundationFusionInputFingerprint,
  normalizeFoundationBriefV3SynthesisDecisionRefs,
  normalizeFoundationFusionDraft,
  recordFoundationResponse,
  snapshotFoundationSource,
  validateFoundationBriefV3Draft,
  validateFoundationFusionResult,
} from './foundation-interview'
import { foundationContentHash } from './foundation-evidence'

function messages(): ChatMessage[] {
  return [
    {
      id: 'user-1',
      role: 'user',
      content: '我想写一个神权秩序被挑战的故事',
      createdAt: '2026-07-30T00:00:00.000Z',
    },
    {
      id: 'assistant-1',
      role: 'assistant',
      content: '先确定主角。',
      createdAt: '2026-07-30T00:00:01.000Z',
    },
  ]
}

function question(): AskQuestionSegment {
  return {
    kind: 'askQuestion',
    toolCallId: 'tool-1',
    questionId: 'q-1',
    interviewId: 'foundation-1',
    anchorKey: 'premise_hook',
    question: '故事的前提钩子是什么？',
    options: [
      {
        id: 'a',
        slotId: 'slot-1',
        label: '注销神籍',
        description: '主角必须找到神的真名',
        consequence: '每次调查都会失去一段人际关系',
      },
      {
        id: 'b',
        slotId: 'slot-2',
        label: '反向供奉',
        description: '主角让神依赖人类',
        consequence: '主角逐渐成为新神',
      },
      {
        id: 'c',
        slotId: 'slot-3',
        label: '神权审计',
        description: '主角证明神迹是债务',
        consequence: '城市秩序会随真相崩塌',
      },
    ],
    allowFreeform: true,
    allowSkip: true,
    allowCancel: true,
    revision: 1,
    state: 'waiting',
    lockedOptionIds: [],
    rerollCount: 0,
  }
}

function supplementalQuestion(): AskQuestionSegment {
  const { anchorKey: _anchorKey, ...base } = question()
  void _anchorKey
  return {
    ...base,
    questionId: 'supplemental-1',
    question: '八个锚点之间还有哪一条隐含冲突必须先解决？',
  }
}

describe('Foundation interview state', () => {
  it('freezes source and excludes prior Foundation Ask cards from a restart snapshot', () => {
    const source = messages()
    source.push({
      id: 'assistant-grill',
      role: 'assistant',
      content: '',
      createdAt: '2026-07-30T00:00:02.000Z',
      segments: [question()],
    })
    const snapshot = snapshotFoundationSource(source)
    expect(snapshot.sourceSnapshot).toContain('神权秩序')
    expect(snapshot.sourceSnapshot).not.toContain('注销神籍')
    expect(snapshot.sourceMessageIds).toEqual(['user-1', 'assistant-1'])
  })

  it('keeps option, custom, skipped and N/A semantics distinct', () => {
    const base = createFoundationInterview({
      messages: messages(),
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const withCurrent = {
      ...base,
      currentQuestion: { messageId: 'assistant-grill', questionId: 'q-1', revision: 1 },
    }
    const option = recordFoundationResponse(withCurrent, question(), {
      kind: 'option',
      optionId: 'a',
      note: '它能把调查与代价绑在一起',
    })
    expect(option.anchors.premise_hook).toMatchObject({
      status: 'answered',
      reason: '它能把调查与代价绑在一起',
    })
    expect(option.currentQuestion).toBeUndefined()

    const custom = recordFoundationResponse(withCurrent, question(), {
      kind: 'freeform',
      text: '主角是神明遗产的清算人',
    })
    expect(custom.anchors.premise_hook).toMatchObject({
      status: 'custom',
      customText: '主角是神明遗产的清算人',
    })

    const skipped = recordFoundationResponse(withCurrent, question(), { kind: 'skipped' })
    expect(skipped.anchors.premise_hook.status).toBe('skipped')
    expect(skipped.anchors.premise_hook.status).not.toBe('na')
  })

  it('appends anchorless supplemental answers and copies their full cards into Brief', () => {
    const base = createFoundationInterview({
      messages: messages(),
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const segment = supplementalQuestion()
    const answered = recordFoundationResponse({
      ...base,
      currentQuestion: {
        messageId: 'assistant-supplemental',
        questionId: segment.questionId,
        revision: 1,
      },
    }, segment, {
      kind: 'option',
      optionId: 'a',
      note: '让终局代价反过来约束前期调查',
    })

    expect(answered.supplementalQuestions).toHaveLength(1)
    expect(answered.supplementalQuestions?.[0]).toMatchObject({
      id: 'supplemental-1',
      status: 'answered',
      option: {
        label: '注销神籍',
        description: '主角必须找到神的真名',
        consequence: '每次调查都会失去一段人际关系',
      },
      reason: '让终局代价反过来约束前期调查',
    })
    expect(answered.currentQuestion).toBeUndefined()

    const revised = recordFoundationResponse({
      ...answered,
      currentQuestion: {
        messageId: 'assistant-supplemental',
        questionId: segment.questionId,
        revision: 2,
      },
    }, { ...segment, revision: 2 }, {
      kind: 'freeform',
      text: '终局规则必须在第一卷留下可验证的失败样本',
    })
    expect(revised.supplementalQuestions).toHaveLength(1)
    expect(revised.supplementalQuestions?.[0]).toMatchObject({
      id: 'supplemental-1',
      status: 'custom',
      customText: '终局规则必须在第一卷留下可验证的失败样本',
    })

    const brief = createFoundationBrief(answered, {
      sourceSummary: '来源摘要',
      narrativeSummary: '连贯摘要',
    })
    expect(brief.supplementalQuestions?.[0]).toMatchObject({
      id: 'supplemental-1',
      question: '八个锚点之间还有哪一条隐含冲突必须先解决？',
      status: 'answered',
      value: '注销神籍\n方案正文：主角必须找到神的真名\n长期影响/代价：每次调查都会失去一段人际关系',
      reason: '让终局代价反过来约束前期调查',
    })
  })

  it('validates ordered two-card and three-card Fusion sources', () => {
    const segment = question()
    expect(normalizeFoundationFusionDraft(segment, {
      sourceOptionIds: ['c', 'a'],
      strategy: 'dominant',
      instruction: '  先保留夺名，再接审判  ',
    }, { requireReady: true })).toEqual({
      sourceOptionIds: ['c', 'a'],
      strategy: 'dominant',
      instruction: '先保留夺名，再接审判',
    })
    expect(normalizeFoundationFusionDraft(segment, {
      sourceOptionIds: ['a', 'b', 'c'],
      strategy: 'parallel',
    }, { requireReady: true }).sourceOptionIds).toEqual(['a', 'b', 'c'])
    expect(normalizeFoundationFusionDraft(segment, {
      sourceOptionIds: ['c', 'a'],
      strategy: 'explore' as 'free',
    }, { requireReady: true }).strategy).toBe('free')
    expect(() => normalizeFoundationFusionDraft(segment, {
      sourceOptionIds: ['a', 'a'],
      strategy: 'free',
    }, { requireReady: true })).toThrow('不能重复')
    expect(() => normalizeFoundationFusionDraft(segment, {
      sourceOptionIds: ['a', 'missing'],
      strategy: 'free',
    }, { requireReady: true })).toThrow('不存在或已经失效')
    expect(() => normalizeFoundationFusionDraft(segment, {
      sourceOptionIds: ['a'],
      strategy: 'free',
    }, { requireReady: true })).toThrow('至少需要两张')
  })

  it('validates Fusion identity, candidate IDs, and free-mode structure diversity', () => {
    const candidates = [{
      id: 'fusion-a',
      label: '案一',
      description: '机制一',
      consequence: '代价一',
      structureLabel: '因果闭环',
    }, {
      id: 'fusion-b',
      label: '案二',
      description: '机制二',
      consequence: '代价二',
      structureLabel: '阶段递进',
    }, {
      id: 'fusion-c',
      label: '案三',
      description: '机制三',
      consequence: '代价三',
      structureLabel: '并行分工',
    }]
    const validate = (
      value: {
        questionId: string
        revision: number
        candidates: typeof candidates
      },
      strategy: 'free' | 'dominant' = 'free',
    ) => validateFoundationFusionResult({
      value,
      questionId: 'q-1',
      revision: 2,
      sourceOptionIds: new Set(['a', 'b', 'c']),
      strategy,
    })

    expect(() => validate({
      questionId: 'q-1',
      revision: 2,
      candidates,
    })).not.toThrow()
    expect(() => validate({
      questionId: 'wrong',
      revision: 2,
      candidates,
    })).toThrow('错误的问题或 revision')
    expect(() => validate({
      questionId: 'q-1',
      revision: 2,
      candidates: candidates.map((candidate, index) =>
        index === 1 ? { ...candidate, id: 'fusion-a' } : candidate),
    })).toThrow('ID 重复')
    const sameStructure = candidates.map((candidate) => ({
      ...candidate,
      structureLabel: '主从嫁接',
    }))
    expect(() => validate({
      questionId: 'q-1',
      revision: 2,
      candidates: sameStructure,
    })).toThrow('不同关系结构')
    expect(() => validate({
      questionId: 'q-1',
      revision: 2,
      candidates: sameStructure,
    }, 'dominant')).not.toThrow()
    expect(() => validateFoundationFusionResult({
      value: {
        questionId: 'q-1',
        revision: 2,
        candidates: [candidates[0]!],
      },
      questionId: 'q-1',
      revision: 2,
      sourceOptionIds: new Set(['a', 'b', 'c']),
      strategy: 'dominant',
      expectedCandidateCount: 1,
    })).not.toThrow()
    expect(() => validateFoundationFusionResult({
      value: {
        questionId: 'q-1',
        revision: 2,
        candidates: [candidates[0]!],
      },
      questionId: 'q-1',
      revision: 2,
      sourceOptionIds: new Set(['a', 'b', 'c']),
      strategy: 'dominant',
    })).toThrow('必须返回 3 张')
  })

  it('derives Fusion stale state from the ordered draft and original-card snapshots', () => {
    const segment = question()
    const draft = {
      sourceOptionIds: ['a', 'c'],
      strategy: 'causal' as const,
      instruction: '让审判触发夺名',
    }
    const inputFingerprint = foundationFusionInputFingerprint(segment, draft)
    const withGeneration: AskQuestionSegment = {
      ...segment,
      foundationFusion: {
        draft,
        generation: {
          generation: 1,
          inputFingerprint,
          sourceOptions: [segment.options[0]!, segment.options[2]!],
          strategy: draft.strategy,
          instruction: draft.instruction,
          candidates: [{
            id: 'fusion-1',
            label: '审判夺名',
            description: '公开审判会揭露并夺走神名',
            consequence: '每次胜利都会改写一段公共记忆',
            structureLabel: '因果闭环',
          }, {
            id: 'fusion-2',
            label: '真名判决',
            description: '先建立罪证，再以真名完成判决',
            consequence: '判决同时抹除主角的一段关系',
            structureLabel: '阶段递进',
          }, {
            id: 'fusion-3',
            label: '众证销名',
            description: '让众人作证后共同注销神名',
            consequence: '证人也会失去相关历史',
            structureLabel: '并行分工',
          }],
          stale: false,
        },
      },
    }
    expect(foundationFusionGenerationIsCurrent(withGeneration)).toBe(true)
    expect(foundationFusionGenerationIsCurrent({
      ...withGeneration,
      foundationFusion: {
        ...withGeneration.foundationFusion!,
        draft: { ...draft, sourceOptionIds: ['c', 'a'] },
      },
    })).toBe(false)
    expect(foundationFusionGenerationIsCurrent({
      ...withGeneration,
      options: segment.options.map((option) =>
        option.id === 'a' ? { ...option, description: '重抽后的审判机制' } : option),
    })).toBe(false)
    expect(foundationFusionGenerationIsCurrent({
      ...withGeneration,
      foundationFusion: {
        ...withGeneration.foundationFusion!,
        generation: { ...withGeneration.foundationFusion!.generation!, stale: true },
      },
    })).toBe(false)
  })

  it('records a legal Fusion candidate and copies provenance into the Brief', () => {
    const base = createFoundationInterview({
      messages: messages(),
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const draft = {
      sourceOptionIds: ['a', 'c'],
      strategy: 'causal' as const,
      instruction: '保留调查审判，让夺名成为终局注销机制',
    }
    const segment = question()
    const fusedQuestion: AskQuestionSegment = {
      ...segment,
      foundationFusion: {
        draft,
        generation: {
          generation: 2,
          inputFingerprint: foundationFusionInputFingerprint(segment, draft),
          sourceOptions: [segment.options[0]!, segment.options[2]!],
          strategy: draft.strategy,
          instruction: draft.instruction,
          candidates: [{
            id: 'fusion-a',
            label: '判名注销',
            description: '主角以调查所得的罪证夺走神名',
            consequence: '每次注销都会改写公共历史',
            structureLabel: '因果闭环',
          }, {
            id: 'fusion-b',
            label: '众证夺名',
            description: '众人作证后共同夺走神名',
            consequence: '证人将失去相关记忆',
            structureLabel: '并行分工',
          }, {
            id: 'fusion-c',
            label: '终审真名',
            description: '罪证链最终指向真名终审',
            consequence: '主角也会被写入神籍',
            structureLabel: '阶段递进',
          }],
          stale: false,
        },
      },
    }
    const answered = recordFoundationResponse({
      ...base,
      currentQuestion: { messageId: 'assistant-grill', questionId: 'q-1', revision: 1 },
    }, fusedQuestion, { kind: 'option', optionId: 'fusion-a' })
    expect(answered.anchors.premise_hook).toMatchObject({
      status: 'answered',
      option: { id: 'fusion-a', label: '判名注销' },
      fusion: {
        generation: 2,
        strategy: 'causal',
        instruction: draft.instruction,
        sourceOptions: [
          { id: 'a', label: '注销神籍' },
          { id: 'c', label: '神权审计' },
        ],
      },
    })
    const brief = createFoundationBrief(answered, {
      sourceSummary: '作者要写神权秩序的清算。',
      narrativeSummary: '主角以审判所得罪证夺走神名。',
    })
    expect(brief.anchors[0]?.fusion).toEqual(answered.anchors.premise_hook.fusion)
  })

  it('records a carried pinned Fusion candidate using the Recipe that created it', () => {
    const base = createFoundationInterview({
      messages: messages(),
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const segment = question()
    const currentDraft = {
      sourceOptionIds: ['a', 'b'],
      strategy: 'parallel' as const,
      instruction: '当前正在尝试另一条路',
    }
    const carriedQuestion: AskQuestionSegment = {
      ...segment,
      foundationFusion: {
        draft: currentDraft,
        generation: {
          generation: 2,
          inputFingerprint: foundationFusionInputFingerprint(segment, currentDraft),
          sourceOptions: [segment.options[0]!, segment.options[1]!],
          strategy: currentDraft.strategy,
          instruction: currentDraft.instruction,
          stale: false,
          lockedCandidateIds: ['fusion-old'],
          candidateProvenance: {
            'fusion-old': {
              generation: 1,
              sourceOptions: [segment.options[0]!, segment.options[2]!],
              strategy: 'causal',
              instruction: '让审判触发夺名',
            },
          },
          candidates: [{
            id: 'fusion-old',
            label: '旧卡仍可接管',
            description: '沿用生成时的审判与夺名关系',
            consequence: '当前 draft 不会篡改旧卡来源',
            structureLabel: '因果闭环',
          }, {
            id: 'fusion-old-2',
            label: '旧卡二',
            description: '第二张旧卡',
            consequence: '代价二',
            structureLabel: '阶段递进',
          }, {
            id: 'fusion-old-3',
            label: '旧卡三',
            description: '第三张旧卡',
            consequence: '代价三',
            structureLabel: '并行分工',
          }],
        },
      },
    }

    const answered = recordFoundationResponse({
      ...base,
      currentQuestion: { messageId: 'assistant-grill', questionId: 'q-1', revision: 1 },
    }, carriedQuestion, { kind: 'option', optionId: 'fusion-old' })

    expect(answered.anchors.premise_hook).toMatchObject({
      option: { id: 'fusion-old', label: '旧卡仍可接管' },
      fusion: {
        generation: 1,
        strategy: 'causal',
        instruction: '让审判触发夺名',
        sourceOptions: [segment.options[0], segment.options[2]],
      },
    })
  })

  it('marks only model-reported downstream anchors needs_review', () => {
    const base = createFoundationInterview({
      messages: messages(),
      providerId: 'anthropic',
      modelSlug: 'claude-sonnet',
    })
    const answered = {
      ...base,
      anchors: {
        ...base.anchors,
        protagonist_core: {
          ...base.anchors.protagonist_core,
          status: 'custom' as const,
          customText: '神权档案员',
        },
        conflict_mechanism: {
          ...base.anchors.conflict_mechanism,
          status: 'custom' as const,
          customText: '公开审判',
        },
      },
    }
    const reviewed = applyImpactReview(answered, {
      mode: 'new',
      questionId: 'q-review',
      question: '回改前提',
      anchorKey: 'premise_hook',
      options: question().options,
      impactReview: {
        affected: [{ key: 'conflict_mechanism', reason: '审判对象变化' }],
      },
    })
    expect(reviewed.anchors.conflict_mechanism.status).toBe('needs_review')
    expect(reviewed.anchors.protagonist_core.status).toBe('custom')
  })

  it('aggregates usage without treating absent cache metrics or cost as zero', () => {
    const base = createFoundationInterview({
      messages: messages(),
      providerId: 'anthropic',
      modelSlug: 'claude-sonnet',
    })
    const first: AgentRuntimeResult = {
      content: '',
      sessionId: 's1',
      tokens: { prompt: 100, completion: 20, cacheRead: 80 },
      cost: 0.02,
    }
    const second: AgentRuntimeResult = {
      content: '',
      sessionId: 's2',
      tokens: { prompt: 30, completion: 10 },
    }
    const aggregated = addFoundationUsage(addFoundationUsage(base, first), second)
    expect(aggregated.usage).toMatchObject({
      calls: 2,
      promptTokens: 130,
      completionTokens: 30,
      costUsd: 0.02,
      costReportedCalls: 1,
      cacheReadTokens: 80,
      cacheReadReportedCalls: 1,
      cacheWriteReportedCalls: 0,
    })
    expect(aggregated.usage.cacheWriteTokens).toBeUndefined()
    expect(aggregated.usageLineages[0]?.usage.calls).toBe(2)
  })

  it('builds Brief fields deterministically from the decision ledger', () => {
    const base = createFoundationInterview({
      messages: messages(),
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const answered = recordFoundationResponse(
      {
        ...base,
        currentQuestion: { messageId: 'assistant-grill', questionId: 'q-1', revision: 1 },
      },
      question(),
      { kind: 'option', optionId: 'a', note: '调查必须付出关系代价' },
    )
    const brief = createFoundationBrief(answered, {
      sourceSummary: '作者希望挑战神权秩序。',
      narrativeSummary: '档案员追查神的真名，并在每次推进时失去人际关系。',
    })
    expect(brief.anchors[0]).toMatchObject({
      key: 'premise_hook',
      status: 'answered',
      reason: '调查必须付出关系代价',
    })
    expect(brief.unresolved).toContain('protagonist_core')
  })

  it('does not use model summaries when a comment remains unresolved', () => {
    const rawComment = '第九张里的主教照旧'
    const base = createFoundationInterview({
      messages: messages(),
      providerId: 'provider-1',
      modelSlug: 'gpt',
    })
    const answered = recordFoundationResponse(
      { ...base, currentQuestion: { messageId: 'assistant-grill', questionId: 'q-1', revision: 1 } },
      question(),
      { kind: 'option', optionId: 'a', note: rawComment },
    )
    const brief = createFoundationBriefV2(
      answered,
      {
        sourceSummary: `模型猜测：${rawComment}`,
        narrativeSummary: `模型把${rawComment}写进设定`,
      },
      [{
        commentId: 'anchor:premise_hook',
        commentHash: foundationContentHash(rawComment),
        authorCommentRaw: rawComment,
        status: 'unresolved',
        evidenceRefs: [],
        unresolvedReason: '没有对应证据',
        resolvedAt: '2026-08-02T00:00:00.000Z',
        model: {
          providerId: 'provider-1',
          modelSlug: 'gpt',
          cacheLineageId: answered.cacheLineageId,
        },
      }],
      'c'.repeat(64),
    )
    expect(brief.sourceSummary).not.toContain(rawComment)
    expect(brief.narrativeSummary).not.toContain(rawComment)
    expect(brief.unresolvedCommentIds).toEqual(['anchor:premise_hook'])
  })

  it('marks a V3 Brief as review-only while any anchor remains unresolved', () => {
    const base = createFoundationInterview({
      messages: messages(),
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const interview = {
      ...base,
      anchors: {
        ...base.anchors,
        premise_hook: {
          ...base.anchors.premise_hook,
          status: 'custom' as const,
          customText: '神籍可以被注销。',
        },
      },
    }
    const brief = createFoundationBriefV3(interview, {
      synthesis: {
        projectDefinition: {
          text: '以注销神籍挑战神权秩序。',
          decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
        },
        coherenceClaims: [],
        serializationLogic: {
          repeatableLoop: {
            text: '每次注销都会引发新的反扑。',
            decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
          },
          escalationPath: {
            text: '注销对象逐步升级。',
            decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
          },
        },
        terminalPromise: {
          text: '主角最终决定是否保留神权。',
          decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
        },
        weakLinks: [],
      },
    }, [], 'b'.repeat(64))

    expect(brief.reviewState).toBe('needs_review')
    expect(brief.unresolved).toContain('protagonist_core')
  })

  it('requires each host readiness conflict to be retained in full by a V3 weak link', () => {
    const base = createFoundationInterview({
      messages: messages(),
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const conflict = '宿敌为何愿意承担注销代价尚未闭环'
    const interview = {
      ...base,
      readinessConflicts: [conflict],
      readinessConflictsBasis: 'canonical_ledger' as const,
      anchors: {
        ...base.anchors,
        premise_hook: {
          ...base.anchors.premise_hook,
          status: 'custom' as const,
          customText: '神籍可以被注销。',
        },
      },
    }
    const synthesis = {
      projectDefinition: {
        text: '以注销神籍挑战神权秩序。',
        decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
      },
      coherenceClaims: [],
      serializationLogic: {
        repeatableLoop: {
          text: '每次注销都会引发新的反扑。',
          decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
        },
        escalationPath: {
          text: '注销对象逐步升级。',
          decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
        },
      },
      terminalPromise: {
        text: '主角最终决定是否保留神权。',
        decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
      },
      weakLinks: [{
        id: 'risk-1',
        kind: 'unsupported_bridge' as const,
        statement: '宿敌动机不足。',
        decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
        severity: 'blocking' as const,
      }],
    }

    expect(() => validateFoundationBriefV3Draft({
      interview,
      value: { synthesis, commentResolutions: [] },
    })).toThrow('未保留 host 立项冲突')
    expect(() => validateFoundationBriefV3Draft({
      interview,
      value: {
        synthesis: {
          ...synthesis,
          weakLinks: [{
            ...synthesis.weakLinks[0]!,
            statement: `需补全：${conflict}。`,
          }],
        },
        commentResolutions: [],
      },
    })).not.toThrow()
  })

  it('keeps legacy readiness conflicts out of V3 clean synthesis until they are re-audited', () => {
    const sourceOnlySentinel = 'SOURCE_ONLY_SENTINEL'
    const base = createFoundationInterview({
      messages: messages(),
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const legacy = {
      ...base,
      readinessConflicts: [sourceOnlySentinel],
    }
    const legacyWorkset = buildFoundationBriefV3SynthesisMessages(
      legacy,
      'a'.repeat(64),
      [],
    )
    expect(legacyWorkset.map((message) => message.content).join('\n'))
      .not.toContain(sourceOnlySentinel)

    const canonical = {
      ...legacy,
      readinessConflictsBasis: 'canonical_ledger' as const,
    }
    const canonicalWorkset = buildFoundationBriefV3SynthesisMessages(
      canonical,
      'a'.repeat(64),
      [],
    )
    expect(canonicalWorkset.map((message) => message.content).join('\n'))
      .toContain(sourceOnlySentinel)
  })

  it('omits raw source, model questions, and author comments from a canonical-only readiness assessment', () => {
    const sourceOnlySentinel = 'SOURCE_ONLY_SENTINEL'
    const commentSentinel = 'AUTHOR_COMMENT_SENTINEL'
    const questionSentinel = 'MODEL_QUESTION_SENTINEL'
    const supplementalIdSentinel = 'MODEL_QUESTION_ID_SENTINEL'
    const optionIdSentinel = 'MODEL_OPTION_ID_SENTINEL'
    const slotIdSentinel = 'MODEL_SLOT_ID_SENTINEL'
    const base = createFoundationInterview({
      messages: [{
        id: 'source-only',
        role: 'user',
        content: sourceOnlySentinel,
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
            ...question().options[0]!,
            id: optionIdSentinel,
            slotId: slotIdSentinel,
          },
          reason: commentSentinel,
        },
      },
      supplementalQuestions: [{
        id: supplementalIdSentinel,
        question: questionSentinel,
        status: 'answered' as const,
        option: {
          ...question().options[1]!,
          id: optionIdSentinel,
          slotId: slotIdSentinel,
        },
        createdAt: '2026-08-02T00:00:00.000Z',
        updatedAt: '2026-08-02T00:00:00.000Z',
      }],
    }
    const readinessText = buildFoundationReadinessMessages(interview)
      .map((message) => message.content).join('\n')
    const synthesisText = buildFoundationBriefV3SynthesisMessages(
      interview,
      'a'.repeat(64),
      [],
    ).map((message) => message.content).join('\n')
    for (const text of [readinessText, synthesisText]) {
      expect(text).not.toContain(sourceOnlySentinel)
      expect(text).not.toContain(commentSentinel)
      expect(text).not.toContain(questionSentinel)
      expect(text).not.toContain(supplementalIdSentinel)
      expect(text).not.toContain(optionIdSentinel)
      expect(text).not.toContain(slotIdSentinel)
      expect(text).toContain('supplemental-1')
    }
  })

  it('maps clean V3 supplemental aliases back to the live canonical decision IDs', () => {
    const base = createFoundationInterview({
      messages: messages(),
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const supplementalId = 'model-generated-question-id'
    const interview = {
      ...base,
      supplementalQuestions: [{
        id: supplementalId,
        question: '不会进入 clean synthesis 的模型问题文字',
        status: 'custom' as const,
        customText: '作者确认的补充决定',
        createdAt: '2026-08-02T00:00:00.000Z',
        updatedAt: '2026-08-02T00:00:00.000Z',
      }],
    }
    const synthesis = {
      projectDefinition: {
        text: '项目定义',
        decisionRefs: [{ kind: 'supplemental' as const, id: 'supplemental-1' }],
      },
      coherenceClaims: [],
      serializationLogic: {
        repeatableLoop: {
          text: '循环',
          decisionRefs: [{ kind: 'supplemental' as const, id: 'supplemental-1' }],
        },
        escalationPath: {
          text: '升级',
          decisionRefs: [{ kind: 'supplemental' as const, id: 'supplemental-1' }],
        },
      },
      terminalPromise: {
        text: '终局',
        decisionRefs: [{ kind: 'supplemental' as const, id: 'supplemental-1' }],
      },
      weakLinks: [],
    }
    const normalized = normalizeFoundationBriefV3SynthesisDecisionRefs(interview, synthesis)
    expect(normalized.projectDefinition.decisionRefs).toEqual([
      { kind: 'supplemental', id: supplementalId },
    ])
    expect(() => normalizeFoundationBriefV3SynthesisDecisionRefs(interview, {
      ...synthesis,
      projectDefinition: {
        ...synthesis.projectDefinition,
        decisionRefs: [{ kind: 'supplemental', id: supplementalId }],
      },
    })).toThrow('未知的补充决定别名')
  })
})
