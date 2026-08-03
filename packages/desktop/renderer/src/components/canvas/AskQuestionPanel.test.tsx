// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IpcRequest } from '../../../../shared/ipc-contract'
import type { AskQuestionSegment, FoundationInterviewV1 } from '../../../../shared/session'
import { AskQuestionPanel, FoundationBriefPanel } from './AskQuestionPanel'

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({
    profiles: [{
      id: 'openai',
      label: 'OpenAI',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'env',
      models: [
        { slug: 'gpt-5', name: 'GPT-5', enabled: true, capabilities: ['工具'] },
        { slug: 'gpt-5-mini', name: 'GPT-5 Mini', enabled: true, capabilities: ['工具'] },
      ],
      temperature: 0.7,
      isEnabled: true,
    }],
  }),
}))

function segment(overrides: Partial<AskQuestionSegment> = {}): AskQuestionSegment {
  return {
    kind: 'askQuestion',
    toolCallId: 'tool-1',
    questionId: 'q-1',
    question: '哪种代价最适合长线？',
    options: [
      { id: 'a', slotId: 'slot-1', label: '关系', description: '失去亲密关系', consequence: '越成功越孤独' },
      { id: 'b', slotId: 'slot-2', label: '身份', description: '失去社会身份', consequence: '无法回归日常' },
      { id: 'c', slotId: 'slot-3', label: '欲望', description: '失去一种人类欲望', consequence: '逐渐无法理解守护对象' },
    ],
    allowFreeform: true,
    allowSkip: true,
    allowCancel: true,
    revision: 1,
    state: 'waiting',
    lockedOptionIds: [],
    rerollCount: 0,
    ...overrides,
  }
}

function interview(): FoundationInterviewV1 {
  const usage = {
    calls: 3,
    promptTokens: 320,
    completionTokens: 70,
    costReportedCalls: 1,
    cacheReadReportedCalls: 1,
    cacheWriteReportedCalls: 0,
    cacheReadTokens: 180,
    costUsd: 0.03,
  }
  return {
    version: 1,
    id: 'foundation-1',
    status: 'active',
    sourceSnapshot: 'source',
    sourceHash: 'hash',
    sourceMessageIds: [],
    model: { providerId: 'openai', modelSlug: 'gpt-5' },
    cacheLineageId: 'cache-1',
    anchors: {
      premise_hook: { key: 'premise_hook', label: '前提钩子', status: 'unanswered' },
      protagonist_core: { key: 'protagonist_core', label: '主角身份与欲望', status: 'unanswered' },
      conflict_mechanism: { key: 'conflict_mechanism', label: '冲突机制', status: 'unanswered' },
      win_loss_conditions: { key: 'win_loss_conditions', label: '胜负条件', status: 'unanswered' },
      irreversible_cost: { key: 'irreversible_cost', label: '不可逆代价', status: 'unanswered' },
      long_term_opponent: { key: 'long_term_opponent', label: '长期对手', status: 'unanswered' },
      escalation_engine: { key: 'escalation_engine', label: '连载升级引擎', status: 'unanswered' },
      emotional_promise: { key: 'emotional_promise', label: '情绪承诺与最终去向', status: 'unanswered' },
    },
    negativePreferences: [],
    usage,
    usageLineages: [{
      id: 'cache-1',
      providerId: 'openai',
      modelSlug: 'gpt-5',
      usage,
      createdAt: '2026-07-30T00:00:00.000Z',
    }],
    currentQuestion: { messageId: 'message-1', questionId: 'q-1', revision: 1 },
    createdAt: '2026-07-30T00:00:00.000Z',
    updatedAt: '2026-07-30T00:00:00.000Z',
  }
}

function fusionSegment(
  generation: number,
  lockedCandidateIds: string[] = [],
): AskQuestionSegment {
  const base = segment()
  return segment({
    interviewId: 'foundation-1',
    anchorKey: 'irreversible_cost',
    revision: generation + 1,
    foundationFusion: {
      draft: { sourceOptionIds: ['a', 'c'], strategy: 'causal' },
      generation: {
        generation,
        inputFingerprint: `fingerprint-${generation}`,
        sourceOptions: [base.options[0]!, base.options[2]!],
        strategy: 'causal',
        stale: false,
        lockedCandidateIds,
        candidates: [1, 2, 3].map((index) => ({
          id: `fusion-${generation}-${index}`,
          structureLabel: index === 1 ? '因果闭环' : index === 2 ? '阶段递进' : '并行分工',
          label: `第 ${generation} 轮融合卡 ${index}`,
          description: `第 ${generation} 轮融合机制 ${index}`,
          consequence: `第 ${generation} 轮长期代价 ${index}`,
        })),
      },
    },
  })
}

