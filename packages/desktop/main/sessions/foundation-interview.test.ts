import { describe, expect, it } from 'vitest'
import type { AgentRuntimeResult } from '@muses/writing-core'
import type { AskQuestionSegment, ChatMessage } from '../../shared/session'
import {
  addFoundationUsage,
  applyImpactReview,
  createFoundationBrief,
  createFoundationInterview,
  recordFoundationResponse,
  snapshotFoundationSource,
} from './foundation-interview'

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
})