function v3BriefLifecycleState(options: {
  weakLinkGate?: 'clear' | 'needs_disposition'
  weakLinkCount?: 1 | 2
  dispositions?: ReadonlyArray<{
    weakLinkId: string
    disposition: 'revise' | 'accept_risk' | 'mark_non_blocking'
    note?: string
  }>
} = {}): {
  state: FoundationInterviewV1
  candidateRef: { briefId: string; revision: number; contentHash: string }
} {
  const base = interview()
  const candidateRef = {
    briefId: 'brief-candidate',
    revision: 2,
    contentHash: 'c'.repeat(64),
  }
  const confirmedRef = {
    briefId: 'brief-confirmed',
    revision: 1,
    contentHash: 'd'.repeat(64),
  }
  const evidenceContent = JSON.stringify({
    label: '档案方案卡',
    description: '精确摘录中的方案正文。',
    consequence: '每次裁决都会暴露新的制度债。',
    comment: '先让制度受益，再让它反噬主角。',
    internal: 'not-for-raw-render',
  })
  const evidenceArtifact = {
    artifactId: 'artifact-card',
    sequence: 1,
    kind: 'card' as const,
    revision: 1,
    contentHash: 'e'.repeat(64),
    capturedAt: '2026-08-02T00:00:00.000Z',
    parentRefs: [],
    authority: 'model_proposal' as const,
    title: '01号 · 档案方案卡',
    content: evidenceContent,
  }
  const commentResolution = {
    commentId: 'supplemental:supplemental-v3',
    commentHash: 'f'.repeat(64),
    authorCommentRaw: '让公议庭先解决一案，再暴露制度债。',
    status: 'grounded' as const,
    canonicalSupplement: '公议庭的公开裁决会把地方利益带入长期制度冲突。',
    evidenceRefs: [{
      artifactId: evidenceArtifact.artifactId,
      revision: evidenceArtifact.revision,
      contentHash: evidenceArtifact.contentHash,
      excerptHash: 'a'.repeat(64),
      excerptSnapshot: evidenceContent,
    }],
    resolvedAt: '2026-08-02T00:00:00.000Z',
    model: { providerId: 'openai', modelSlug: 'gpt-5', cacheLineageId: 'cache-1' },
  }
  const bridgeWeakLink = {
    id: 'weak-v3-bridge',
    kind: 'unsupported_bridge' as const,
    statement: '地方利益为何愿意服从首轮公议庭尚未被证明。',
    decisionRefs: [{ kind: 'supplemental' as const, id: 'supplemental-v3' }],
    severity: 'blocking' as const,
    missingInformation: '第一座城市接受公开裁决的直接交换条件。',
  }
  const paceWeakLink = {
    id: 'weak-v3-pace',
    kind: 'serialization_gap' as const,
    statement: '连载升级引擎只闭合了首卷循环，后续卷次的压力来源尚未落实。',
    decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
    severity: 'watch' as const,
  }
  const weakLinks = options.weakLinkCount === 2 ? [bridgeWeakLink, paceWeakLink] : [bridgeWeakLink]
  const candidateBrief = {
    version: 3 as const,
    briefId: candidateRef.briefId,
    revision: candidateRef.revision,
    basisFingerprint: 'basis-candidate',
    reviewState: 'ready' as const,
    unresolvedCommentIds: [],
    createdAt: '2026-08-02T00:00:00.000Z',
    anchors: [{
      key: 'premise_hook' as const,
      label: '前提钩子',
      status: 'answered' as const,
      option: {
        id: 'candidate-premise',
        label: '注销令公议庭',
        description: '公开裁决罪神，并让地方共同承担后果。',
        consequence: '每次胜利都会累积制度债。',
      },
    }],
    supplementalQuestions: [{
      id: 'supplemental-v3',
      question: '公议庭如何把一案扩展成长期制度冲突？',
      status: 'answered' as const,
      option: {
        id: 'candidate-supplemental',
        label: '巡回公议庭',
        description: '各地代表轮值审理神权遗案。',
        consequence: '公开裁决会持续侵蚀地方既得利益。',
      },
      commentResolution,
    }],
    negativePreferences: [],
    unresolved: [],
    synthesis: {
      projectDefinition: {
        text: '主角以公开注销令逼迫旧神权交出裁决权。',
        decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
      },
      coherenceClaims: [{
        text: '公议庭把个案胜利变成持续的制度债。',
        decisionRefs: [{ kind: 'supplemental' as const, id: 'supplemental-v3' }],
      }],
      serializationLogic: {
        repeatableLoop: {
          text: '每卷以一桩神权遗案开局，再让裁决反噬主角。',
          decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
        },
        escalationPath: {
          text: '从一地公议庭升级到全国裁决秩序。',
          decisionRefs: [{ kind: 'supplemental' as const, id: 'supplemental-v3' }],
        },
      },
      terminalPromise: {
        text: '主角必须决定是否用新的制度复制旧神权。',
        decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
      },
      weakLinks,
    },
  }
  const confirmedBrief = {
    ...candidateBrief,
    briefId: confirmedRef.briefId,
    revision: confirmedRef.revision,
    basisFingerprint: 'basis-confirmed',
    synthesis: {
      ...candidateBrief.synthesis,
      projectDefinition: {
        ...candidateBrief.synthesis.projectDefinition,
        text: '主角秘密注销罪神，避免地方公开参与裁决。',
      },
    },
  }
  const liveBasis = {
    version: 1 as const,
    revision: 8,
    fingerprint: 'basis-live',
    capturedAt: '2026-08-02T00:00:00.000Z',
    components: {
      messages: 'messages',
      activeVersions: 'versions',
      anchors: 'anchors',
      supplemental: 'supplemental',
      comments: 'comments',
      fusion: 'fusion',
      negativePreferences: 'negative',
      model: 'model',
    },
  }
  const confirmation = {
    version: 1 as const,
    confirmationId: 'confirmation-confirmed',
    briefRef: confirmedRef,
    confirmedAgainst: { ...liveBasis, revision: 7, fingerprint: 'basis-confirmed' },
    confirmedAt: '2026-08-01T00:00:00.000Z',
    mode: 'confirm_generated' as const,
    acknowledgedChangeIds: [],
  }
  const needsDisposition = options.weakLinkGate === 'needs_disposition'
  const disposedWeakLinkIds = new Set((options.dispositions ?? []).map((entry) => entry.weakLinkId))
  const pendingWeakLinkIds = weakLinks
    .map((weakLink) => weakLink.id)
    .filter((id) => !disposedWeakLinkIds.has(id))
  const weakLinkDispositions = (options.dispositions ?? []).map((entry, index) => ({
    version: 1 as const,
    briefRef: candidateRef,
    weakLinkId: entry.weakLinkId,
    disposition: entry.disposition,
    ...(entry.note ? { note: entry.note } : {}),
    disposedAt: `2026-08-02T00:10:0${index}.000Z`,
  }))
  return {
    candidateRef,
    state: {
      ...base,
      version: 3,
      status: 'ready',
      anchors: {
        ...base.anchors,
        premise_hook: {
          key: 'premise_hook',
          label: '前提钩子',
          status: 'answered',
          option: candidateBrief.anchors[0]!.option,
        },
      },
      supplementalQuestions: [{
        id: 'supplemental-v3',
        question: '公议庭如何把一案扩展成长期制度冲突？',
        status: 'answered',
        option: candidateBrief.supplementalQuestions[0]!.option,
        createdAt: '2026-08-02T00:00:00.000Z',
        updatedAt: '2026-08-02T00:00:00.000Z',
      }],
      briefDraft: candidateBrief,
      confirmedBrief,
      evidenceArchive: {
        version: 1,
        completeness: 'complete',
        artifacts: [evidenceArtifact],
        nextSequence: 2,
      },
      briefHistory: [confirmedBrief],
      briefLifecycle: {
        version: 1,
        liveBasis,
        artifacts: [{
          version: 1,
          ref: candidateRef,
          createdAt: candidateBrief.createdAt,
          generatedAgainstFingerprint: candidateBrief.basisFingerprint,
          brief: candidateBrief,
        }, {
          version: 1,
          ref: confirmedRef,
          createdAt: confirmedBrief.createdAt,
          generatedAgainstFingerprint: confirmedBrief.basisFingerprint,
          brief: confirmedBrief,
        }],
        candidateRef,
        confirmations: [confirmation],
        weakLinkDispositions,
        activeConfirmationId: confirmation.confirmationId,
        operation: { kind: 'idle' },
        view: {
          phase: 'candidate',
          freshness: 'unconfirmed',
          candidateState: 'ready',
          adoptable: false,
          commentGate: { kind: 'clear', commentIds: [] },
          weakLinkGate: needsDisposition
            ? { kind: 'needs_disposition', weakLinkIds: pendingWeakLinkIds }
            : { kind: 'clear', weakLinkIds: [] },
          staleChanges: [],
          confirmedBriefRef: confirmedRef,
          candidateBriefRef: candidateRef,
          displayBriefRef: candidateRef,
          activeConfirmation: confirmation,
        },
      },
    } as FoundationInterviewV1,
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('AskQuestionPanel', () => {
  it('highlights a card without answering until confirm, then sends the optional reason', async () => {
    const onAnswer = vi.fn(async () => {})
    render(
      <AskQuestionPanel
        messageId="message-1"
        segment={segment()}
        sending={false}
        error={null}
        onAnswer={onAnswer}
        onCommand={vi.fn(async () => {})}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /关系失去亲密关系/ }))
    expect(onAnswer).not.toHaveBeenCalled()
    fireEvent.change(screen.getByPlaceholderText(/补充选择理由/), {
      target: { value: '它会持续污染主角的每次胜利' },
    })
    fireEvent.click(screen.getByRole('button', { name: /确认并继续/ }))
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith({
      kind: 'option',
      optionId: 'a',
      note: '它会持续污染主角的每次胜利',
    }))
  })

  it('preserves custom freeform verbatim and keeps skip as a distinct response', async () => {
    const onAnswer = vi.fn(async () => {})
    const view = render(
      <AskQuestionPanel
        messageId="message-1"
        segment={segment()}
        sending={false}
        error={null}
        onAnswer={onAnswer}
        onCommand={vi.fn(async () => {})}
      />,
    )
    fireEvent.change(screen.getByPlaceholderText(/直接写你的答案/), {
      target: { value: '胜利会把代价转嫁给主角最信任的人' },
    })
    fireEvent.click(screen.getByRole('button', { name: /确认并继续/ }))
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith({
      kind: 'freeform',
      text: '胜利会把代价转嫁给主角最信任的人',
    }))

    view.rerender(
      <AskQuestionPanel
        messageId="message-1"
        segment={segment({ questionId: 'q-2' })}
        sending={false}
        error={null}
        onAnswer={onAnswer}
        onCommand={vi.fn(async () => {})}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '暂时跳过' }))
    await waitFor(() => expect(onAnswer).toHaveBeenLastCalledWith({ kind: 'skipped' }))
  })

  it('offers a zero-call return to the saved Brief only while revising an anchor', async () => {
    const onCommand = vi.fn(async () => {})
    const state = interview()
    const revising: FoundationInterviewV1 = {
      ...state,
      anchors: {
        ...state.anchors,
        irreversible_cost: {
          key: 'irreversible_cost',
          label: '不可逆代价',
          status: 'needs_review',
          customText: '关系、身份与欲望三者叠加',
          reviewReason: '作者主动要求回改此锚点',
        },
      },
      briefDraft: {
        version: 1,
        createdAt: '2026-07-30T00:00:00.000Z',
        sourceSummary: '来源摘要',
        narrativeSummary: '连贯摘要',
        anchors: [{
          key: 'irreversible_cost',
          label: '不可逆代价',
          status: 'custom',
          value: '关系、身份与欲望三者叠加',
        }],
        negativePreferences: [],
        unresolved: [],
      },
      interactionMode: {
        kind: 'brief_revision',
        anchorKey: 'irreversible_cost',
        briefCreatedAt: '2026-07-30T00:00:00.000Z',
      },
    }
    const view = render(
      <AskQuestionPanel
        messageId="message-1"
        segment={segment({
          interviewId: 'foundation-1',
          anchorKey: 'irreversible_cost',
          response: { kind: 'freeform', text: '关系、身份与欲望三者叠加' },
        })}
        interview={revising}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={onCommand}
      />,
    )

    expect(screen.getByText('Foundation Revision')).toBeInTheDocument()
    expect(screen.getByLabelText('正在回改第 5 个锚点')).toHaveTextContent('R-05')
    expect(screen.queryByLabelText(/问题进度/)).not.toBeInTheDocument()
    expect(screen.getByText(/原决定与后续锚点仍保留/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '回到 Foundation Brief' }))
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith({
      kind: 'return-to-brief',
      messageId: 'message-1',
      questionId: 'q-1',
      revision: 1,
    }))

    view.rerender(
      <AskQuestionPanel
        messageId="message-1"
        segment={segment({ interviewId: 'foundation-1', anchorKey: 'irreversible_cost' })}
        interview={state}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={onCommand}
      />,
    )
    expect(screen.queryByRole('button', { name: '回到 Foundation Brief' })).not.toBeInTheDocument()
    expect(screen.getByText('Foundation Interview')).toBeInTheDocument()
    expect(screen.getByLabelText(/问题进度/)).toBeInTheDocument()
  })

  it('keeps Foundation Revision author inputs editable while an unrelated command is pending', () => {
    const state = interview()
    const revising: FoundationInterviewV1 = {
      ...state,
      interactionMode: {
        kind: 'brief_revision',
        anchorKey: 'irreversible_cost',
        briefCreatedAt: '2026-07-30T00:00:00.000Z',
      },
    }
    const view = render(
      <AskQuestionPanel
        messageId="message-1"
        segment={segment({ interviewId: 'foundation-1', anchorKey: 'irreversible_cost' })}
        interview={revising}
        sending
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={vi.fn(async () => {})}
      />,
    )

    const answer = screen.getByRole('textbox', { name: '自定义答案' })
    expect(answer).not.toBeDisabled()
    fireEvent.change(answer, { target: { value: '先写下新的终局判定' } })
    expect(answer).toHaveValue('先写下新的终局判定')

    view.unmount()
    render(
      <AskQuestionPanel
        messageId="message-1"
        segment={segment({
          interviewId: 'foundation-1',
          anchorKey: 'irreversible_cost',
          foundationFusion: {
            draft: { sourceOptionIds: [], strategy: 'free' },
          },
        })}
        interview={revising}
        sending
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={vi.fn(async () => {})}
      />,
    )
    const fusionInstruction = screen.getByLabelText(/融合说明/)
    expect(fusionInstruction).not.toBeDisabled()
    fireEvent.change(fusionInstruction, { target: { value: '先保留旧卡，再调整 Recipe' } })
    expect(fusionInstruction).toHaveValue('先保留旧卡，再调整 Recipe')
  })

  it('reuses the Composer model chip and shared searchable menu', async () => {
    const onCommand = vi.fn(async () => {})
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(
      <AskQuestionPanel
        messageId="message-1"
        segment={segment({
          interviewId: 'foundation-1',
          anchorKey: 'irreversible_cost',
        })}
        interview={interview()}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={onCommand}
      />,
    )

    const modelTrigger = screen.getByRole('button', { name: '访谈模型' })
    expect(modelTrigger).toHaveClass('composer-chip')
    fireEvent.click(modelTrigger)
    expect(screen.getByLabelText('搜索模型')).toHaveFocus()
    const defaultOption = screen.getAllByRole('option').find(
      (option) => option.querySelector('.model-picker-item-label')?.textContent === 'GPT-5',
    )
    expect(defaultOption).toHaveTextContent('当前默认')
    fireEvent.click(screen.getByRole('option', { name: /GPT-5 Mini/ }))

    await waitFor(() => expect(onCommand).toHaveBeenCalledWith({
      kind: 'switch-model',
      modelOverride: 'openai::gpt-5-mini',
      confirmed: true,
    }))
    expect(screen.queryByLabelText('搜索模型')).not.toBeInTheDocument()
  })

  it('shows real usage semantics before the third reroll and sends fixed feedback tags', async () => {
    const onCommand = vi.fn(async () => {})
    render(
      <AskQuestionPanel
        messageId="message-1"
        segment={segment({
          interviewId: 'foundation-1',
          anchorKey: 'irreversible_cost',
          rerollCount: 2,
        })}
        interview={interview()}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={onCommand}
      />,
    )
    fireEvent.click(screen.getByRole('tab', { name: /反馈重抽/ }))
    expect(screen.getByText('这是本轴第三次重抽前提示')).toBeInTheDocument()
    expect(screen.getByText(/缓存写入 未报告/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '代价不足' }))
    fireEvent.click(screen.getByRole('button', { name: /确认重抽/ }))
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith({
      kind: 'reroll',
      messageId: 'message-1',
      questionId: 'q-1',
      revision: 1,
      tags: ['代价不足'],
    }))
  })

  it('exposes equal alternative paths as keyboard-switchable tabs', () => {
    render(
      <AskQuestionPanel
        messageId="message-1"
        segment={segment({
          interviewId: 'foundation-1',
          anchorKey: 'irreversible_cost',
        })}
        interview={interview()}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={vi.fn(async () => {})}
      />,
    )

    const writeTab = screen.getByRole('tab', { name: /补充 \/ 自定义/ })
    const fusionTab = screen.getByRole('tab', { name: /融合方案/ })
    const rerollTab = screen.getByRole('tab', { name: /反馈重抽/ })
    expect(writeTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel', { name: /补充 \/ 自定义/ })).toBeInTheDocument()

    writeTab.focus()
    fireEvent.keyDown(writeTab, { key: 'ArrowRight' })

    expect(fusionTab).toHaveFocus()
    expect(fusionTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel', { name: /融合方案/ })).toBeInTheDocument()

    fireEvent.keyDown(fusionTab, { key: 'ArrowRight' })
    expect(rerollTab).toHaveFocus()
    expect(rerollTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel', { name: /反馈重抽/ })).toBeInTheDocument()
  })

  it('uses whole cards for ordered two-card and three-card Fusion pickup', async () => {
    const onCommand = vi.fn(async () => {})
    render(
      <AskQuestionPanel
        messageId="message-1"
        segment={segment({
          interviewId: 'foundation-1',
          anchorKey: 'irreversible_cost',
        })}
        interview={interview()}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={onCommand}
      />,
    )

    fireEvent.click(screen.getByRole('tab', { name: /融合方案/ }))
    fireEvent.click(screen.getByRole('button', { name: /关系，点击加入融合路径/ }))
    fireEvent.click(screen.getByRole('button', { name: /欲望，点击加入融合路径/ }))
    expect(screen.getByRole('button', { name: /关系，融合顺序 A/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /欲望，融合顺序 B/ })).toHaveAttribute('aria-pressed', 'true')
    const fusionAction = screen.getByRole('button', { name: /抽取 3 个双案融合方案/ })
    expect(fusionAction).toBeEnabled()
    expect(fusionAction).toHaveClass('ask-brief-action')

    fireEvent.click(screen.getByRole('button', { name: /身份，点击加入融合路径/ }))
    expect(screen.getByRole('button', { name: /身份，融合顺序 C/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /抽取 3 个三案融合方案/ })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: /欲望，融合顺序 B/ }))
    expect(screen.getByRole('button', { name: /身份，融合顺序 B/ })).toHaveAttribute('aria-pressed', 'true')
    expect(onCommand).toHaveBeenLastCalledWith({
      kind: 'update-fusion-draft',
      messageId: 'message-1',
      questionId: 'q-1',
      revision: 1,
      draft: {
        sourceOptionIds: ['a', 'b'],
        strategy: 'free',
      },
    })
  })

  it('renders the approved two-card and three-card recipe diagrams without a context strip', () => {
    render(
      <AskQuestionPanel
        messageId="message-1"
        segment={segment({
          interviewId: 'foundation-1',
          anchorKey: 'irreversible_cost',
        })}
        interview={interview()}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={vi.fn(async () => {})}
      />,
    )

    expect(screen.queryByText('当前路径')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /融合方案/ }))
    fireEvent.click(screen.getByRole('button', { name: /关系，点击加入融合路径/ }))
    fireEvent.click(screen.getByRole('button', { name: /欲望，点击加入融合路径/ }))
    expect(screen.getByLabelText('双案自由融合')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /主从嫁接/ }))
    expect(screen.getByLabelText('双案主从嫁接')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /阶段递进/ }))
    expect(screen.getByLabelText('双案阶段递进')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /并行分工/ }))
    expect(screen.getByLabelText('双案并行分工')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /因果闭环/ }))
    expect(screen.getByLabelText('双案因果闭环')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /身份，点击加入融合路径/ }))
    expect(screen.getByLabelText('三案因果闭环')).toBeInTheDocument()
    expect(screen.getByText('C 的代价回灌 A')).toBeInTheDocument()
  })

  it('renders recipe-specific edge graphs with workshop shimmer rails and restrained single hubs', async () => {
    const rect = (x: number, y: number, width: number, height: number) => ({
      x,
      y,
      width,
      height,
      top: y,
      right: x + width,
      bottom: y + height,
      left: x,
      toJSON: () => ({}),
    }) as DOMRect
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function mockDiagramRect(this: Element) {
        const element = this as HTMLElement
        if (element.classList.contains('ask-fusion-diagram')) return rect(0, 0, 620, 180)
        const sourceCount = element.closest('.ask-fusion-diagram')
          ?.querySelectorAll('.ask-fusion-node-anchor').length ?? 2
        const sourceCenterY = sourceCount === 3 ? 131 : 96
        if (element.classList.contains('ask-fusion-parallel-merge')) return rect(500, sourceCenterY - 21, 42, 42)
        if (element.classList.contains('ask-fusion-general-merge')) return rect(500, sourceCenterY - 29, 58, 58)
        if (element.classList.contains('ask-fusion-ghost')) return rect(360, 69, 118, 42)
        if (element.classList.contains('ask-fusion-node-anchor')) {
          const text = element.textContent ?? ''
          const index = text.includes('欲望') ? 1 : text.includes('身份') ? 2 : 0
          return rect(120, 35 + index * 70, 150, 52)
        }
        return rect(0, 0, 0, 0)
      })

    try {
      const view = render(
        <AskQuestionPanel
          messageId="message-1"
          segment={segment({
            interviewId: 'foundation-1',
            anchorKey: 'irreversible_cost',
          })}
          interview={interview()}
          sending={false}
          error={null}
          onAnswer={vi.fn(async () => {})}
          onCommand={vi.fn(async () => {})}
        />,
      )

      fireEvent.click(screen.getByRole('tab', { name: /融合方案/ }))
      fireEvent.click(screen.getByRole('button', { name: /关系，点击加入融合路径/ }))
      fireEvent.click(screen.getByRole('button', { name: /欲望，点击加入融合路径/ }))

      await waitFor(() => {
        expect(view.container.querySelectorAll('.ask-fusion-link')).toHaveLength(3)
      })
      expect(view.container.querySelectorAll('.ask-fusion-arrow')).toHaveLength(0)
      expect(view.container.querySelectorAll('.ask-fusion-link-sweep')).toHaveLength(0)
      expect(view.container.querySelectorAll('.ask-fusion-workshop-shimmer')).toHaveLength(3)
      expect(view.container.querySelectorAll('linearGradient')).toHaveLength(0)
      expect(view.container.querySelectorAll('animateTransform')).toHaveLength(0)
      expect(view.container.querySelectorAll('animate[data-flow-motion="true"]')).toHaveLength(0)
      expect(view.container.querySelectorAll('animate[data-flow-opacity="true"]')).toHaveLength(0)
      expect(view.container.querySelectorAll('[data-marker-id="free-junction"]')).toHaveLength(1)
      expect(view.container.querySelectorAll('.ask-fusion-marker-pulse')).toHaveLength(0)
      expect(view.container.querySelectorAll('[data-marker-id="free-junction"] circle')).toHaveLength(1)
      expect(view.container.querySelector('[data-marker-id="free-junction"] .ask-fusion-marker-dot')).toHaveAttribute('r', '4')
      Array.from(view.container.querySelectorAll('.ask-fusion-workshop-shimmer')).forEach((rail) => {
        expect(Number(rail.getAttribute('width'))).toBeGreaterThan(15)
        expect(rail.querySelector('.ask-fusion-workshop-shimmer-track > i')).not.toBeNull()
      })
      expect(new Set(Array.from(view.container.querySelectorAll('.ask-fusion-link')).map((path) => path.getAttribute('d'))).size).toBe(3)

      fireEvent.click(screen.getByRole('button', { name: /并行分工/ }))

      await waitFor(() => {
        expect(view.container.querySelectorAll('.ask-fusion-link')).toHaveLength(4)
      })
      expect(view.container.querySelectorAll('.ask-fusion-arrow')).toHaveLength(0)
      expect(view.container.querySelectorAll('.ask-fusion-link-sweep')).toHaveLength(0)
      expect(view.container.querySelectorAll('.ask-fusion-workshop-shimmer')).toHaveLength(3)
      expect(view.container.querySelector('[data-edge-id="parallel-bus"].ask-fusion-link-sweep')).not.toBeInTheDocument()
      expect(view.container.querySelector('[data-edge-id="parallel-bus"].ask-fusion-link.is-static-dash')).toBeInTheDocument()
      expect(view.container.querySelectorAll('[data-marker-id^="parallel-sync-"]')).toHaveLength(1)
      expect(view.container.querySelector('[data-marker-id="parallel-sync-center"]')).toBeInTheDocument()
      expect(view.container.querySelector('[data-marker-id="parallel-sync-center"] circle')).not.toBeInTheDocument()
      expect(view.container.querySelector('[data-marker-id="parallel-sync-center"] .ask-fusion-marker-shell')).toHaveAttribute('width', '14')
      expect(view.container.querySelector('[data-marker-id="parallel-sync-center"] .ask-fusion-marker-shell')).toHaveAttribute('height', '7')
      expect(view.container.querySelectorAll('.ask-fusion-marker.is-sync-active')).toHaveLength(1)

      fireEvent.click(screen.getByRole('button', { name: /阶段递进/ }))
      await waitFor(() => {
        expect(view.container.querySelectorAll('.ask-fusion-link')).toHaveLength(3)
      })
      expect(view.container.querySelectorAll('.ask-fusion-link[data-edge-id^="stage-stem-"]')).toHaveLength(2)
      expect(view.container.querySelector('[data-edge-id="stage-rail"].ask-fusion-link')).toBeInTheDocument()
      expect(view.container.querySelectorAll('.ask-fusion-arrow')).toHaveLength(1)
      expect(view.container.querySelectorAll('.ask-fusion-link-sweep')).toHaveLength(1)

      fireEvent.click(screen.getByRole('button', { name: /因果闭环/ }))
      await waitFor(() => {
        expect(view.container.querySelectorAll('.ask-fusion-link')).toHaveLength(2)
      })
      expect(view.container.querySelectorAll('.ask-fusion-arrow')).toHaveLength(2)
      expect(view.container.querySelectorAll('.ask-fusion-link-sweep')).toHaveLength(2)
      expect(view.container.querySelector('[data-edge-id="causal-return"].ask-fusion-arrow')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: /主从嫁接/ }))
      await waitFor(() => {
        expect(view.container.querySelectorAll('.ask-fusion-link')).toHaveLength(1)
      })
      expect(view.container.querySelectorAll('.ask-fusion-arrow')).toHaveLength(1)
      expect(view.container.querySelectorAll('.ask-fusion-link-sweep')).toHaveLength(1)

      fireEvent.click(screen.getByRole('button', { name: /身份，点击加入融合路径/ }))
      await waitFor(() => {
        expect(view.container.querySelectorAll('.ask-fusion-link')).toHaveLength(2)
      })
      expect(view.container.querySelectorAll('.ask-fusion-arrow')).toHaveLength(2)
      expect(view.container.querySelectorAll('.ask-fusion-link-sweep')).toHaveLength(2)

      fireEvent.click(screen.getByRole('button', { name: /阶段递进/ }))
      await waitFor(() => {
        expect(view.container.querySelectorAll('.ask-fusion-link')).toHaveLength(4)
      })
      expect(view.container.querySelectorAll('.ask-fusion-link[data-edge-id^="stage-stem-"]')).toHaveLength(3)
      expect(view.container.querySelectorAll('.ask-fusion-arrow')).toHaveLength(1)
      expect(view.container.querySelectorAll('.ask-fusion-link-sweep')).toHaveLength(1)

      fireEvent.click(screen.getByRole('button', { name: /并行分工/ }))
      await waitFor(() => {
        expect(view.container.querySelectorAll('.ask-fusion-link')).toHaveLength(5)
      })
      expect(view.container.querySelectorAll('.ask-fusion-arrow')).toHaveLength(0)
      expect(view.container.querySelectorAll('.ask-fusion-link-sweep')).toHaveLength(0)
      expect(view.container.querySelectorAll('.ask-fusion-workshop-shimmer')).toHaveLength(4)
      expect(view.container.querySelectorAll('[data-marker-id^="parallel-sync-"]')).toHaveLength(1)
      expect(view.container.querySelector('[data-marker-id="parallel-sync-center"]')).toBeInTheDocument()
      expect(view.container.querySelectorAll('.ask-fusion-marker.is-sync-active')).toHaveLength(1)

      fireEvent.click(screen.getByRole('button', { name: /因果闭环/ }))
      await waitFor(() => {
        expect(view.container.querySelectorAll('.ask-fusion-link')).toHaveLength(3)
      })
      expect(view.container.querySelectorAll('.ask-fusion-arrow')).toHaveLength(3)
      expect(view.container.querySelectorAll('.ask-fusion-link-sweep')).toHaveLength(3)

      fireEvent.click(screen.getByRole('button', { name: /自由融合/ }))
      await waitFor(() => {
        expect(view.container.querySelectorAll('.ask-fusion-link')).toHaveLength(4)
      })
      expect(view.container.querySelectorAll('.ask-fusion-arrow')).toHaveLength(0)
      expect(view.container.querySelectorAll('.ask-fusion-link-sweep')).toHaveLength(0)
      expect(view.container.querySelectorAll('.ask-fusion-workshop-shimmer')).toHaveLength(4)
      expect(view.container.querySelectorAll('[data-marker-id="free-junction"]')).toHaveLength(1)
      const freeSourcePaths = Array.from(
        view.container.querySelectorAll('.ask-fusion-link[data-edge-id^="free-source-"]'),
      )
      expect(freeSourcePaths.filter((path) => path.getAttribute('d')?.includes(' C '))).toHaveLength(2)
      expect(freeSourcePaths.filter((path) => !path.getAttribute('d')?.includes(' C '))).toHaveLength(1)
      const directPath = freeSourcePaths.find((path) => !path.getAttribute('d')?.includes(' C '))
      const trunkPath = view.container.querySelector('.ask-fusion-link[data-edge-id="free-trunk"]')
      const junction = view.container.querySelector('[data-marker-id="free-junction"]')
      const junctionY = Number(junction?.getAttribute('transform')?.match(/translate\([^ ]+ ([^)]+)\)/)?.[1])
      const junctionX = Number(junction?.getAttribute('transform')?.match(/translate\(([^ ]+) /)?.[1])
      const directY = Number(directPath?.getAttribute('d')?.match(/^M [^ ]+ ([^ ]+) H/)?.[1])
      const directTerminalX = Number(directPath?.getAttribute('d')?.match(/ H ([^ ]+)$/)?.[1])
      const trunkY = Number(trunkPath?.getAttribute('d')?.match(/^M [^ ]+ ([^ ]+) H/)?.[1])
      const trunkStartX = Number(trunkPath?.getAttribute('d')?.match(/^M ([^ ]+) /)?.[1])
      const curvedTerminalYs = freeSourcePaths
        .filter((path) => path.getAttribute('d')?.includes(' C '))
        .map((path) => Number(path.getAttribute('d')?.trim().match(/ ([^ ]+)$/)?.[1]))
      const curvedTerminalXs = freeSourcePaths
        .filter((path) => path.getAttribute('d')?.includes(' C '))
        .map((path) => Number(path.getAttribute('d')?.trim().match(/, ([^ ]+) [^ ]+$/)?.[1]))
      expect(directY).toBe(junctionY)
      expect(trunkY).toBe(junctionY)
      expect(curvedTerminalYs).toEqual([junctionY, junctionY])
      expect(directTerminalX).toBe(junctionX)
      expect(trunkStartX).toBe(junctionX)
      expect(curvedTerminalXs).toEqual([junctionX, junctionX])
    } finally {
      rectSpy.mockRestore()
    }
  })

  it('keeps the diagram meaningful without workshop shimmer when reduced motion is requested', async () => {
    const originalMatchMedia = window.matchMedia
    const rect = (x: number, y: number, width: number, height: number) => ({
      x,
      y,
      width,
      height,
      top: y,
      right: x + width,
      bottom: y + height,
      left: x,
      toJSON: () => ({}),
    }) as DOMRect
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function mockDiagramRect(this: Element) {
        const element = this as HTMLElement
        if (element.classList.contains('ask-fusion-diagram')) return rect(0, 0, 620, 180)
        if (element.classList.contains('ask-fusion-general-merge')) return rect(500, 67, 58, 58)
        if (element.classList.contains('ask-fusion-node-anchor')) {
          const index = (element.textContent ?? '').includes('欲望') ? 1 : 0
          return rect(120, 35 + index * 70, 150, 52)
        }
        return rect(0, 0, 0, 0)
      })
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn(() => ({
        matches: true,
        media: '(prefers-reduced-motion: reduce)',
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      } as unknown as MediaQueryList)),
    })

    try {
      const view = render(
        <AskQuestionPanel
          messageId="message-1"
          segment={segment({
            interviewId: 'foundation-1',
            anchorKey: 'irreversible_cost',
          })}
          interview={interview()}
          sending={false}
          error={null}
          onAnswer={vi.fn(async () => {})}
          onCommand={vi.fn(async () => {})}
        />,
      )

      fireEvent.click(screen.getByRole('tab', { name: /融合方案/ }))
      fireEvent.click(screen.getByRole('button', { name: /关系，点击加入融合路径/ }))
      fireEvent.click(screen.getByRole('button', { name: /欲望，点击加入融合路径/ }))

      const diagram = await screen.findByRole('img', { name: '双案自由融合' })
      await waitFor(() => {
        expect(view.container.querySelectorAll('.ask-fusion-link')).toHaveLength(3)
      })
      expect(diagram).toHaveAccessibleDescription(/所有来源共同汇入融合节点/)
      expect(view.container.querySelectorAll('.ask-fusion-link-sweep')).toHaveLength(0)
      expect(view.container.querySelectorAll('.ask-fusion-workshop-shimmer')).toHaveLength(0)
      expect(view.container.querySelectorAll('animate[data-flow-motion="true"]')).toHaveLength(0)
      expect(view.container.querySelectorAll('.ask-fusion-marker-pulse')).toHaveLength(0)
      expect(view.container.querySelectorAll('[data-marker-id="free-junction"]')).toHaveLength(1)
      expect(view.container.querySelectorAll('.ask-fusion-arrow')).toHaveLength(0)
    } finally {
      rectSpy.mockRestore()
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      })
    }
  })

  it('persists Fusion strategy and author text before requesting one generation', async () => {
    const onCommand = vi.fn(async () => {})
    render(
      <AskQuestionPanel
        messageId="message-1"
        segment={segment({
          interviewId: 'foundation-1',
          anchorKey: 'irreversible_cost',
        })}
        interview={interview()}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={onCommand}
      />,
    )

    fireEvent.click(screen.getByRole('tab', { name: /融合方案/ }))
    fireEvent.click(screen.getByRole('button', { name: /关系，点击加入融合路径/ }))
    fireEvent.click(screen.getByRole('button', { name: /欲望，点击加入融合路径/ }))
    fireEvent.click(screen.getByRole('button', { name: /并行分工/ }))
    fireEvent.change(screen.getByPlaceholderText(/保留 A 的核心机制/), {
      target: { value: 'A 负责调查，B 回收为终局代价' },
    })
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith({
      kind: 'update-fusion-draft',
      messageId: 'message-1',
      questionId: 'q-1',
      revision: 1,
      draft: {
        sourceOptionIds: ['a', 'c'],
        strategy: 'parallel',
        instruction: 'A 负责调查，B 回收为终局代价',
      },
    }))

    fireEvent.click(screen.getByRole('button', { name: /抽取 3 个双案融合方案/ }))
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith({
      kind: 'generate-fusion',
      messageId: 'message-1',
      questionId: 'q-1',
      revision: 1,
      draft: {
        sourceOptionIds: ['a', 'c'],
        strategy: 'parallel',
        instruction: 'A 负责调查，B 回收为终局代价',
      },
    }))
  })

  it('restores the prior Fusion choice in its separate deck and confirms only a current candidate', async () => {
    const onAnswer = vi.fn(async () => {})
    const currentSegment = segment({
      interviewId: 'foundation-1',
      anchorKey: 'irreversible_cost',
      revision: 2,
      response: { kind: 'option', optionId: 'fusion-b' },
      foundationFusion: {
        draft: {
          sourceOptionIds: ['a', 'c'],
          strategy: 'causal',
          instruction: '关系代价触发欲望流失',
        },
        generation: {
          generation: 1,
          inputFingerprint: 'fingerprint',
          sourceOptions: [segment().options[0]!, segment().options[2]!],
          strategy: 'causal',
          instruction: '关系代价触发欲望流失',
          stale: false,
          candidates: [{
            id: 'fusion-a',
            structureLabel: '因果闭环',
            label: '关系蚀欲',
            description: '每段关系断裂都会夺走一种欲望',
            consequence: '终局可能无法理解守护对象',
          }, {
            id: 'fusion-b',
            structureLabel: '阶段递进',
            label: '孤独退相',
            description: '先失去关系，再失去维系关系的欲望',
            consequence: '代价会沿连载阶段递增',
          }, {
            id: 'fusion-c',
            structureLabel: '主从嫁接',
            label: '欲望债权',
            description: '用欲望偿还每次关系胜利的债务',
            consequence: '胜利越多，人格越不完整',
          }],
        },
      },
    })
    render(
      <AskQuestionPanel
        messageId="message-1"
        segment={currentSegment}
        interview={{
          ...interview(),
          currentQuestion: { messageId: 'message-1', questionId: 'q-1', revision: 2 },
        }}
        sending={false}
        error={null}
        onAnswer={onAnswer}
        onCommand={vi.fn(async () => {})}
      />,
    )

    expect(screen.getByRole('tab', { name: /融合候选 3/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByText('失去亲密关系')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /孤独退相，先失去关系/ }))
      .toHaveAttribute('aria-pressed', 'true')
    const confirmFusion = screen.getByRole('button', { name: /确认融合方案/ })
    expect(confirmFusion).toBeEnabled()
    expect(confirmFusion).toHaveClass('ask-brief-action')
    fireEvent.click(screen.getByRole('button', { name: /关系蚀欲，每段关系断裂/ }))
    fireEvent.change(screen.getByLabelText('补充选择理由'), {
      target: { value: '保留因果链，但把代价延后到第二卷爆发。' },
    })
    fireEvent.click(screen.getByRole('button', { name: /确认融合方案/ }))
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith({
      kind: 'option',
      optionId: 'fusion-a',
      note: '保留因果链，但把代价延后到第二卷爆发。',
    }))

    fireEvent.click(screen.getByRole('tab', { name: /原始卡组 3/ }))
    expect(screen.getByText('失去亲密关系')).toBeInTheDocument()
  })

  it('keeps diverged Fusion cards selectable and lets the author restore their generating recipe', async () => {
    const onAnswer = vi.fn(async () => {})
    const onCommand = vi.fn(async () => {})
    const staleSegment = segment({
      interviewId: 'foundation-1',
      anchorKey: 'irreversible_cost',
      revision: 2,
      foundationFusion: {
        draft: { sourceOptionIds: ['a', 'b'], strategy: 'parallel' },
        generation: {
          generation: 1,
          inputFingerprint: 'old-fingerprint',
          sourceOptions: [segment().options[0]!, segment().options[2]!],
          strategy: 'causal',
          candidates: [{
            id: 'fusion-a',
            structureLabel: '因果闭环',
            label: '旧融合卡一',
            description: '旧机制一',
            consequence: '旧代价一',
          }, {
            id: 'fusion-b',
            structureLabel: '阶段递进',
            label: '旧融合卡二',
            description: '旧机制二',
            consequence: '旧代价二',
          }, {
            id: 'fusion-c',
            structureLabel: '并行分工',
            label: '旧融合卡三',
            description: '旧机制三',
            consequence: '旧代价三',
          }],
          stale: true,
        },
      },
    })
    render(
      <AskQuestionPanel
        messageId="message-1"
        segment={staleSegment}
        interview={{
          ...interview(),
          currentQuestion: { messageId: 'message-1', questionId: 'q-1', revision: 2 },
        }}
        sending={false}
        error={null}
        onAnswer={onAnswer}
        onCommand={onCommand}
      />,
    )

    expect(screen.getByRole('tab', { name: /融合候选 3/ })).toHaveAttribute('aria-selected', 'true')
    const oldCandidate = screen.getByRole('button', { name: '旧融合卡一，旧机制一' })
    expect(oldCandidate).toBeEnabled()
    expect(screen.getByText(/条件有变化.*仍可接管/)).toBeInTheDocument()

    fireEvent.click(oldCandidate)
    const confirm = screen.getByRole('button', { name: /确认融合方案/ })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith({
      kind: 'option',
      optionId: 'fusion-a',
    }))

    fireEvent.click(screen.getByRole('button', { name: '恢复生成 Recipe' }))
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith({
      kind: 'update-fusion-draft',
      messageId: 'message-1',
      questionId: 'q-1',
      revision: 2,
      draft: {
        sourceOptionIds: ['a', 'c'],
        strategy: 'causal',
      },
    }))
  })

  it('keeps Fusion reroll on the candidate deck with card-local developing feedback', async () => {
    let releaseGeneration = () => {}
    const pendingGeneration = new Promise<void>((resolve) => {
      releaseGeneration = resolve
    })
    const onCommand = vi.fn((command: IpcRequest['foundation:command']['command']) => {
      if (command.kind === 'generate-fusion') return pendingGeneration
      return Promise.resolve()
    })
    const view = render(
      <AskQuestionPanel
        messageId="message-1"
        segment={fusionSegment(1, ['fusion-1-1'])}
        interview={{
          ...interview(),
          currentQuestion: { messageId: 'message-1', questionId: 'q-1', revision: 2 },
        }}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={onCommand}
      />,
    )

    fireEvent.click(screen.getByRole('tab', { name: /原始卡组 3/ }))
    expect(screen.getByText('失去亲密关系')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /按此关系重新抽取/ }))

    await waitFor(() => expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'generate-fusion',
    })))
    expect(screen.getByRole('tab', { name: /融合候选 3/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByText('失去亲密关系')).not.toBeInTheDocument()
    expect(screen.getByText('第 1 轮融合卡 1')).toBeInTheDocument()
    expect(view.container.querySelector('.ask-generation-overlay')).not.toBeInTheDocument()
    expect(view.container.querySelector('.ask-generation-status'))
      .toHaveTextContent('正在编排融合候选')
    expect(view.container.querySelectorAll('.ask-option[data-developing="true"]')).toHaveLength(2)
    expect(view.container.querySelectorAll('.ask-option-developing-bars')).toHaveLength(2)
    expect(view.container.querySelectorAll('.ask-option-developing-bars > i')).toHaveLength(6)
    expect(screen.getByRole('button', {
      name: '第 1 轮融合卡 1，第 1 轮融合机制 1',
    }).closest('.ask-option'))
      .toHaveAttribute('data-developing', 'false')

    await act(async () => {
      releaseGeneration()
      await pendingGeneration
    })
    await waitFor(() => {
      expect(view.container.querySelector('.ask-generation-status')).not.toBeInTheDocument()
    })
  })

  it('opens the newest Fusion generation even if the author was viewing original cards', async () => {
    const view = render(
      <AskQuestionPanel
        messageId="message-1"
        segment={fusionSegment(1)}
        interview={{
          ...interview(),
          currentQuestion: { messageId: 'message-1', questionId: 'q-1', revision: 2 },
        }}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={vi.fn(async () => {})}
      />,
    )

    fireEvent.click(screen.getByRole('tab', { name: /原始卡组 3/ }))
    expect(screen.getByText('失去亲密关系')).toBeInTheDocument()

    view.rerender(
      <AskQuestionPanel
        messageId="message-1"
        segment={fusionSegment(2)}
        interview={{
          ...interview(),
          currentQuestion: { messageId: 'message-1', questionId: 'q-1', revision: 3 },
        }}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={vi.fn(async () => {})}
      />,
    )

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /融合候选 3/ })).toHaveAttribute('aria-selected', 'true')
    })
    expect(screen.getByText('第 2 轮融合卡 1')).toBeInTheDocument()
    expect(screen.queryByText('失去亲密关系')).not.toBeInTheDocument()
  })

  it('collapses fresh Fusion structure notes and pins candidates for the next Fusion reroll', () => {
    vi.useFakeTimers()
    const onCommand = vi.fn(async () => {})
    const candidates = [{
      id: 'fusion-a',
      structureLabel: '个案取证→规则反杀→制度替代',
      label: '从神案到信仰战争',
      description: '先处理个案，再推进制度替代',
      consequence: '长期会把冲突升级到公共制度',
    }, {
      id: 'fusion-b',
      structureLabel: '阶段递进',
      label: '审判升级',
      description: '让审判逐步升级',
      consequence: '每阶段都会扩大代价',
    }, {
      id: 'fusion-c',
      structureLabel: '因果闭环',
      label: '罪证回灌',
      description: '让结果回灌起点',
      consequence: '终局会重写开端',
    }]
    const makeFusionSegment = (
      generation: number,
      lockedCandidateIds: string[],
    ): AskQuestionSegment => segment({
      interviewId: 'foundation-1',
      anchorKey: 'irreversible_cost',
      revision: generation + 1,
      foundationFusion: {
        draft: { sourceOptionIds: ['a', 'c'], strategy: 'causal' },
        generation: {
          generation,
          inputFingerprint: 'fingerprint',
          sourceOptions: [segment().options[0]!, segment().options[2]!],
          strategy: 'causal',
          candidates,
          lockedCandidateIds,
          stale: false,
        },
      },
    })
    const firstSegment = makeFusionSegment(1, ['fusion-a'])
    const view = render(
      <AskQuestionPanel
        messageId="message-1"
        segment={firstSegment}
        interview={{
          ...interview(),
          currentQuestion: { messageId: 'message-1', questionId: 'q-1', revision: 2 },
        }}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={onCommand}
      />,
    )

    expect(view.container.querySelector('.ask-fusion-structure')).not.toBeInTheDocument()
    const infoButton = screen.getByRole('button', {
      name: '融合结构说明：个案取证→规则反杀→制度替代',
    })
    expect(infoButton).toBeInTheDocument()
    expect(infoButton.querySelector('svg circle')).toBeInTheDocument()
    const lockedPin = screen.getByRole('button', { name: '取消钉住 从神案到信仰战争' })
    expect(lockedPin).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(lockedPin)
    expect(onCommand).toHaveBeenCalledWith({
      kind: 'toggle-lock',
      messageId: 'message-1',
      questionId: 'q-1',
      revision: 2,
      optionId: 'fusion-a',
    })

    const nextSegment = makeFusionSegment(2, ['fusion-a'])
    view.rerender(
      <AskQuestionPanel
        messageId="message-1"
        segment={nextSegment}
        interview={{
          ...interview(),
          currentQuestion: { messageId: 'message-1', questionId: 'q-1', revision: 3 },
        }}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={onCommand}
      />,
    )
    expect(view.container.querySelectorAll('.ask-fusion-structure')).toHaveLength(3)
    act(() => vi.advanceTimersByTime(1800))
    expect(view.container.querySelector('.ask-fusion-structure')).not.toBeInTheDocument()
  })

  it('does not start a Fusion reroll until the pin command has finished', async () => {
    let resolvePin!: () => void
    const pinPending = new Promise<void>((resolve) => {
      resolvePin = resolve
    })
    const onCommand = vi.fn(async (command: IpcRequest['foundation:command']['command']) => {
      if (command.kind === 'toggle-lock') await pinPending
    })
    const currentSegment = fusionSegment(1)
    render(
      <AskQuestionPanel
        messageId="message-1"
        segment={currentSegment}
        interview={{
          ...interview(),
          currentQuestion: { messageId: 'message-1', questionId: 'q-1', revision: 2 },
        }}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={onCommand}
      />,
    )

    fireEvent.click(screen.getByRole('button', {
      name: '钉住 第 1 轮融合卡 1，下次融合重抽时保留',
    }))
    fireEvent.click(screen.getByRole('button', { name: '按此关系重新抽取' }))
    expect(onCommand).toHaveBeenCalledTimes(1)
    expect(onCommand).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: 'toggle-lock',
      optionId: 'fusion-1-1',
    }))

    resolvePin()
    await act(async () => {
      await pinPending
    })
    fireEvent.click(screen.getByRole('button', { name: '按此关系重新抽取' }))
    await waitFor(() => {
      expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
        kind: 'generate-fusion',
      }))
    })
  })

  it('disables Fusion reroll when all three candidates stay pinned across a Recipe change', () => {
    const currentSegment = segment({
      interviewId: 'foundation-1',
      anchorKey: 'irreversible_cost',
      revision: 2,
      foundationFusion: {
        draft: { sourceOptionIds: ['a', 'c'], strategy: 'parallel' },
        generation: {
          generation: 1,
          inputFingerprint: 'fingerprint',
          sourceOptions: [segment().options[0]!, segment().options[2]!],
          strategy: 'causal',
          stale: false,
          lockedCandidateIds: ['fusion-a', 'fusion-b', 'fusion-c'],
          candidates: [{
            id: 'fusion-a',
            structureLabel: '因果闭环',
            label: '案一',
            description: '机制一',
            consequence: '代价一',
          }, {
            id: 'fusion-b',
            structureLabel: '阶段递进',
            label: '案二',
            description: '机制二',
            consequence: '代价二',
          }, {
            id: 'fusion-c',
            structureLabel: '并行分工',
            label: '案三',
            description: '机制三',
            consequence: '代价三',
          }],
        },
      },
    })
    render(
      <AskQuestionPanel
        messageId="message-1"
        segment={currentSegment}
        interview={{
          ...interview(),
          currentQuestion: { messageId: 'message-1', questionId: 'q-1', revision: 2 },
        }}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={vi.fn(async () => {})}
      />,
    )

    expect(screen.getByRole('button', { name: '三张候选均已钉住' })).toBeDisabled()
    expect(screen.getByText('3 / 3')).toBeInTheDocument()
  })

  it('does not expose Fusion for a generic Ask question', () => {
    render(
      <AskQuestionPanel
        messageId="message-1"
        segment={segment()}
        sending={false}
        error={null}
        onAnswer={vi.fn(async () => {})}
        onCommand={vi.fn(async () => {})}
      />,
    )
    expect(screen.queryByRole('tab', { name: /融合方案/ })).not.toBeInTheDocument()
    expect(screen.getAllByRole('tab')).toHaveLength(1)
  })
})

describe('FoundationBriefPanel', () => {
  it('keeps Brief confirmation and anchor revision on the existing commands', async () => {
    const onCommand = vi.fn(async () => {})
    const state: FoundationInterviewV1 = {
      ...interview(),
      status: 'ready',
      anchors: {
        ...interview().anchors,
        premise_hook: {
          key: 'premise_hook',
          label: '前提钩子',
          status: 'answered',
          option: {
            id: 'premise-a',
            label: '罪神注销令',
            description: '查明罪证后注销神籍',
            consequence: '公开审判会暴露主角身份。',
          },
        },
      },
      briefDraft: {
        version: 1,
        createdAt: '2026-07-30T00:00:00.000Z',
        sourceSummary: '材料围绕审神与注销展开。',
        narrativeSummary: '主角通过查证、宣判和注销对抗旧神权。',
        anchors: [{
          key: 'premise_hook',
          label: '前提钩子',
          status: 'answered',
          value: '罪神注销令\n方案正文：查明罪证后注销神籍\n长期影响/代价：公开审判会暴露主角身份。',
          reason: '同时承载调查和公开宣判。',
        }],
        negativePreferences: [],
        unresolved: [],
      },
    }

    render(
      <FoundationBriefPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={onCommand}
      />,
    )

    expect(screen.getByText('主角通过查证、宣判和注销对抗旧神权。')).toBeInTheDocument()
    const previewTrigger = screen.getByRole('button', { name: '查看第 01 项前提钩子的完整方案卡' })
    expect(previewTrigger).toHaveAttribute('aria-expanded', 'false')
    fireEvent.mouseEnter(previewTrigger)
    const preview = screen.getByRole('tooltip', { name: '前提钩子完整方案卡' })
    expect(previewTrigger).toHaveAttribute('aria-expanded', 'true')
    expect(preview.querySelector('.ask-option-title')).toHaveTextContent(/^罪神注销令$/)
    expect(preview.querySelector('.ask-option-mechanism')).toHaveTextContent(/^查明罪证后注销神籍$/)
    expect(within(preview).getByText('罪神注销令')).toBeInTheDocument()
    expect(within(preview).getByText('查明罪证后注销神籍')).toBeInTheDocument()
    expect(within(preview).getByText('公开审判会暴露主角身份。')).toBeInTheDocument()
    expect(within(preview).getByText('同时承载调查和公开宣判。')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '回改' }))
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith({
      kind: 'revise-anchor',
      anchorKey: 'premise_hook',
    }))

    fireEvent.click(screen.getByRole('button', { name: /确认 Foundation Brief/ }))
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'confirm-brief',
      expectedConfirmationId: null,
      operationId: expect.any(String),
    })))
  })

  it('shows grounded comment evidence and blocks confirmation for unresolved author supplements', async () => {
    const onCommand = vi.fn(async () => {})
    const base = interview()
    const { currentQuestion: _currentQuestion, ...baseWithoutQuestion } = base
    void _currentQuestion
    const artifact = {
      artifactId: 'artifact-priest',
      sequence: 1,
      kind: 'source_message' as const,
      revision: 1,
      contentHash: 'b'.repeat(64),
      capturedAt: '2026-08-02T00:00:00.000Z',
      parentRefs: [],
      authority: 'author' as const,
      title: '作者消息',
      content: '旧神父负责保管神籍注销册。',
    }
    const state: FoundationInterviewV1 = {
      ...baseWithoutQuestion,
      version: 2,
      status: 'ready',
      anchors: {
        ...base.anchors,
        premise_hook: {
          key: 'premise_hook',
          label: '前提钩子',
          status: 'answered',
          option: {
            id: 'a',
            label: '罪神注销令',
            description: '查清真名与罪证后公开注销神籍。',
            consequence: '每次注销都会逼近旧神父。',
          },
          reason: '第九张里的主教照旧。',
        },
        protagonist_core: {
          key: 'protagonist_core',
          label: '主角身份与欲望',
          status: 'answered',
          option: {
            id: 'p',
            label: '逃祭活牲',
            description: '从祭典逃生后追查神籍。',
            consequence: '旧神父持续追捕。',
          },
          reason: '神父就是之前聊天里的那个。',
        },
      },
      evidenceArchive: {
        version: 1,
        completeness: 'complete',
        artifacts: [artifact],
        nextSequence: 2,
      },
      briefHistory: [],
      interactionMode: {
        kind: 'brief_review',
        briefCreatedAt: '2026-08-02T00:00:01.000Z',
        pendingAnchorKeys: [],
      },
      briefDraft: {
        version: 2,
        briefId: 'brief-1',
        revision: 1,
        basisFingerprint: 'basis-1',
        reviewState: 'needs_review',
        unresolvedCommentIds: ['anchor:premise_hook'],
        createdAt: '2026-08-02T00:00:01.000Z',
        sourceSummary: '来源摘要',
        narrativeSummary: '连贯摘要',
        anchors: [{
          key: 'premise_hook',
          label: '前提钩子',
          status: 'answered',
          value: '罪神注销令',
          reason: '第九张里的主教照旧。',
          commentResolution: {
            commentId: 'anchor:premise_hook',
            commentHash: 'a'.repeat(64),
            authorCommentRaw: '第九张里的主教照旧。',
            status: 'unresolved',
            evidenceRefs: [],
            unresolvedReason: '当前档案中没有第九张方案。',
            resolvedAt: '2026-08-02T00:00:01.000Z',
            model: { providerId: 'openai', modelSlug: 'gpt-5', cacheLineageId: 'cache-1' },
          },
        }, {
          key: 'protagonist_core',
          label: '主角身份与欲望',
          status: 'answered',
          value: '逃祭活牲',
          reason: '神父就是之前聊天里的那个。',
          commentResolution: {
            commentId: 'anchor:protagonist_core',
            commentHash: 'c'.repeat(64),
            authorCommentRaw: '神父就是之前聊天里的那个。',
            status: 'grounded',
            interpretation: '指向旧神父。',
            canonicalSupplement: '旧神父负责保管神籍注销册并追捕主角。',
            evidenceRefs: [{
              artifactId: artifact.artifactId,
              revision: artifact.revision,
              contentHash: artifact.contentHash,
              excerptHash: 'd'.repeat(64),
            }],
            resolvedAt: '2026-08-02T00:00:01.000Z',
            model: { providerId: 'openai', modelSlug: 'gpt-5', cacheLineageId: 'cache-1' },
          },
        }],
        negativePreferences: [],
        unresolved: [],
      },
    }

    render(<FoundationBriefPanel
      interview={state}
      sending={false}
      error={null}
      onCommand={onCommand}
    />)

    expect(screen.getAllByText('待确认').length).toBeGreaterThan(0)
    expect(screen.getByText('已检索')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /确认 Foundation Brief/ })).toBeDisabled()
    fireEvent.mouseEnter(screen.getByRole('button', {
      name: '查看第 02 项主角身份与欲望的完整方案卡',
    }))
    expect(await screen.findByText('旧神父负责保管神籍注销册并追捕主角。'))
      .toBeInTheDocument()
    expect(screen.getByText('旧神父负责保管神籍注销册。')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '回改「前提钩子」' }))
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith({
      kind: 'revise-anchor',
      anchorKey: 'premise_hook',
    }))
  })

  it('keeps revised anchors in review and refreshes the Brief only on explicit request', async () => {
    const onCommand = vi.fn(async () => {})
    const base = interview()
    const state: FoundationInterviewV1 = {
      ...base,
      status: 'ready',
      interactionMode: {
        kind: 'brief_review',
        briefCreatedAt: '2026-07-30T00:00:00.000Z',
        pendingAnchorKeys: ['premise_hook', 'protagonist_core'],
      },
      anchors: {
        ...base.anchors,
        premise_hook: {
          key: 'premise_hook',
          label: '前提钩子',
          status: 'answered',
          option: {
            id: 'premise-b',
            label: '反向供奉',
            description: '让神依赖人类',
          },
        },
        protagonist_core: {
          key: 'protagonist_core',
          label: '主角身份与欲望',
          status: 'custom',
          customText: '维持供奉秩序的祭司',
        },
      },
      briefDraft: {
        version: 1,
        createdAt: '2026-07-30T00:00:00.000Z',
        sourceSummary: '这是回改前的旧材料摘要。',
        narrativeSummary: '这是回改前的旧连贯摘要。',
        anchors: [{
          key: 'premise_hook',
          label: '前提钩子',
          status: 'answered',
          value: '罪神注销令',
        }],
        negativePreferences: [],
        unresolved: [],
      },
    }

    render(
      <FoundationBriefPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={onCommand}
      />,
    )

    expect(screen.getAllByText('待刷新').length).toBeGreaterThan(0)
    expect(screen.getByText(/已更新 2 项/)).toHaveTextContent('前提钩子、主角身份与欲望')
    expect(screen.queryByText('反向供奉')).not.toBeInTheDocument()
    expect(screen.queryByText('维持供奉秩序的祭司')).not.toBeInTheDocument()
    expect(screen.getByText('这是回改前的旧连贯摘要。')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /确认 Foundation Brief/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /按当前材料更新 Brief/ }))
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith({ kind: 'generate-brief' }))
  })

  it('shows the retained old Brief for a stale lifecycle and offers explicit carry or update actions', async () => {
    const onCommand = vi.fn(async () => {})
    const base = interview()
    const { currentQuestion: _currentQuestion, ...withoutQuestion } = base
    void _currentQuestion
    const brief = {
      version: 2 as const,
      briefId: 'brief-old',
      revision: 1,
      basisFingerprint: 'basis-old',
      reviewState: 'ready' as const,
      unresolvedCommentIds: [],
      createdAt: '2026-07-30T00:00:00.000Z',
      sourceSummary: '旧稿来源摘要',
      narrativeSummary: '旧稿连贯摘要',
      anchors: [{
        key: 'premise_hook' as const,
        label: '前提钩子',
        status: 'answered' as const,
        value: '旧稿罪神注销令',
      }],
      negativePreferences: [],
      unresolved: [],
    }
    const ref = { briefId: 'brief-old', revision: 1, contentHash: 'content-old' }
    const basis = {
      version: 1 as const,
      revision: 4,
      fingerprint: 'basis-live',
      capturedAt: '2026-08-02T00:00:00.000Z',
      components: {
        messages: 'messages-new',
        activeVersions: 'versions',
        anchors: 'anchors',
        supplemental: 'supplemental',
        comments: 'comments',
        fusion: 'fusion',
        negativePreferences: 'negative',
        model: 'model',
      },
    }
    const confirmation = {
      version: 1 as const,
      confirmationId: 'confirmation-old',
      briefRef: ref,
      confirmedAgainst: { ...basis, revision: 3, fingerprint: 'basis-old' },
      confirmedAt: '2026-07-30T00:01:00.000Z',
      mode: 'confirm_generated' as const,
      acknowledgedChangeIds: [],
    }
    const state: FoundationInterviewV1 = {
      ...withoutQuestion,
      version: 3,
      status: 'confirmed',
      briefDraft: brief,
      confirmedBrief: brief,
      evidenceArchive: {
        version: 1,
        completeness: 'complete',
        artifacts: [],
        nextSequence: 1,
      },
      briefHistory: [],
      briefLifecycle: {
        version: 1,
        liveBasis: basis,
        artifacts: [{
          version: 1,
          ref,
          createdAt: brief.createdAt,
          generatedAgainstFingerprint: 'basis-old',
          legacyVerification: 'verified',
          brief,
        }],
        candidateRef: ref,
        confirmations: [confirmation],
        weakLinkDispositions: [],
        activeConfirmationId: confirmation.confirmationId,
        operation: { kind: 'idle' },
        view: {
          phase: 'confirmed',
          freshness: 'stale',
          candidateState: 'stale',
          adoptable: false,
          commentGate: { kind: 'clear', commentIds: [] },
          weakLinkGate: { kind: 'clear', weakLinkIds: [] },
          staleChanges: [{
            id: 'messages:messages-new',
            component: 'messages',
            label: 'Scratch 对话或附件已变化',
            previousHash: 'messages-old',
            currentHash: 'messages-new',
          }],
          displayBriefRef: ref,
          activeConfirmation: confirmation,
        },
      },
    }

    render(
      <FoundationBriefPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={onCommand}
      />,
    )

    expect(screen.getAllByText('待复核').length).toBeGreaterThan(0)
    expect(screen.getByText('旧稿连贯摘要')).toBeInTheDocument()
    expect(screen.getByText(/Scratch 对话或附件已变化/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '沿用旧稿 · 不调用模型' }))
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'carry-forward-brief',
      expectedBasisRevision: 4,
      expectedBasisFingerprint: 'basis-live',
      expectedBriefRef: ref,
      expectedConfirmationId: 'confirmation-old',
    })))

    fireEvent.click(screen.getByRole('button', { name: /按当前材料更新 Brief/ }))
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'generate-brief',
      expectedBasisRevision: 4,
      expectedBasisFingerprint: 'basis-live',
    })))
  })

  it('paginates supplemental questions after the eight anchors and persists the selected page', async () => {
    const onCommand = vi.fn(async () => {})
    const base = interview()
    const { currentQuestion: _currentQuestion, ...withoutCurrentQuestion } = base
    const anchors = Object.fromEntries(
      Object.entries(base.anchors).map(([key, anchor], index) => [key, {
        ...anchor,
        status: 'answered' as const,
        option: {
          id: `option-${index + 1}`,
          label: `方案 ${index + 1}`,
          description: `方案 ${index + 1} 的完整正文`,
          consequence: `方案 ${index + 1} 的长期代价`,
        },
      }]),
    ) as FoundationInterviewV1['anchors']
    const state: FoundationInterviewV1 = {
      ...withoutCurrentQuestion,
      status: 'ready',
      anchors,
      briefPage: 0,
      supplementalQuestions: [{
        id: 'supplemental-1',
        question: '神权崩塌后，凡人社会由谁接管裁决？',
        status: 'answered',
        option: {
          id: 'supplemental-option-1',
          label: '巡回公议庭',
          description: '由各地凡人代表轮值审理神权遗案。',
          consequence: '裁决更公开，但地方利益会持续侵蚀统一规则。',
        },
        reason: '保留制度博弈，同时给后续卷留下地方冲突。',
        createdAt: '2026-08-02T00:00:00.000Z',
        updatedAt: '2026-08-02T00:00:00.000Z',
      }],
    }

    render(
      <FoundationBriefPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={onCommand}
      />,
    )

    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    expect(screen.queryByText('巡回公议庭')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith({
      kind: 'set-brief-page',
      page: 1,
    }))
    expect(screen.getByText('2 / 2')).toBeInTheDocument()
    expect(screen.getByText('09')).toBeInTheDocument()
    expect(screen.getByText('巡回公议庭')).toBeInTheDocument()
    expect(screen.getByText('神权崩塌后，凡人社会由谁接管裁决？')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '回改' }))
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith({
      kind: 'revise-supplemental',
      supplementalId: 'supplemental-1',
    }))

    fireEvent.click(screen.getByRole('button', { name: '追加问题' }))
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith({ kind: 'ask-supplemental' }))
  })

  it('uses V3 structured synthesis and V3 supplement refs, with exact citations rendered as readable cards', () => {
    const { state } = v3BriefLifecycleState()
    render(
      <FoundationBriefPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={vi.fn(async () => {})}
      />,
    )

    expect(screen.getByText('结构化闭环 · Structured Synthesis')).toBeInTheDocument()
    expect(screen.getByText('项目定义')).toBeInTheDocument()
    expect(screen.getByText('连贯性主张')).toBeInTheDocument()
    expect(screen.getByText('连载序列化逻辑')).toBeInTheDocument()
    expect(screen.getByText('终局承诺')).toBeInTheDocument()
    expect(screen.getAllByText('薄弱环节').length).toBeGreaterThan(0)
    expect(screen.queryByText('连贯立项摘要')).not.toBeInTheDocument()
    expect(screen.getByText('巡回公议庭')).toBeInTheDocument()

    const supplementalChip = screen.getAllByRole('button', {
      name: '查看补充追问 · 巡回公议庭的决定与证据',
    })[0]!
    fireEvent.mouseEnter(supplementalChip)
    const preview = screen.getByRole('tooltip', { name: '补充追问完整方案卡' })
    expect(within(preview).getByText('精确摘录 · 方案卡')).toBeInTheDocument()
    expect(within(preview).getByText('档案方案卡')).toBeInTheDocument()
    expect(within(preview).getByText('精确摘录中的方案正文。')).toBeInTheDocument()
    expect(within(preview).getByText('每次裁决都会暴露新的制度债。')).toBeInTheDocument()
    expect(within(preview).getByText('先让制度受益，再让它反噬主角。')).toBeInTheDocument()
    expect(within(preview).queryByText(/not-for-raw-render/)).not.toBeInTheDocument()
  })

  it('keeps the selected V3 artifact comment and Fusion provenance when live decisions have moved on', () => {
    const { state } = v3BriefLifecycleState()
    const lifecycle = state.briefLifecycle!
    const candidateArtifact = lifecycle.artifacts[0]!
    const confirmedArtifact = lifecycle.artifacts[1]!
    const candidateV3 = candidateArtifact.brief
    const confirmedV3 = confirmedArtifact.brief
    if (candidateV3.version !== 3 || confirmedV3.version !== 3) {
      throw new Error('The lifecycle fixture must contain V3 Brief artifacts.')
    }

    const candidateAnchor = candidateV3.anchors.find((anchor) => anchor.key === 'premise_hook')
    const confirmedAnchor = confirmedV3.anchors.find((anchor) => anchor.key === 'premise_hook')
    const candidateSupplementalQuestions = candidateV3.supplementalQuestions
    const confirmedSupplementalQuestions = confirmedV3.supplementalQuestions
    const liveSupplementalQuestions = state.supplementalQuestions
    const candidateSupplemental = candidateSupplementalQuestions?.find((question) => question.id === 'supplemental-v3')
    const confirmedSupplemental = confirmedSupplementalQuestions?.find((question) => question.id === 'supplemental-v3')
    const candidateAnchorOption = candidateAnchor?.option
    const confirmedAnchorOption = confirmedAnchor?.option
    const candidateSupplementalOption = candidateSupplemental?.option
    const confirmedSupplementalOption = confirmedSupplemental?.option
    const baseResolution = candidateSupplemental?.commentResolution
    if (
      !candidateAnchorOption
      || !confirmedAnchorOption
      || !candidateSupplementalOption
      || !confirmedSupplementalOption
      || !baseResolution
      || !candidateSupplementalQuestions
      || !confirmedSupplementalQuestions
      || !liveSupplementalQuestions
    ) {
      throw new Error('The lifecycle fixture must include V3 decision snapshots and a resolution.')
    }

    const candidateAnchorSnapshotOption = {
      ...candidateAnchorOption,
      label: '候选 B 锚点',
      description: '候选 B 锚点的快照正文。',
      consequence: '候选 B 锚点的快照代价。',
    }
    const candidateSupplementalSnapshotOption = {
      ...candidateSupplementalOption,
      label: '候选 B 补充追问',
      description: '候选 B 补充追问的快照正文。',
      consequence: '候选 B 补充追问的快照代价。',
    }
    const confirmedAnchorSnapshotOption = {
      ...confirmedAnchorOption,
      label: '确认 A 锚点',
      description: '确认 A 锚点的快照正文。',
      consequence: '确认 A 锚点的快照代价。',
    }
    const confirmedSupplementalSnapshotOption = {
      ...confirmedSupplementalOption,
      label: '确认 A 补充追问',
      description: '确认 A 补充追问的快照正文。',
      consequence: '确认 A 补充追问的快照代价。',
    }
    const candidateFusion = {
      generation: 2,
      sourceOptions: [candidateAnchorOption],
      strategy: 'causal' as const,
    }
    const candidateAnchorResolution = {
      ...baseResolution,
      commentId: 'anchor:premise_hook',
      commentHash: 'g'.repeat(64),
      authorCommentRaw: '候选 B 锚点作者补充。',
      evidenceRefs: [],
    }
    const candidateSupplementalResolution = {
      ...baseResolution,
      authorCommentRaw: '候选 B 补充追问作者补充。',
    }
    const confirmedAnchorResolution = {
      ...candidateAnchorResolution,
      authorCommentRaw: '确认 A 锚点作者补充。',
    }
    const confirmedSupplementalResolution = {
      ...candidateSupplementalResolution,
      authorCommentRaw: '确认 A 补充追问作者补充。',
    }
    const candidateBrief: typeof candidateV3 = {
      ...candidateV3,
      anchors: candidateV3.anchors.map((anchor) => anchor.key === 'premise_hook'
        ? {
            ...anchor,
            option: candidateAnchorSnapshotOption,
            fusion: candidateFusion,
            commentResolution: candidateAnchorResolution,
          }
        : anchor),
      supplementalQuestions: candidateSupplementalQuestions.map((question) => question.id === 'supplemental-v3'
        ? {
            ...question,
            option: candidateSupplementalSnapshotOption,
            fusion: candidateFusion,
            commentResolution: candidateSupplementalResolution,
          }
        : question),
    }
    const confirmedBrief: typeof confirmedV3 = {
      ...confirmedV3,
      anchors: confirmedV3.anchors.map((anchor) => anchor.key === 'premise_hook'
        ? {
            ...anchor,
            option: confirmedAnchorSnapshotOption,
            commentResolution: confirmedAnchorResolution,
          }
        : anchor),
      supplementalQuestions: confirmedSupplementalQuestions.map((question) => question.id === 'supplemental-v3'
        ? {
            ...question,
            option: confirmedSupplementalSnapshotOption,
            commentResolution: confirmedSupplementalResolution,
          }
        : question),
    }
    const historicalState: FoundationInterviewV1 = {
      ...state,
      anchors: {
        ...state.anchors,
        premise_hook: {
          ...state.anchors.premise_hook,
          option: candidateAnchorSnapshotOption,
          reason: '现场 C：这条新评论绝不能混进旧版证据。',
          fusion: candidateFusion,
        },
      },
      supplementalQuestions: liveSupplementalQuestions.map((question) => question.id === 'supplemental-v3'
        ? {
            ...question,
            option: candidateSupplementalSnapshotOption,
            reason: '现场 C：补充追问也已经改写。',
            fusion: candidateFusion,
          }
        : question),
      briefDraft: candidateBrief,
      confirmedBrief,
      briefHistory: [confirmedBrief],
      briefLifecycle: {
        ...lifecycle,
        artifacts: lifecycle.artifacts.map((artifact) => artifact.ref.briefId === candidateArtifact.ref.briefId
          ? { ...artifact, brief: candidateBrief }
          : artifact.ref.briefId === confirmedArtifact.ref.briefId
            ? { ...artifact, brief: confirmedBrief }
            : artifact),
      },
    }

    render(
      <FoundationBriefPanel
        interview={historicalState}
        sending={false}
        error={null}
        onCommand={vi.fn(async () => {})}
      />,
    )

    fireEvent.mouseEnter(screen.getByRole('button', {
      name: '查看第 01 项前提钩子的完整方案卡',
    }))
    const candidatePreview = screen.getByRole('tooltip', { name: '前提钩子完整方案卡' })
    expect(within(candidatePreview).getByText('候选 B 锚点作者补充。')).toBeInTheDocument()
    expect(candidatePreview.querySelector('.ask-option-index')).toHaveTextContent(/^F-01$/)
    expect(within(candidatePreview).queryByText(/现场 C/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /已确认旧稿/ }))
    fireEvent.mouseEnter(screen.getByRole('button', {
      name: '查看第 01 项前提钩子的完整方案卡',
    }))
    const confirmedAnchorPreview = screen.getByRole('tooltip', { name: '前提钩子完整方案卡' })
    expect(within(confirmedAnchorPreview).getByText('确认 A 锚点作者补充。')).toBeInTheDocument()
    expect(confirmedAnchorPreview.querySelector('.ask-option-index')).toHaveTextContent(/^01$/)
    expect(within(confirmedAnchorPreview).queryByText(/候选 B|现场 C/)).not.toBeInTheDocument()

    fireEvent.mouseEnter(screen.getByRole('button', {
      name: '查看第 02 项补充追问的完整方案卡',
    }))
    const confirmedSupplementalPreview = screen.getByRole('tooltip', { name: '补充追问完整方案卡' })
    expect(within(confirmedSupplementalPreview).getByText('确认 A 补充追问作者补充。')).toBeInTheDocument()
    expect(confirmedSupplementalPreview.querySelector('.ask-option-index')).toHaveTextContent(/^09$/)
    expect(within(confirmedSupplementalPreview).queryByText(/候选 B|现场 C/)).not.toBeInTheDocument()
  })

  it('uses the lifecycle weak-link gate and disposition journal to block confirmation until an action is recorded', async () => {
    const onCommand = vi.fn(async () => {})
    const { state, candidateRef } = v3BriefLifecycleState({ weakLinkGate: 'needs_disposition' })
    render(
      <FoundationBriefPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={onCommand}
      />,
    )

    expect(screen.getByRole('button', { name: '先处置 1 个薄弱环节' })).toBeDisabled()
    expect(screen.getByText('薄弱环节 · 1 项待处置')).toBeInTheDocument()
    expect(screen.getByText('待你决定')).toBeInTheDocument()
    const acceptRisk = screen.getByRole('button', { name: '接受风险：unsupported_bridge' })
    expect(acceptRisk).toBeEnabled()
    fireEvent.click(acceptRisk)

    await waitFor(() => expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'dispose-weak-link',
      weakLinkId: 'weak-v3-bridge',
      disposition: 'accept_risk',
      expectedBriefRef: candidateRef,
      expectedBasisRevision: 8,
      expectedBasisFingerprint: 'basis-live',
    })))
  })

  it('presents weak links as required disposition questions with counts and option hints', () => {
    const { state } = v3BriefLifecycleState({ weakLinkGate: 'needs_disposition' })
    render(
      <FoundationBriefPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={vi.fn(async () => {})}
      />,
    )

    expect(screen.getByText('薄弱环节 · 1 项待处置')).toBeInTheDocument()
    expect(screen.getByText('确认 Foundation Brief 前，请逐项选择处理方式。')).toBeInTheDocument()
    expect(screen.getByText('待处置 1')).toBeInTheDocument()
    expect(screen.getByText('支撑跳跃')).toBeInTheDocument()
    expect(screen.getByText('请选择处置方式')).toBeInTheDocument()
    expect(screen.getByText('必选')).toBeInTheDocument()
    const group = screen.getByRole('group', { name: '处置薄弱环节：unsupported_bridge' })
    expect(within(group).getByText('返回关联决定重新回答')).toBeInTheDocument()
    expect(within(group).getByText('保留风险并写入 Brief')).toBeInTheDocument()
    expect(within(group).getByText('不阻止确认，交给 Architect 自由处理')).toBeInTheDocument()
    for (const name of ['转回改：unsupported_bridge', '接受风险：unsupported_bridge', '标记不阻塞：unsupported_bridge']) {
      expect(within(group).getByRole('button', { name }).querySelector('svg')).not.toBeNull()
    }
  })

  it('marks the recorded disposition as the selected option once the journal catches up', () => {
    const { state } = v3BriefLifecycleState({
      weakLinkGate: 'clear',
      weakLinkCount: 2,
      dispositions: [{
        weakLinkId: 'weak-v3-bridge',
        disposition: 'accept_risk',
        note: '首卷用驻留条件换取地方服从。',
      }, {
        weakLinkId: 'weak-v3-pace',
        disposition: 'mark_non_blocking',
      }],
    })
    render(
      <FoundationBriefPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={vi.fn(async () => {})}
      />,
    )

    expect(screen.getByText('已处置 2 / 2')).toBeInTheDocument()
    expect(screen.getByText('已接受风险')).toBeInTheDocument()
    expect(screen.getByText('已交给 Architect')).toBeInTheDocument()
    expect(screen.queryByText('待你决定')).not.toBeInTheDocument()
    expect(screen.getByText(/处置说明：首卷用驻留条件/)).toBeInTheDocument()
    const selected = screen.getByRole('button', { name: '接受风险：unsupported_bridge' })
    expect(selected).toHaveAttribute('aria-pressed', 'true')
    expect(selected).toBeDisabled()
    const delegated = screen.getByRole('button', { name: '标记不阻塞：serialization_gap' })
    expect(delegated).toHaveAttribute('aria-pressed', 'true')
    expect(delegated).toBeDisabled()
    expect(screen.getByRole('button', { name: '确认 Foundation Brief' })).toBeEnabled()
  })

  it('keeps remaining pending weak links actionable while others are already disposed', () => {
    const { state } = v3BriefLifecycleState({
      weakLinkGate: 'needs_disposition',
      weakLinkCount: 2,
      dispositions: [{ weakLinkId: 'weak-v3-bridge', disposition: 'revise' }],
    })
    render(
      <FoundationBriefPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={vi.fn(async () => {})}
      />,
    )

    expect(screen.getByText('薄弱环节 · 1 项待处置')).toBeInTheDocument()
    expect(screen.getByText('待处置 1')).toBeInTheDocument()
    expect(screen.getByText('已转回改')).toBeInTheDocument()
    expect(screen.getByText('连载缺口')).toBeInTheDocument()
    const revise = screen.getByRole('button', { name: '转回改：unsupported_bridge' })
    expect(revise).toHaveAttribute('aria-pressed', 'true')
    expect(revise).toBeDisabled()
    expect(screen.getByRole('button', { name: '接受风险：serialization_gap' })).toBeEnabled()
  })

  it('shows a per-card saving state while the disposition command is in flight', async () => {
    let resolveCommand: (() => void) | undefined
    const onCommand = vi.fn(() => new Promise<void>((resolve) => {
      resolveCommand = resolve
    }))
    const { state } = v3BriefLifecycleState({ weakLinkGate: 'needs_disposition' })
    render(
      <FoundationBriefPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={onCommand}
      />,
    )

    const acceptRisk = screen.getByRole('button', { name: '接受风险：unsupported_bridge' })
    fireEvent.click(acceptRisk)

    expect(await screen.findByText('正在保存处置…')).toBeInTheDocument()
    expect(acceptRisk).toBeDisabled()
    expect(acceptRisk).toHaveTextContent('保存中…')
    expect(screen.getByRole('button', { name: '转回改：unsupported_bridge' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '标记不阻塞：unsupported_bridge' })).toBeDisabled()

    await act(async () => {
      resolveCommand?.()
    })
    await waitFor(() => expect(screen.queryByText('正在保存处置…')).not.toBeInTheDocument())
  })

  it('keeps the failure next to the card and allows retry when saving fails', async () => {
    const onCommand = vi.fn(async () => {
      throw new Error('ipc down')
    })
    const { state } = v3BriefLifecycleState({ weakLinkGate: 'needs_disposition' })
    render(
      <FoundationBriefPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={onCommand}
      />,
    )

    const acceptRisk = screen.getByRole('button', { name: '接受风险：unsupported_bridge' })
    fireEvent.click(acceptRisk)

    expect(await screen.findByRole('alert')).toHaveTextContent('处置保存失败，请重试。')
    expect(acceptRisk).toBeEnabled()
    fireEvent.click(acceptRisk)
    await waitFor(() => expect(onCommand).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('alert')).toHaveTextContent('处置保存失败，请重试。')
  })

  it('scrolls and focuses the first pending weak link from the footer gate control', () => {
    const scrollIntoView = vi.fn()
    const originalScrollIntoView = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = scrollIntoView
    try {
      const { state } = v3BriefLifecycleState({
        weakLinkGate: 'needs_disposition',
        weakLinkCount: 2,
        dispositions: [{ weakLinkId: 'weak-v3-bridge', disposition: 'revise' }],
      })
      render(
        <FoundationBriefPanel
          interview={state}
          sending={false}
          error={null}
          onCommand={vi.fn(async () => {})}
        />,
      )

      fireEvent.click(screen.getByRole('button', { name: '定位到第一个待处置的薄弱环节' }))
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      const pendingCard = screen.getByRole('button', { name: '接受风险：serialization_gap' }).closest('article')
      expect(pendingCard).not.toBeNull()
      expect(pendingCard).toHaveFocus()
    } finally {
      if (originalScrollIntoView) {
        Element.prototype.scrollIntoView = originalScrollIntoView
      } else {
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
      }
    }
  })

  it('moves focus across disposition options with arrow keys', () => {
    const { state } = v3BriefLifecycleState({ weakLinkGate: 'needs_disposition' })
    render(
      <FoundationBriefPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={vi.fn(async () => {})}
      />,
    )

    const revise = screen.getByRole('button', { name: '转回改：unsupported_bridge' })
    const acceptRisk = screen.getByRole('button', { name: '接受风险：unsupported_bridge' })
    const markNonBlocking = screen.getByRole('button', { name: '标记不阻塞：unsupported_bridge' })
    revise.focus()
    fireEvent.keyDown(revise, { key: 'ArrowRight' })
    expect(acceptRisk).toHaveFocus()
    fireEvent.keyDown(acceptRisk, { key: 'ArrowRight' })
    expect(markNonBlocking).toHaveFocus()
    fireEvent.keyDown(markNonBlocking, { key: 'ArrowRight' })
    expect(revise).toHaveFocus()
    fireEvent.keyDown(revise, { key: 'ArrowLeft' })
    expect(markNonBlocking).toHaveFocus()
  })

  it('keeps candidate, confirmed, and comparison tabs tied to their own panels and only confirms the visible candidate', async () => {
    const onCommand = vi.fn(async () => {})
    const { state, candidateRef } = v3BriefLifecycleState({ weakLinkGate: 'clear' })
    render(
      <FoundationBriefPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={onCommand}
      />,
    )

    const candidateTab = screen.getByRole('tab', { name: /新版候选/ })
    const confirmedTab = screen.getByRole('tab', { name: /已确认旧稿/ })
    const compareTab = screen.getByRole('tab', { name: '对比两版' })
    expect(document.getElementById(candidateTab.getAttribute('aria-controls') ?? '')).toBeInTheDocument()
    expect(screen.getByRole('tabpanel')).toHaveAttribute('id', candidateTab.getAttribute('aria-controls'))

    fireEvent.click(confirmedTab)
    expect(screen.getByRole('tabpanel')).toHaveAttribute('id', confirmedTab.getAttribute('aria-controls'))
    expect(screen.getByRole('button', { name: '切回新版候选以确认' })).toBeDisabled()

    fireEvent.click(compareTab)
    const comparisonPanel = screen.getByRole('tabpanel')
    expect(comparisonPanel).toHaveAttribute('id', compareTab.getAttribute('aria-controls'))
    expect(within(comparisonPanel).getByText(/brief-confirmed · r1/)).toBeInTheDocument()
    expect(within(comparisonPanel).getByText(/brief-candidate · r2/)).toBeInTheDocument()
    expect(within(comparisonPanel).getByText(/项目定义已变化/)).toBeInTheDocument()

    fireEvent.click(candidateTab)
    const confirm = screen.getByRole('button', { name: '确认 Foundation Brief' })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'confirm-brief',
      expectedBriefRef: candidateRef,
    })))
  })
})
