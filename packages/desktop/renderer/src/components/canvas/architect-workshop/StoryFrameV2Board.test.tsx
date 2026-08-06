// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { EditorView } from '@codemirror/view'
import type { StoryFrameDocumentV2, StoryFrameSemanticTarget } from '@muses/writing-contracts'
import { STORY_FRAME_CARD_ORDER } from '@muses/writing-contracts'
import {
  StoryFrameV2Board,
  findNearestSectionCanvas,
  scrollStoryFrameTargetIntoCanvas,
  type StoryFrameMarkerPresentation,
} from './StoryFrameV2Board.js'
import {
  CommentOverlayProvider,
  useOptionalCommentOverlay,
} from './CommentOverlayContext.js'
import * as localScroll from './local-scroll.js'
import type { SectionRewriteTarget } from './useSectionRewrite.js'

const originalRangeGetClientRects = Range.prototype.getClientRects

beforeEach(() => {
  if (typeof Range.prototype.getClientRects !== 'function') {
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value: () => [],
    })
  }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  if (originalRangeGetClientRects) {
    Range.prototype.getClientRects = originalRangeGetClientRects
  } else {
    delete (Range.prototype as { getClientRects?: unknown }).getClientRects
  }
})

const sampleDoc: StoryFrameDocumentV2 = {
  schemaVersion: 2,
  cards: [
    {
      id: 'theme_tone',
      theme: '成长',
      tone: '冷峻',
      emotionalPromise: '破局',
      protagonistDirection: '直面',
    },
    {
      id: 'conflict_stakes',
      coreConflict: '灭门',
      stakes: '身家',
      protagonistEntryId: 'codex:character:shen',
      opponentEntryIds: ['codex:character:wang', 'codex:character:li'],
    },
    {
      id: 'stage_layers',
      frontstage: '江湖',
      backstage: '朝堂',
    },
    {
      id: 'ending_objective',
      finalImage: '雪',
      objective: '真相公开',
    },
  ],
}

function makeV3Candidates() {
  const candidate = (id: 'A' | 'B' | 'C', index: number) => {
    const ref = `ref:${index}`
    return {
      id,
      directionTitle: ({ A: '雪夜逼近', B: '代价反噬', C: '名字先现' } as const)[id],
      text: `V3 简介 ${id}。${'主角追查旧案并承担失去记忆的代价，线索却把追杀引向更深的权力争夺。'.repeat(3)}`,
      focusOrder: [ref],
      coverage: {
        titleExplanation: { quote: `V3 书名证据 ${id}`, itemRefs: [ref] },
        crisis: { quote: `V3 危机证据 ${id}`, itemRefs: [ref] },
        cheatMechanism: { quote: `V3 机制证据 ${id}`, itemRefs: [ref] },
        hook: { quote: `V3 钩子证据 ${id}`, itemRefs: [ref] },
      },
    }
  }
  return {
    schemaVersion: 3 as const,
    worksetBinding: {
      compilerVersion: 'synopsis-workset@3.0.0',
      sourceRevisionRefs: ['book:1', 'draft:1:revision:1'],
      worksetDigest: 'sha256:v3',
    },
    candidates: [candidate('A', 0), candidate('B', 1), candidate('C', 2)] as [
      ReturnType<typeof candidate>,
      ReturnType<typeof candidate>,
      ReturnType<typeof candidate>,
    ],
  }
}

function makeV3Workset() {
  return {
    compilerVersion: 'synopsis-workset@3.0.0',
    sourceRevisionRefs: ['book:1', 'draft:1:revision:1'],
    worksetDigest: 'sha256:v3',
    items: [
      {
        ref: 'ref:0',
        kind: 'story-frame' as const,
        source: 'story-frame' as const,
        label: 'Story Frame: theme_tone',
        text: JSON.stringify({ theme: '成长', emotionalPromise: '找回主动权' }),
      },
      {
        ref: 'ref:1',
        kind: 'story-frame' as const,
        source: 'story-frame' as const,
        label: 'Story Frame: conflict_stakes',
        text: JSON.stringify({ coreConflict: '灭门旧案', stakes: '同门会死' }),
      },
      {
        ref: 'ref:2',
        kind: 'story-frame' as const,
        source: 'story-frame' as const,
        label: 'Story Frame: stage_layers',
        text: JSON.stringify({ frontstage: '查案', backstage: '朝堂夺权' }),
      },
    ].map((item, index) => ({
      ...item,
      visibility: 'public' as const,
      coverageBases: [
        'titleExplanation' as const,
        'crisis' as const,
        'cheatMechanism' as const,
        'hook' as const,
      ],
      provenance: {
        sourceRevisionRef: 'draft:1:revision:1',
        path: `story_frame.cards[${index}]`,
      },
    })),
  }
}

describe('StoryFrameV2Board', () => {
  it('shows synopsis provenance, coverage, and an explicit AI proposal decision', () => {
    const onRevise = vi.fn()
    const onAccept = vi.fn()
    const onDismiss = vi.fn()
    const onCandidateSelect = vi.fn()
    const coverage = {
      titleExplanation: '解释书名的证据',
      crisis: '危机证据',
      cheatMechanism: '金手指证据',
      hook: '钩子证据',
    }
    const candidateA = {
      id: 'A' as const,
      presentation: 'scene' as const,
      text: '提案简介',
      coverage,
    }
    render(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis="当前简介"
        bookTitle="灰烬王冠"
        synopsisSource="Architect"
        synopsisVersion={3}
        synopsisAgentValidated
        synopsisProposal={candidateA}
        synopsisCandidateSet={{
          schemaVersion: 2,
          candidates: [
            candidateA,
            {
              id: 'B',
              presentation: 'progression',
              text: '成长路径简介',
              coverage,
            },
            {
              id: 'C',
              presentation: 'reaction',
              text: '反应反差简介',
              coverage,
            },
          ],
        }}
        synopsisCandidateId="A"
        onSynopsisAiRevise={onRevise}
        onSynopsisProposalAccept={onAccept}
        onSynopsisProposalDismiss={onDismiss}
        onSynopsisCandidateSelect={onCandidateSelect}
      />,
    )

    expect(screen.getByRole('heading', { name: '作品简介' })).toBeTruthy()
    expect(screen.getByRole('region', { name: '作品简介' })).toHaveAttribute('data-mode', 'review')
    expect(screen.getByText('Architect')).toBeTruthy()
    expect(screen.getByText('v3')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'AI 简介润色提案' })).toBeTruthy()
    expect(screen.getByText('提案简介')).toBeTruthy()
    expect(document.querySelector('.sf-v2-synopsis-compare')).toBeNull()
    expect(screen.getByRole('toolbar', { name: 'AI 简介候选' })).toBeTruthy()
    const evidence = screen.getByRole('complementary', { name: '候选四要素覆盖证据' })
    expect(within(evidence).getByText('Agent 门禁 · 4/4')).toBeTruthy()
    expect(within(evidence).getByText('解释书名的证据')).toBeTruthy()
    expect(within(evidence).getByText('危机证据')).toBeTruthy()
    expect(within(evidence).getByText('金手指证据')).toBeTruthy()
    expect(within(evidence).getByText('钩子证据')).toBeTruthy()
    expect(screen.getAllByText('旧协议候选')).toHaveLength(3)
    expect(screen.queryByText('候选 A · 旧协议候选')).toBeNull()
    const legacyWarning = screen.getByLabelText('旧协议候选需重新生成后才能采用')
    expect(legacyWarning).toHaveTextContent('!')
    expect(legacyWarning).toHaveAttribute('title', '旧协议候选需重新生成后才能采用')
    fireEvent.click(screen.getByRole('tab', { name: 'B旧协议候选' }))
    fireEvent.click(screen.getByRole('button', { name: '看原文' }))
    expect(screen.getByText('当前简介')).toBeTruthy()
    expect(screen.getByRole('button', { name: '采用' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '重生成' }))
    fireEvent.click(screen.getByRole('button', { name: '放弃' }))
    expect(onRevise).toHaveBeenCalledTimes(1)
    expect(onAccept).not.toHaveBeenCalled()
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(onCandidateSelect).toHaveBeenCalledWith('B')
  })

  it('renders V3 as neutral A/B/C candidates with quote evidence and no fixed presentation taxonomy', () => {
    const onCandidateSelect = vi.fn()
    const candidate = (id: 'A' | 'B' | 'C', index: number) => {
      const ref = `ref:${index}`
      return {
        id,
        directionTitle: ({ A: '雪夜逼近', B: '代价反噬', C: '名字先现' } as const)[id],
        text: `V3 简介 ${id}。${'主角追查旧案并承担失去记忆的代价，线索却把追杀引向更深的权力争夺。'.repeat(3)}`,
        focusOrder: [ref],
        coverage: {
          titleExplanation: { quote: `V3 书名证据 ${id}`, itemRefs: [ref] },
          crisis: { quote: `V3 危机证据 ${id}`, itemRefs: [ref] },
          cheatMechanism: { quote: `V3 机制证据 ${id}`, itemRefs: [ref] },
          hook: { quote: `V3 钩子证据 ${id}`, itemRefs: [ref] },
        },
      }
    }
    const candidates = {
      schemaVersion: 3 as const,
      worksetBinding: {
        compilerVersion: 'synopsis-workset@3.0.0',
        sourceRevisionRefs: ['book:1', 'draft:1:revision:1'],
        worksetDigest: 'sha256:v3',
      },
      candidates: [candidate('A', 0), candidate('B', 1), candidate('C', 2)] as [
        ReturnType<typeof candidate>,
        ReturnType<typeof candidate>,
        ReturnType<typeof candidate>,
      ],
    }

    render(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis="当前简介"
        synopsisProposal={candidates.candidates[1]}
        synopsisCandidateSet={candidates}
        synopsisCandidateWorkset={makeV3Workset()}
        synopsisCandidateId="B"
        onSynopsisProposalAccept={() => {}}
        onSynopsisCandidateSelect={onCandidateSelect}
      />,
    )

    expect(screen.queryByText('候选 B · 代价反噬')).toBeNull()
    expect(screen.queryByText('事件切入')).toBeNull()
    expect(screen.queryByText('成长路径')).toBeNull()
    expect(screen.queryByText('反应反差')).toBeNull()
    expect(screen.getByRole('tab', { name: /^A/ })).toHaveTextContent('雪夜逼近')
    expect(screen.getByRole('tab', { name: /^B/ })).toHaveTextContent('代价反噬')
    expect(screen.getByRole('tab', { name: /^C/ })).toHaveTextContent('名字先现')
    const evidence = screen.getByRole('complementary', { name: '候选四要素覆盖证据' })
    expect(within(evidence).getByText('V3 书名证据 B')).toBeTruthy()
    expect(within(evidence).getByText('V3 危机证据 B')).toBeTruthy()
    expect(within(evidence).getByText('V3 机制证据 B')).toBeTruthy()
    expect(within(evidence).getByText('V3 钩子证据 B')).toBeTruthy()
    expect(evidence.textContent).not.toContain('ref:')
    expect(within(evidence).getAllByText('1 项来源证据')).toHaveLength(4)
    fireEvent.click(within(evidence).getAllByText('1 项来源证据')[0]!)
    expect(within(evidence).getAllByText('灭门旧案 · 同门会死')).not.toHaveLength(0)

    fireEvent.click(screen.getByRole('tab', { name: /^C/ }))
    expect(onCandidateSelect).toHaveBeenCalledWith('C')
  })

  it('keeps stale V3 candidates visible, blocks acceptance, and regenerates from the existing review toolbar', () => {
    const candidates = makeV3Candidates()
    const onRegenerate = vi.fn()
    render(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis="当前简介"
        synopsisProposal={candidates.candidates[0]}
        synopsisCandidateSet={candidates}
        synopsisCandidateWorkset={makeV3Workset()}
        synopsisCandidateId="A"
        synopsisCandidateStale
        onSynopsisProposalAccept={() => {}}
        onSynopsisAiRevise={onRegenerate}
      />,
    )

    expect(screen.getByText(/旧候选已过期/)).toBeTruthy()
    expect(screen.getByText(candidates.candidates[0].text)).toBeTruthy()
    expect(screen.getByRole('button', { name: '采用' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '重生成' }))
    expect(onRegenerate).toHaveBeenCalledTimes(1)
  })

  it('blocks candidate acceptance and duplicate regeneration while Synopsis AI is busy', () => {
    const candidates = makeV3Candidates()
    render(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis="当前简介"
        synopsisProposal={candidates.candidates[0]}
        synopsisCandidateSet={candidates}
        synopsisCandidateId="A"
        synopsisAiBusy
        onSynopsisAiRevise={() => {}}
        onSynopsisProposalAccept={() => {}}
      />,
    )

    expect(screen.getByRole('button', { name: '采用' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'AI 生成中…' })).toBeNull()
    expect(screen.getByRole('button', { name: '重生成' })).toBeDisabled()
  })

  it('shows V3 length state and enforces only the 80–320 hard boundary', () => {
    const candidates = makeV3Candidates()
    candidates.candidates[0] = {
      ...candidates.candidates[0],
      text: '甲'.repeat(150),
    }
    const view = render(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis="当前简介"
        synopsisProposal={candidates.candidates[0]}
        synopsisCandidateSet={candidates}
        synopsisCandidateId="A"
        onSynopsisProposalAccept={() => {}}
      />,
    )

    expect(screen.getByText('150 字 · 140–240 理想区间')).toBeTruthy()
    expect(screen.getByRole('button', { name: '采用' })).toBeEnabled()

    const tooLong = makeV3Candidates()
    tooLong.candidates[0] = { ...tooLong.candidates[0], text: '乙'.repeat(321) }
    view.rerender(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis="当前简介"
        synopsisProposal={tooLong.candidates[0]}
        synopsisCandidateSet={tooLong}
        synopsisCandidateId="A"
        onSynopsisProposalAccept={() => {}}
      />,
    )
    expect(screen.getByText('321 字 · 80–320 硬边界')).toBeTruthy()
    expect(screen.getByRole('button', { name: '采用' })).toBeDisabled()
  })

  it('renders actionable preflight bases and returns to Architect structure', () => {
    const onFix = vi.fn()
    render(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis="当前简介"
        synopsisAiError="生成前缺少依据：机制 / 外挂、追读钩子。"
        synopsisPreflightMissingBases={['cheatMechanism', 'hook']}
        onSynopsisPreflightFix={onFix}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '金手指' }))
    fireEvent.click(screen.getByRole('button', { name: '返回 Architect 补充结构' }))
    expect(onFix).toHaveBeenNthCalledWith(1, 'cheatMechanism')
    expect(onFix).toHaveBeenNthCalledWith(2)
  })

  it('offers AI generation instead of revision when a compatible V2 draft has no synopsis', () => {
    const onGenerate = vi.fn()
    render(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis=""
        readOnly
        onSynopsisAiRevise={onGenerate}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'AI 生成' }))
    expect(onGenerate).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/尚无简介/)).toBeTruthy()
    expect(
      screen.getByRole('region', { name: '作品简介' }).getAttribute('data-empty'),
    ).toBe('true')
    expect(screen.getAllByText('00')).toHaveLength(2)
  })

  it('replaces empty synopsis guidance with a loading mockup while generating', () => {
    render(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis=""
        synopsisAiBusy
        onSynopsisAiRevise={() => {}}
      />,
    )

    const synopsis = screen.getByRole('region', { name: '作品简介' })
    expect(synopsis).toHaveAttribute('data-empty', 'false')
    expect(synopsis).toHaveAttribute('data-loading', 'true')
    expect(screen.getByRole('status', { name: '正在生成作品简介' })).toBeTruthy()
    expect(synopsis.querySelectorAll('.sf-v2-synopsis-skeleton > span')).toHaveLength(5)
    expect(screen.queryByText(/尚无简介/)).toBeNull()
    expect(screen.queryByText(/建议补充/)).toBeNull()
    expect(screen.getByText('等待候选生成后校验')).toBeTruthy()
  })

  it('replaces the current synopsis with the same loading mockup while AI regeneration is running', () => {
    render(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis="当前简介保留显示"
        synopsisVersion={2}
        synopsisAiBusy
        readOnly
        onSynopsisAiRevise={() => {}}
      />,
    )

    expect(screen.queryByText('当前简介保留显示')).toBeNull()
    expect(screen.getByRole('status', { name: '正在生成作品简介' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'AI 再生成中…' })).toBeDisabled()
  })

  it('restores the working editor after a failed attempt without retaining old candidates', () => {
    const onRetry = vi.fn()
    render(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis="旧简介仍然可见"
        synopsisEditing
        synopsisAiError="简介生成失败，设定稿已保留。请重试。"
        onSynopsisAiRevise={onRetry}
      />,
    )

    expect(screen.queryByRole('region', { name: 'AI 简介润色提案' })).toBeNull()
    expect(document.querySelector('.sf-v2-synopsis-editor .cm-editor')).toBeTruthy()
    expect(screen.getAllByRole('alert').some((alert) =>
      alert.textContent?.includes('设定稿已保留')
    )).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'AI 生成' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('disables the Synopsis retry while its retry-only request is running', () => {
    render(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis=""
        synopsisAiBusy
        synopsisAiError="简介生成失败，设定稿已保留。请重试。"
        onSynopsisAiRevise={() => {}}
        onSynopsisAiRetry={() => {}}
      />,
    )

    expect(screen.getByRole('button', { name: 'AI 生成中…' })).toBeDisabled()
    expect(screen.getByRole('status', { name: '正在生成作品简介' })).toBeTruthy()
  })

  it('has no independent edit entry and only shows the Synopsis editor inside Section Edit', () => {
    const onSynopsisChange = vi.fn()
    const { rerender } = render(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis="当前简介"
        readOnly
        onSynopsisChange={onSynopsisChange}
      />,
    )

    const synopsis = screen.getByRole('region', { name: '作品简介' })
    expect(synopsis).toHaveAttribute('data-mode', 'view')
    expect(synopsis.querySelector(':scope > .sf-v2-synopsis-copy')).toBeTruthy()
    expect(screen.queryByRole('textbox', { name: '作品简介正文' })).toBeNull()
    expect(screen.queryByRole('button', { name: '编辑简介' })).toBeNull()

    rerender(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis="当前简介"
        readOnly
        synopsisEditing
        onSynopsisChange={onSynopsisChange}
      />,
    )

    expect(screen.getByRole('region', { name: '作品简介' })).toHaveAttribute('data-mode', 'edit')
    expect(document.querySelector('.sf-v2-synopsis-editor .cm-editor')).toBeTruthy()
    expect(screen.getByTestId('sf-value-theme_tone-theme')).toBeTruthy()
  })

  it('keeps the synopsis selection visibly parked while the Attach menu has focus', async () => {
    const { container } = render(
      <StoryFrameV2Board
        document={sampleDoc}
        synopsis="当前简介仍需保持高亮"
        synopsisEditing
        bookId="book-1"
        draftIndex={1}
        onSynopsisChange={vi.fn()}
      />,
    )

    const content = container.querySelector(
      '.sf-v2-synopsis-editor .cm-content',
    ) as HTMLElement
    const view = EditorView.findFromDOM(content)
    expect(view).toBeTruthy()

    act(() => {
      view!.dispatch({ selection: { anchor: 0, head: 4 } })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Prompt' }))

    await waitFor(() => {
      expect(container.querySelector('.cm-ed-region.cm-ed-selection')).toBeTruthy()
    })

    fireEvent.click(screen.getByLabelText('添加上下文及选择模型'))
    expect(screen.getByLabelText('搜索模型')).toBeInTheDocument()
    expect(container.querySelector('.cm-ed-region.cm-ed-selection')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Prompt' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Prompt panel' })).toBeNull()
      expect(view!.hasFocus).toBe(true)
    })
    expect(view!.state.selection.main.from).toBe(0)
    expect(view!.state.selection.main.to).toBe(4)
    expect(container.querySelector('.cm-ed-region.cm-ed-selection')).toBeTruthy()
  })

  it('hosts the shared cover, reveal, and settled redaction on the exact semantic field', () => {
    vi.useFakeTimers()
    const onToggleView = vi.fn()
    const rewriteTarget: SectionRewriteTarget = {
      slot: {
        issueId: 'story-theme-rewrite',
        sessionId: 'story-theme-session',
        streamId: 'story-theme-session',
        section: 'storyFrame',
        phase: 'streaming',
        terminalStatus: null,
        changes: [],
        view: 'new',
        charCount: 8,
        candidate: 'ignored aggregate',
        originalText: 'ignored aggregate',
        anchor: { matchQuality: 'none' },
        anchorResolved: true,
      },
      onToggleView,
      onAccept: vi.fn(),
      onRestore: vi.fn(),
      onStop: vi.fn(),
      onRetry: vi.fn(),
    }
    const presentation = {
      target: {
        section: 'story_frame' as const,
        cardId: 'theme_tone' as const,
        field: 'theme' as const,
      },
      originalText: '成长',
      candidateText: '断裂中成长',
      rewriteTarget,
    }
    const { rerender } = render(
      <StoryFrameV2Board
        document={sampleDoc}
        readOnly
        rewritePresentation={presentation}
      />,
    )

    const board = screen.getByTestId('story-frame-v2-board')
    const themeField = screen.getByTestId('sf-field-theme_tone-theme')
    const themeValue = screen.getByTestId('sf-value-theme_tone-theme')
    expect(board).toHaveAttribute('data-rewrite-active', 'true')
    expect(themeField).toHaveAttribute('data-rewrite-active', 'true')
    expect(themeField).toHaveClass('sf-v2-field-rewrite')
    expect(themeValue.querySelector('.rx-host .rx-bar .rx-ghost')).toHaveTextContent('成长')
    expect(screen.getByTestId('sf-field-theme_tone-tone')).toHaveAttribute(
      'data-rewrite-active',
      'false',
    )

    act(() => {
      vi.advanceTimersByTime(45)
    })
    expect(themeValue.querySelector('.rx-cursor')).not.toBeNull()
    expect(themeValue.querySelector('.rx-bar')?.textContent).toContain('断')

    rerender(
      <StoryFrameV2Board
        document={sampleDoc}
        readOnly
        rewritePresentation={{
          ...presentation,
          rewriteTarget: {
            ...rewriteTarget,
            slot: {
              ...rewriteTarget.slot,
              phase: 'done',
              terminalStatus: 'complete',
            },
          },
        }}
      />,
    )
    const settled = themeValue.querySelector<HTMLElement>('.rx-trace')
    expect(settled).toHaveTextContent('断裂中成长')
    fireEvent.click(settled!)
    expect(onToggleView).toHaveBeenCalledTimes(1)
  })

  it('renders synopsis as section 00 before the four fixed Story Frame cards', () => {
    render(<StoryFrameV2Board document={sampleDoc} onChange={() => {}} />)

    const board = screen.getByTestId('story-frame-v2-board')
    const synopsisSection = screen.getByTestId('sf-section-synopsis')
    const cards = within(board).getAllByTestId(/^sf-card-/)
    expect(cards).toHaveLength(4)
    expect(cards.map((el) => el.getAttribute('data-card-id'))).toEqual([
      ...STORY_FRAME_CARD_ORDER,
    ])
    expect(board.querySelector('.sf-v2-cards')?.firstElementChild).toBe(
      synopsisSection,
    )
    expect(synopsisSection).toHaveAttribute('data-sf-section-id', 'synopsis')

    // One five-section track in a two-section locator window; no detached strip.
    expect(screen.queryByTestId('sf-v2-progress')).toBeNull()
    const rail = screen.getByTestId('sf-v2-locator-rail')
    expect(within(rail).getAllByTestId(/^sf-rail-group-/)).toHaveLength(5)
    expect(within(rail).getAllByRole('button')).toHaveLength(5)
    expect(within(rail).queryByTestId(/^sf-rail-field-/)).toBeNull()
    expect(rail).toHaveAttribute('data-window-start', '0')
    expect(within(rail).getByTestId('sf-rail-card-synopsis')).toHaveAttribute(
      'data-active',
      'true',
    )
    expect(rail.querySelector('.sf-v2-rail-viewport')).toBeInTheDocument()
    expect(rail.querySelector('.sf-v2-rail-track')).toBeInTheDocument()
  })

  it('renders the approved V2 reading-board hierarchy instead of a generic form shell', () => {
    render(<StoryFrameV2Board document={sampleDoc} onChange={() => {}} readOnly />)

    const board = screen.getByTestId('story-frame-v2-board')
    expect(within(board).queryByRole('heading', { name: '故事骨架' })).toBeNull()
    expect(within(board).queryByText('阅读态')).toBeNull()

    expect(within(board).getByRole('heading', { name: '主题与情绪承诺' })).toBeInTheDocument()
    expect(within(board).getByRole('heading', { name: '核心冲突与代价' })).toBeInTheDocument()
    expect(within(board).getByRole('heading', { name: '前台 / 后台暗线' })).toBeInTheDocument()
    expect(within(board).getByRole('heading', { name: '终局与可验证目标' })).toBeInTheDocument()

    // Canonical links remain compact metadata, never a disabled black input.
    expect(screen.getByTestId('sf-entry-id-conflict_stakes-protagonistEntryId')).toHaveClass(
      'sf-v2-entry-id-pill',
    )
  })

  it('uses Variant C as a shared 02—03 causal cluster with one bridging companion', () => {
    render(<StoryFrameV2Board document={sampleDoc} onChange={() => {}} readOnly />)

    const layout = screen.getByTestId('sf-conflict-layout')
    const main = screen.getByTestId('sf-conflict-main')
    const companion = screen.getByTestId('sf-conflict-stakes-companion')
    const links = screen.getByTestId('sf-conflict-links')

    expect(layout).toHaveAttribute('data-layout', 'variant-c')
    expect(layout).toHaveAttribute('data-section-bridge', '02-03')
    expect(within(layout).getByTestId('sf-card-stage_layers')).toBeInTheDocument()
    expect(within(companion).getByText('Canonical Links')).toBeInTheDocument()
    expect(within(companion).getByText('3 Entries')).toBeInTheDocument()
    expect(within(companion).getByText('代价 / Stakes')).toBeInTheDocument()
    expect(within(companion).getByText('Section 02—03')).toBeInTheDocument()
    expect(within(main).getByTestId('sf-field-conflict_stakes-coreConflict')).toBeInTheDocument()
    expect(within(links).getByTestId('sf-field-conflict_stakes-protagonistEntryId')).toBeInTheDocument()
    expect(within(links).getByTestId('sf-field-conflict_stakes-opponentEntryIds')).toBeInTheDocument()
    expect(within(main).queryByTestId('sf-field-conflict_stakes-stakes')).toBeNull()
    expect(within(companion).getByTestId('sf-field-conflict_stakes-stakes')).toBeInTheDocument()
    expect(within(companion).queryByTestId('sf-field-conflict_stakes-coreConflict')).toBeNull()
    expect(within(companion).getByTestId('sf-field-conflict_stakes-protagonistEntryId')).toBeInTheDocument()
    expect(within(companion).getByTestId('sf-field-conflict_stakes-opponentEntryIds')).toBeInTheDocument()
    expect(screen.getAllByTestId('sf-value-conflict_stakes-stakes')).toHaveLength(1)
  })

  it('keeps Variant C field placement and the canonical stakes input in edit mode', () => {
    const onChange = vi.fn()
    render(<StoryFrameV2Board document={sampleDoc} onChange={onChange} />)

    const main = screen.getByTestId('sf-conflict-main')
    const companion = screen.getByTestId('sf-conflict-stakes-companion')
    expect(within(main).getByTestId('sf-input-conflict_stakes-coreConflict')).toBeInTheDocument()
    expect(within(companion).getByTestId('sf-input-conflict_stakes-stakes')).toBeInTheDocument()

    fireEvent.change(within(companion).getByTestId('sf-input-conflict_stakes-stakes'), {
      target: { value: '新的单一赌注文本' },
    })
    const next = onChange.mock.calls.at(-1)![0] as StoryFrameDocumentV2
    const conflict = next.cards.find((card) => card.id === 'conflict_stakes')
    expect(conflict && 'stakes' in conflict && conflict.stakes).toBe('新的单一赌注文本')
  })

  it('edits fields and emits updated document + semantic focus target', () => {
    const onChange = vi.fn()
    const onFieldFocus = vi.fn()
    render(
      <StoryFrameV2Board
        document={sampleDoc}
        onChange={onChange}
        onFieldFocus={onFieldFocus}
      />,
    )

    const themeInput = screen.getByTestId('sf-input-theme_tone-theme')
    fireEvent.focus(themeInput)
    expect(onFieldFocus).toHaveBeenCalled()
    const target = onFieldFocus.mock.calls[0]![0] as StoryFrameSemanticTarget
    expect(target).toEqual({
      section: 'story_frame',
      cardId: 'theme_tone',
      field: 'theme',
    })

    fireEvent.change(themeInput, { target: { value: '新主题' } })
    expect(onChange).toHaveBeenCalled()
    const next = onChange.mock.calls[0]![0] as StoryFrameDocumentV2
    expect(next.schemaVersion).toBe(2)
    expect(next.cards[0]).toMatchObject({ id: 'theme_tone', theme: '新主题' })
    // other cards preserved
    expect(next.cards[1]!.id).toBe('conflict_stakes')
    expect(next.cards[2]!.id).toBe('stage_layers')
    expect(next.cards[3]!.id).toBe('ending_objective')
  })

  it('supports opponentEntryIds list editing', () => {
    const onChange = vi.fn()
    render(<StoryFrameV2Board document={sampleDoc} onChange={onChange} />)

    fireEvent.change(screen.getByTestId('sf-opponent-0'), {
      target: { value: 'codex:character:new-opp' },
    })
    expect(onChange).toHaveBeenCalled()
    const next = onChange.mock.calls.at(-1)![0] as StoryFrameDocumentV2
    const conflict = next.cards.find((c) => c.id === 'conflict_stakes')
    expect(conflict && 'opponentEntryIds' in conflict && conflict.opponentEntryIds[0]).toBe(
      'codex:character:new-opp',
    )

    fireEvent.click(screen.getByTestId('sf-opponent-add'))
    const afterAdd = onChange.mock.calls.at(-1)![0] as StoryFrameDocumentV2
    const conflict2 = afterAdd.cards.find((c) => c.id === 'conflict_stakes')
    expect(
      conflict2 && 'opponentEntryIds' in conflict2 && conflict2.opponentEntryIds,
    ).toHaveLength(3)
  })

  it('enforces no nested scrolling contract (overflow visible, no snap, natural height)', () => {
    const { container } = render(
      <StoryFrameV2Board document={sampleDoc} onChange={() => {}} />,
    )
    const board = screen.getByTestId('story-frame-v2-board')
    expect(board).toHaveAttribute('data-scroll-contract', 'none')
    expect(board.className).toContain('sf-v2-board')

    // Contract markers in CSS module source: classes must not set scrollport
    const styleEl = container.ownerDocument.querySelector('style, link')
    void styleEl
    // Structural: no overflow:auto/scroll classes on board or cards
    const cards = container.querySelectorAll('.sf-v2-card, .sf-v2-cards, .sf-v2-board')
    for (const el of cards) {
      const style = (el as HTMLElement).style
      expect(style.overflow).not.toBe('auto')
      expect(style.overflow).not.toBe('scroll')
      expect(style.overflowY).not.toBe('auto')
      expect(style.overflowY).not.toBe('scroll')
      expect(style.scrollSnapType).not.toBe('y mandatory')
    }
  })

  it('supports partial document with empty missing cards/fields and never fires onChange', () => {
    const onChange = vi.fn()
    const partial = {
      schemaVersion: 2 as const,
      incomplete: true as const,
      cards: [
        {
          id: 'theme_tone' as const,
          theme: '半成主题',
        },
      ],
    }
    render(<StoryFrameV2Board document={partial} onChange={onChange} />)

    const board = screen.getByTestId('story-frame-v2-board')
    expect(board).toHaveAttribute('data-partial', 'true')
    expect(board).toHaveAttribute('data-readonly', 'true')

    // All four cards still present
    expect(screen.getAllByTestId(/^sf-card-/)).toHaveLength(4)
    // Partial drafts read as content instead of disabled black form controls.
    expect(screen.getByTestId('sf-value-theme_tone-theme')).toHaveTextContent('半成主题')
    expect(screen.getByTestId('sf-value-theme_tone-tone')).toHaveTextContent('未填写')
    expect(screen.getByTestId('sf-value-stage_layers-frontstage')).toHaveTextContent(
      '未填写',
    )
    expect(screen.queryByTestId('sf-input-theme_tone-theme')).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('readOnly / disabled show natural prose and never expose mutable controls', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <StoryFrameV2Board document={sampleDoc} onChange={onChange} readOnly />,
    )
    expect(screen.getByTestId('story-frame-v2-board')).toHaveAttribute(
      'data-readonly',
      'true',
    )
    expect(screen.getByTestId('sf-value-theme_tone-theme')).toHaveTextContent('成长')
    expect(screen.queryByTestId('sf-input-theme_tone-theme')).not.toBeInTheDocument()
    expect(screen.queryByTestId('sf-opponent-add')).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()

    rerender(
      <StoryFrameV2Board document={sampleDoc} onChange={onChange} disabled />,
    )
    expect(screen.getByTestId('sf-value-theme_tone-theme')).toHaveTextContent('成长')
    expect(screen.queryByTestId('sf-input-theme_tone-theme')).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('renders canonical Codex references as pills in locked Story Frames', () => {
    render(<StoryFrameV2Board document={sampleDoc} onChange={() => {}} readOnly />)

    const protagonist = screen.getByTestId(
      'sf-entry-id-conflict_stakes-protagonistEntryId',
    )
    expect(protagonist).toHaveClass('sf-v2-entry-id-pill')
    expect(protagonist).toHaveTextContent('codex:character:shen')

    const opponents = screen.getByTestId('sf-opponent-entry-id-list')
    expect(opponents).toHaveClass('sf-v2-entry-id-list')
    expect(screen.getByTestId('sf-opponent-entry-id-0')).toHaveTextContent(
      'codex:character:wang',
    )
    expect(screen.getByTestId('sf-opponent-entry-id-1')).toHaveTextContent(
      'codex:character:li',
    )
  })

  it('compact section rail scrolls nearest .aw-section-canvas (no nested board scroll)', () => {
    const centerSpy = vi
      .spyOn(localScroll, 'centerElementLocally')
      .mockImplementation(() => {})

    const { container } = render(
      <div className="aw-section-canvas" data-testid="mock-section-canvas">
        <StoryFrameV2Board document={sampleDoc} onChange={() => {}} />
      </div>,
    )

    const canvas = screen.getByTestId('mock-section-canvas')
    const field = screen.getByTestId('sf-field-ending_objective-objective')
    expect(findNearestSectionCanvas(field)).toBe(canvas)

    fireEvent.click(screen.getByTestId('sf-rail-card-stage_layers'))
    expect(centerSpy).not.toHaveBeenCalled()
    expect(screen.getByTestId('sf-rail-card-stage_layers')).toHaveAttribute(
      'data-active',
      'true',
    )
    expect(screen.getByTestId('sf-v2-locator-rail')).toHaveAttribute(
      'data-window-start',
      '3',
    )

    // Board itself has no overflow scrollport
    const board = screen.getByTestId('story-frame-v2-board')
    expect(board).toHaveAttribute('data-scroll-contract', 'none')
    const rail = screen.getByTestId('sf-v2-locator-rail')
    expect((rail as HTMLElement).style.overflow).not.toBe('auto')
    expect((rail as HTMLElement).style.overflowY).not.toBe('scroll')

    // direct helper uses same owner
    centerSpy.mockClear()
    scrollStoryFrameTargetIntoCanvas(field)
    expect(centerSpy).toHaveBeenCalledWith(canvas, field, 'vertical')

    void container
    centerSpy.mockRestore()
  })

  it('section rail changes the active coordinate without pretending to be a field outline', () => {
    const onFieldFocus = vi.fn()
    render(
      <div className="aw-section-canvas">
        <StoryFrameV2Board
          document={sampleDoc}
          onChange={() => {}}
          onFieldFocus={onFieldFocus}
        />
      </div>,
    )
    fireEvent.click(screen.getByTestId('sf-rail-card-conflict_stakes'))
    expect(screen.getByTestId('sf-rail-card-conflict_stakes')).toHaveAttribute(
      'aria-current',
      'step',
    )
    expect(onFieldFocus).not.toHaveBeenCalled()
  })

  it('dual boards: label htmlFor and aria-labelledby resolve only inside own board', () => {
    render(
      <>
        <div className="aw-section-canvas" data-testid="idref-canvas-a">
          <StoryFrameV2Board document={sampleDoc} onChange={() => {}} />
        </div>
        <div className="aw-section-canvas" data-testid="idref-canvas-b">
          <StoryFrameV2Board document={sampleDoc} onChange={() => {}} />
        </div>
      </>,
    )

    const boards = screen.getAllByTestId('story-frame-v2-board')
    expect(boards).toHaveLength(2)
    const [boardA, boardB] = boards as [HTMLElement, HTMLElement]

    // Every label[for] (including opponentEntryIds) resolves to exactly one
    // labelable control inside the same board, never the sibling.
    const assertAllLabelIdrefs = (board: HTMLElement, other: HTMLElement) => {
      const labels = board.querySelectorAll('label[for]')
      expect(labels.length).toBeGreaterThan(0)
      for (const label of labels) {
        const htmlFor = label.getAttribute('for')
        expect(htmlFor).toBeTruthy()
        const matchesInBoard = board.querySelectorAll(`#${CSS.escape(htmlFor!)}`)
        expect(matchesInBoard.length).toBe(1)
        expect(other.querySelector(`#${CSS.escape(htmlFor!)}`)).toBeNull()
        // document-level uniqueness for this id
        expect(document.querySelectorAll(`#${CSS.escape(htmlFor!)}`).length).toBe(1)
      }
    }
    assertAllLabelIdrefs(boardA, boardB)
    assertAllLabelIdrefs(boardB, boardA)

    // Explicit opponentEntryIds coverage (was missing previously)
    const oppLabelA = within(boardA).getByText('对手', { selector: 'label' })
    const oppForA = oppLabelA.getAttribute('for')!
    expect(within(boardA).getByTestId('sf-opponent-0')).toHaveAttribute('id', oppForA)
    expect(document.getElementById(oppForA)).toBe(
      within(boardA).getByTestId('sf-opponent-0'),
    )

    const synopsisA = within(boardA).getByTestId('sf-section-synopsis')
    const synopsisB = within(boardB).getByTestId('sf-section-synopsis')
    const synopsisLabelA = synopsisA.getAttribute('aria-labelledby')
    const synopsisLabelB = synopsisB.getAttribute('aria-labelledby')
    expect(synopsisLabelA).toBeTruthy()
    expect(synopsisLabelB).toBeTruthy()
    expect(synopsisLabelA).not.toBe(synopsisLabelB)
    expect(boardA.querySelector(`#${CSS.escape(synopsisLabelA!)}`)).not.toBeNull()
    expect(boardB.querySelector(`#${CSS.escape(synopsisLabelB!)}`)).not.toBeNull()

    // Card titles / aria-labelledby also instance-scoped
    for (const cardId of STORY_FRAME_CARD_ORDER) {
      const sectionA = within(boardA).getByTestId(`sf-card-${cardId}`)
      const sectionB = within(boardB).getByTestId(`sf-card-${cardId}`)
      const labelledByA = sectionA.getAttribute('aria-labelledby')
      const labelledByB = sectionB.getAttribute('aria-labelledby')
      expect(labelledByA).toBeTruthy()
      expect(labelledByB).toBeTruthy()
      expect(labelledByA).not.toBe(labelledByB)
      expect(boardA.querySelector(`#${CSS.escape(labelledByA!)}`)).not.toBeNull()
      expect(boardB.querySelector(`#${CSS.escape(labelledByA!)}`)).toBeNull()
      expect(boardB.querySelector(`#${CSS.escape(labelledByB!)}`)).not.toBeNull()
      expect(boardA.querySelector(`#${CSS.escape(labelledByB!)}`)).toBeNull()
    }

    // data-testid remains stable (same across boards)
    expect(within(boardA).getByTestId('sf-input-theme_tone-theme')).toBeInTheDocument()
    expect(within(boardB).getByTestId('sf-input-theme_tone-theme')).toBeInTheDocument()
  })

  it('single board: every field label IDREF including empty opponentEntryIds resolves', () => {
    const emptyOpps: StoryFrameDocumentV2 = {
      ...sampleDoc,
      cards: [
        sampleDoc.cards[0]!,
        {
          id: 'conflict_stakes',
          coreConflict: 'x',
          stakes: 'y',
          protagonistEntryId: 'codex:character:shen',
          opponentEntryIds: [],
        },
        sampleDoc.cards[2]!,
        sampleDoc.cards[3]!,
      ],
    }
    render(<StoryFrameV2Board document={emptyOpps} onChange={() => {}} />)
    const board = screen.getByTestId('story-frame-v2-board')
    for (const label of board.querySelectorAll('label[for]')) {
      const htmlFor = label.getAttribute('for')!
      expect(board.querySelectorAll(`#${CSS.escape(htmlFor)}`).length).toBe(1)
      expect(document.getElementById(htmlFor)).not.toBeNull()
    }
    // empty opponents: label targets add button
    const oppLabel = within(board).getByText('对手', { selector: 'label' })
    expect(within(board).getByTestId('sf-opponent-add')).toHaveAttribute(
      'id',
      oppLabel.getAttribute('for')!,
    )
  })

  it('dual boards: a section-coordinate click activates only its own rail', () => {
    render(
      <>
        <div className="aw-section-canvas" data-testid="canvas-a">
          <StoryFrameV2Board document={sampleDoc} onChange={() => {}} />
        </div>
        <div className="aw-section-canvas" data-testid="canvas-b">
          <StoryFrameV2Board document={sampleDoc} onChange={() => {}} />
        </div>
      </>,
    )

    const boards = screen.getAllByTestId('story-frame-v2-board')
    expect(boards).toHaveLength(2)

    // Click a compact section coordinate on board B only
    const railB = within(boards[1]!).getByTestId(
      'sf-rail-card-ending_objective',
    )
    fireEvent.click(railB)

    expect(railB).toHaveAttribute('data-active', 'true')
    expect(
      within(boards[0]!).getByTestId('sf-rail-card-ending_objective'),
    ).toHaveAttribute('data-active', 'false')

    fireEvent.click(within(boards[0]!).getByTestId('sf-rail-card-stage_layers'))
    expect(
      within(boards[0]!).getByTestId('sf-rail-card-stage_layers'),
    ).toHaveAttribute('data-active', 'true')
    expect(railB).toHaveAttribute('data-active', 'true')
  })

  it('focusRequest scrolls root-scoped and marks active field; repeated nonce re-fires', async () => {
    const centerSpy = vi
      .spyOn(localScroll, 'centerElementLocally')
      .mockImplementation(() => {})
    const onFieldFocus = vi.fn()
    const target: StoryFrameSemanticTarget = {
      section: 'story_frame',
      cardId: 'ending_objective',
      field: 'objective',
    }

    const { rerender } = render(
      <div className="aw-section-canvas" data-testid="focus-canvas">
        <StoryFrameV2Board
          document={sampleDoc}
          onChange={() => {}}
          onFieldFocus={onFieldFocus}
          focusRequest={{ target, nonce: 1 }}
        />
      </div>,
    )

    // allow rAF in useEffect
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    await new Promise((r) => requestAnimationFrame(() => r(null)))

    const field = screen.getByTestId('sf-field-ending_objective-objective')
    expect(field).toHaveAttribute('data-active', 'true')
    expect(screen.getByTestId('story-frame-v2-board')).toHaveAttribute(
      'data-active-field',
      'ending_objective:objective',
    )
    expect(centerSpy).toHaveBeenCalled()
    expect(centerSpy.mock.calls.at(-1)![0]).toBe(screen.getByTestId('focus-canvas'))
    expect(centerSpy.mock.calls.at(-1)![1]).toBe(field)
    expect(onFieldFocus).toHaveBeenCalledWith(target)

    // same nonce — no re-fire
    const callsAfterFirst = centerSpy.mock.calls.length
    rerender(
      <div className="aw-section-canvas" data-testid="focus-canvas">
        <StoryFrameV2Board
          document={sampleDoc}
          onChange={() => {}}
          onFieldFocus={onFieldFocus}
          focusRequest={{ target, nonce: 1 }}
        />
      </div>,
    )
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    expect(centerSpy.mock.calls.length).toBe(callsAfterFirst)

    // new nonce — re-scroll even same target
    rerender(
      <div className="aw-section-canvas" data-testid="focus-canvas">
        <StoryFrameV2Board
          document={sampleDoc}
          onChange={() => {}}
          onFieldFocus={onFieldFocus}
          focusRequest={{ target, nonce: 2 }}
        />
      </div>,
    )
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    expect(centerSpy.mock.calls.length).toBeGreaterThan(callsAfterFirst)

    centerSpy.mockRestore()
  })

  it('releases the external active-field stroke when focusRequest clears', async () => {
    const target: StoryFrameSemanticTarget = {
      section: 'story_frame',
      cardId: 'theme_tone',
      field: 'theme',
    }
    const { rerender } = render(
      <div className="aw-section-canvas">
        <StoryFrameV2Board
          document={sampleDoc}
          onChange={() => {}}
          focusRequest={{ target, nonce: 1 }}
        />
      </div>,
    )

    await new Promise((r) => requestAnimationFrame(() => r(null)))
    await new Promise((r) => requestAnimationFrame(() => r(null)))

    const field = screen.getByTestId('sf-field-theme_tone-theme')
    const board = screen.getByTestId('story-frame-v2-board')
    expect(field).toHaveClass('sf-v2-field-active')
    expect(field).toHaveAttribute('data-active', 'true')

    rerender(
      <div className="aw-section-canvas">
        <StoryFrameV2Board
          document={sampleDoc}
          onChange={() => {}}
          focusRequest={null}
        />
      </div>,
    )

    await waitFor(() => {
      expect(field).not.toHaveClass('sf-v2-field-active')
      expect(field).toHaveAttribute('data-active', 'false')
      expect(board).toHaveAttribute('data-active-field', '')
    })
  })

  it('focusRequest on board B only activates/scrolls board B (two-board isolation)', async () => {
    const centerSpy = vi
      .spyOn(localScroll, 'centerElementLocally')
      .mockImplementation(() => {})
    const target: StoryFrameSemanticTarget = {
      section: 'story_frame',
      cardId: 'theme_tone',
      field: 'tone',
    }

    render(
      <>
        <div className="aw-section-canvas" data-testid="fr-canvas-a">
          <StoryFrameV2Board document={sampleDoc} onChange={() => {}} />
        </div>
        <div className="aw-section-canvas" data-testid="fr-canvas-b">
          <StoryFrameV2Board
            document={sampleDoc}
            onChange={() => {}}
            focusRequest={{ target, nonce: 7 }}
          />
        </div>
      </>,
    )

    await new Promise((r) => requestAnimationFrame(() => r(null)))
    await new Promise((r) => requestAnimationFrame(() => r(null)))

    const boards = screen.getAllByTestId('story-frame-v2-board')
    expect(within(boards[0]!).getByTestId('sf-field-theme_tone-tone')).toHaveAttribute(
      'data-active',
      'false',
    )
    expect(within(boards[1]!).getByTestId('sf-field-theme_tone-tone')).toHaveAttribute(
      'data-active',
      'true',
    )
    expect(centerSpy).toHaveBeenCalled()
    for (const call of centerSpy.mock.calls) {
      expect(call[0]).toBe(screen.getByTestId('fr-canvas-b'))
      expect(call[0]).not.toBe(screen.getByTestId('fr-canvas-a'))
    }

    centerSpy.mockRestore()
  })

  it('CSS layout breakpoint follows draft-viewer container, not viewport', async () => {
    // Contract: story-frame-v2.css must use @container draft-viewer (min-width: 760px)
    // and must NOT use viewport @media (min-width: …) for rail/progress layout.
    const { readFileSync } = await import('node:fs')
    const { dirname, join } = await import('node:path')
    const { fileURLToPath } = await import('node:url')
    const cssPath = join(dirname(fileURLToPath(import.meta.url)), 'story-frame-v2.css')
    const cssText = readFileSync(cssPath, 'utf8')

    expect(cssText).toMatch(
      /\.sf-v2-synopsis\[data-mode='view'\]\s*>\s*\.sf-v2-synopsis-copy\s*\{[^}]*width:\s*100%[^}]*max-width:\s*none/s,
    )
    expect(cssText).toMatch(
      /@container\s+draft-viewer\s*\(\s*min-width:\s*760px\s*\)/,
    )
    // Layout switch must not use viewport media for the rail/progress contract
    expect(cssText).not.toMatch(
      /@media\s*\(\s*min-width:\s*900px\s*\)/,
    )
    expect(cssText).not.toMatch(
      /@media\s*\(\s*min-width:\s*760px\s*\)/,
    )
    // A single two-section vertical window remains; the rejected top outline is gone.
    expect(cssText).not.toContain('.sf-v2-progress')
    expect(cssText).toContain('.sf-v2-locator-rail')
    expect(cssText).toContain('.sf-v2-rail-track')
    expect(cssText).toMatch(
      /\.sf-v2-rail-track\s*\{[^}]*height:\s*250%[^}]*grid-template-rows:\s*repeat\(5,/s,
    )
    expect(cssText).toMatch(
      /\.sf-v2-locator-rail\s*\{[^}]*position:\s*sticky[^}]*height:\s*calc\(var\(--sf-v2-rail-height, 420px\) \+ 16px\)[^}]*margin-top:\s*-16px/s,
    )
    expect(cssText).toMatch(
      /\.sf-v2-locator-rail\s*\{[^}]*background:[^}]*linear-gradient\(\s*to bottom,\s*transparent 0,\s*color-mix\(in srgb, var\(--color-sidebar\) 72%, black\) 36px/s,
    )
    expect(cssText).not.toContain("[data-section='storyFrame'] .aw-section-header::before")
    expect(cssText).not.toContain("[data-section='storyFrame'] .aw-section-header::after")
    expect(cssText).not.toContain('mask-image')
    expect(cssText).toMatch(
      /\[data-window-start='1'\] \.sf-v2-rail-track\s*\{[^}]*translate3d\(0,\s*-20%,\s*0\)/s,
    )
    expect(cssText).toMatch(
      /\[data-window-start='2'\] \.sf-v2-rail-track\s*\{[^}]*translate3d\(0,\s*-40%,\s*0\)/s,
    )
    expect(cssText).toMatch(
      /\[data-window-start='3'\] \.sf-v2-rail-track\s*\{[^}]*translate3d\(0,\s*-60%,\s*0\)/s,
    )
    // Active light belongs to the rail plane, not a section box, so it can
    // decay through the divider instead of ending on a hard rectangle.
    expect(cssText).toMatch(
      /\.sf-v2-locator-rail::before\s*\{[^}]*inset:\s*-18px 0[^}]*ellipse 86% 82% at 58%[^}]*filter:\s*blur\(7px\)/s,
    )
    expect(cssText).toMatch(
      /\.sf-v2-board\s*\{[^}]*--sf-v2-conflict-accent:\s*color-mix\(in srgb, var\(--brand\) 86%, var\(--accent-red\)\)/s,
    )
    expect(cssText).toMatch(
      /\.sf-v2-locator-rail\[data-active-card='conflict_stakes'\]\s*\{[^}]*--sf-v2-rail-glow:\s*color-mix\(\s*in srgb,\s*var\(--sf-v2-conflict-accent\) 68%,\s*var\(--color-sidebar\)\s*\)/s,
    )
    expect(cssText).toMatch(
      /\.sf-v2-conflict-main \[data-sf-field='coreConflict'\]\s*\{[^}]*border-left:\s*2px solid var\(--sf-v2-conflict-accent\)/s,
    )
    expect(cssText).toMatch(
      /\.sf-v2-locator-rail\s*\{[^}]*overflow:\s*visible[^}]*clip-path:\s*inset\(-28px 0\)/s,
    )
    expect(cssText).toMatch(
      /\.sf-v2-rail-viewport\s*\{[^}]*overflow:\s*hidden/s,
    )
    expect(cssText).not.toContain('.sf-v2-locator-rail::after')
    expect(cssText).toMatch(
      /\.sf-v2-rail-card\[data-active='true'\]\s*\{[^}]*background:\s*transparent/s,
    )
    expect(cssText).not.toContain(".sf-v2-rail-card[data-active='true']::after")
    // Nested scroll still forbidden on board/rail
    expect(cssText).not.toMatch(
      /\.sf-v2-(board|locator-rail|cards|layout)\s*\{[^}]*overflow\s*:\s*(auto|scroll)/s,
    )
    // Approved surface: field-anchored MarkerIssueCard + Codex id pills (no black RO inputs)
    expect(cssText).toContain('.sf-v2-field-marker')
    expect(cssText).toContain('.sf-v2-marker-card-slot')
    expect(cssText).toContain('.sf-v2-entry-id-pill')
    expect(cssText).toContain('.sf-v2-readonly-value')
    expect(cssText).toMatch(
      /\.sf-v2-textarea\s*\{[^}]*height:\s*auto[^}]*field-sizing:\s*content[^}]*overflow-wrap:\s*anywhere/s,
    )
    expect(cssText).toMatch(
      /\.sf-v2-input,\s*\.sf-v2-textarea\s*\{[^}]*border:\s*0[^}]*background:\s*transparent/s,
    )
    expect(cssText).not.toMatch(
      /\.sf-v2-input,\s*\.sf-v2-textarea\s*\{[^}]*border-bottom:/s,
    )
    expect(cssText).not.toContain('.sf-v2-reading-topline')
    expect(cssText).toContain("[data-sf-field='stakes']")
    expect(cssText).toContain('.sf-v2-stage-track [data-sf-field]')
    expect(cssText).toContain('.sf-v2-conflict-layout')
    expect(cssText).toMatch(/grid-template-columns:\s*minmax\(0, 7fr\) minmax\(246px, 3fr\)/)
    expect(cssText).toMatch(
      /@container\s+draft-viewer\s*\(\s*min-width:\s*760px\s*\)[\s\S]*?\.sf-v2-conflict-stakes\s*\{[^}]*position:\s*sticky/s,
    )
    expect(cssText).toMatch(
      /grid-template-areas:\s*'conflict companion'\s*'stage companion'/s,
    )
    expect(cssText).toContain('.sf-v2-canonical-panel')
    expect(cssText).toContain('.sf-v2-canonical-row')
    expect(cssText).toContain('.sf-v2-conflict-ledger')
    expect(cssText).not.toContain('.sf-v2-conflict-links-inline')
    expect(cssText).toMatch(
      /\[data-card-id='ending_objective'\] \[data-sf-field='objective'\][^{]*\{[^}]*grid-template-columns:/s,
    )
    expect(cssText).toMatch(
      /\.sf-v2-layout\s*\{[^}]*grid-template-columns:\s*56px minmax\(0,\s*1fr\)/s,
    )
    expect(cssText).not.toContain('grid-template-columns: 218px')
    expect(cssText).toMatch(
      /\.sf-v2-synopsis\[data-mode='view'\] > \.sf-v2-synopsis-copy\s*\{[^}]*width:\s*100%[^}]*max-width:\s*none/s,
    )
  })

  it('anchors markerPresentation MarkerIssueCard on the precise semantic field only', () => {
    const target: StoryFrameSemanticTarget = {
      section: 'story_frame',
      cardId: 'theme_tone',
      field: 'emotionalPromise',
    }
    const { rerender } = render(
      <StoryFrameV2Board
        document={sampleDoc}
        onChange={() => {}}
        readOnly
        markerPresentation={{
          target,
          issueId: 'sf-marker-emotional',
          card: <div data-testid="mock-marker-issue-card">主题承诺偏弱</div>,
        }}
      />,
    )

    const board = screen.getByTestId('story-frame-v2-board')
    expect(board).toHaveAttribute('data-marker-active', 'true')

    const host = screen.getByTestId('sf-field-theme_tone-emotionalPromise')
    expect(host).toHaveClass('sf-v2-field-marker')
    expect(host).toHaveAttribute('data-marker-issue-id', 'sf-marker-emotional')
    expect(host).toHaveAttribute('data-sf-field', 'emotionalPromise')
    expect(
      within(host).getByTestId('mock-marker-issue-card'),
    ).toHaveTextContent('主题承诺偏弱')
    expect(host.querySelector('.sf-v2-marker-card-slot')).not.toBeNull()

    // Sibling fields must not own the inline card or marker chrome.
    const themeHost = screen.getByTestId('sf-field-theme_tone-theme')
    expect(themeHost).not.toHaveClass('sf-v2-field-marker')
    expect(themeHost).not.toHaveAttribute('data-marker-issue-id')
    expect(within(themeHost).queryByTestId('mock-marker-issue-card')).toBeNull()
    expect(screen.getAllByTestId('mock-marker-issue-card')).toHaveLength(1)

    // Relocate to another card/field — card moves with the semantic target.
    const nextTarget: StoryFrameSemanticTarget = {
      section: 'story_frame',
      cardId: 'ending_objective',
      field: 'objective',
    }
    rerender(
      <StoryFrameV2Board
        document={sampleDoc}
        onChange={() => {}}
        readOnly
        markerPresentation={{
          target: nextTarget,
          issueId: 'sf-marker-objective',
          card: <div data-testid="mock-marker-issue-card">终局目标不清</div>,
        }}
      />,
    )
    const nextHost = screen.getByTestId('sf-field-ending_objective-objective')
    expect(nextHost).toHaveClass('sf-v2-field-marker')
    expect(nextHost).toHaveAttribute('data-marker-issue-id', 'sf-marker-objective')
    expect(within(nextHost).getByTestId('mock-marker-issue-card')).toHaveTextContent(
      '终局目标不清',
    )
    expect(host).not.toHaveClass('sf-v2-field-marker')
    expect(within(host).queryByTestId('mock-marker-issue-card')).toBeNull()

    // Clear presentation — board returns to unmarked reading surface.
    rerender(
      <StoryFrameV2Board
        document={sampleDoc}
        onChange={() => {}}
        readOnly
        markerPresentation={null}
      />,
    )
    expect(screen.getByTestId('story-frame-v2-board')).toHaveAttribute(
      'data-marker-active',
      'false',
    )
    expect(screen.queryByTestId('mock-marker-issue-card')).toBeNull()
    expect(
      screen.getByTestId('sf-field-ending_objective-objective'),
    ).not.toHaveClass('sf-v2-field-marker')
  })

  it('focusRequest local-scroll still centers the field when markerPresentation is also set', async () => {
    const centerSpy = vi
      .spyOn(localScroll, 'centerElementLocally')
      .mockImplementation(() => {})
    const target: StoryFrameSemanticTarget = {
      section: 'story_frame',
      cardId: 'conflict_stakes',
      field: 'stakes',
    }

    render(
      <div className="aw-section-canvas" data-testid="marker-focus-canvas">
        <StoryFrameV2Board
          document={sampleDoc}
          onChange={() => {}}
          readOnly
          focusRequest={{ target, nonce: 3 }}
          markerPresentation={{
            target,
            issueId: 'sf-marker-stakes',
            card: <div data-testid="mock-marker-issue-card">赌注空洞</div>,
          }}
        />
      </div>,
    )

    await new Promise((r) => requestAnimationFrame(() => r(null)))
    await new Promise((r) => requestAnimationFrame(() => r(null)))

    const field = screen.getByTestId('sf-field-conflict_stakes-stakes')
    expect(field).toHaveAttribute('data-active', 'true')
    expect(field).toHaveClass('sf-v2-field-marker')
    expect(field).toHaveAttribute('data-marker-issue-id', 'sf-marker-stakes')
    expect(within(field).getByTestId('mock-marker-issue-card')).toBeInTheDocument()
    expect(centerSpy).toHaveBeenCalled()
    expect(centerSpy.mock.calls.at(-1)![0]).toBe(
      screen.getByTestId('marker-focus-canvas'),
    )
    expect(centerSpy.mock.calls.at(-1)![1]).toBe(field)
    expect(centerSpy.mock.calls.at(-1)![2]).toBe('vertical')

    centerSpy.mockRestore()
  })
})

describe('StoryFrameV2Board comment overlay', () => {
  type OverlayApi = NonNullable<ReturnType<typeof useOptionalCommentOverlay>>

  const overlayTarget: StoryFrameSemanticTarget = {
    section: 'story_frame',
    cardId: 'theme_tone',
    field: 'emotionalPromise',
  }

  const overlayDoc: StoryFrameDocumentV2 = {
    schemaVersion: 2,
    cards: [
      {
        id: 'theme_tone',
        theme: '成长与救赎',
        tone: '冷峻',
        emotionalPromise: '在绝境中给出破局的爽感',
        protagonistDirection: '直面',
      },
      sampleDoc.cards[1]!,
      sampleDoc.cards[2]!,
      sampleDoc.cards[3]!,
    ],
  }

  function makeOverlayPresentation(
    overrides: Partial<StoryFrameMarkerPresentation> = {},
  ): StoryFrameMarkerPresentation {
    return {
      target: overlayTarget,
      issueId: 'sf-overlay-issue',
      card: <div data-testid="mock-marker-issue-card">承诺太弱</div>,
      evidence: '绝境中',
      severity: 'warn',
      ...overrides,
    }
  }

  function renderWithOverlay(ui: ReactNode) {
    const deckRef = { current: null as HTMLDivElement | null }
    const probe: { current: OverlayApi | null } = { current: null }
    function Probe() {
      probe.current = useOptionalCommentOverlay()
      return null
    }
    const result = render(
      <div
        ref={(node) => {
          deckRef.current = node
        }}
        className="aw-deck"
      >
        <CommentOverlayProvider
          activeSection="storyFrame"
          scopeKey="sf-overlay-test"
          deckRef={deckRef}
        >
          <div className="aw-deck-viewport">
            <div className="aw-section-canvas">
              {ui}
              <Probe />
            </div>
          </div>
        </CommentOverlayProvider>
      </div>,
    )
    return { ...result, probe }
  }

  function stubOverlayRects(fieldRect = new DOMRect(40, 140, 400, 60)) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function getTestRect(this: HTMLElement) {
        if (this.classList.contains('aw-deck')) return new DOMRect(0, 0, 800, 600)
        if (this.classList.contains('aw-deck-viewport')) return new DOMRect(0, 0, 800, 600)
        if (this.classList.contains('aw-section-canvas')) return new DOMRect(20, 80, 620, 400)
        if (this.classList.contains('aw-floating-comment-panel')) {
          return new DOMRect(0, 0, Number.parseFloat(this.style.width) || 365, 180)
        }
        if (this.dataset?.testid === 'sf-field-theme_tone-emotionalPromise') return fieldRect
        if (this.tagName === 'MARK') return new DOMRect(60, 150, 40, 20)
        return new DOMRect(0, 0, 0, 0)
      },
    )
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(
      function getTestRects(this: HTMLElement) {
        return [this.getBoundingClientRect()] as unknown as DOMRectList
      },
    )
  }

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('splits the read-only value around an evidence hit with a severity mark', () => {
    render(
      <StoryFrameV2Board
        document={overlayDoc}
        onChange={() => {}}
        readOnly
        markerPresentation={makeOverlayPresentation()}
      />,
    )
    const value = screen.getByTestId('sf-value-theme_tone-emotionalPromise')
    expect(value.textContent).toBe('在绝境中给出破局的爽感')
    const mark = value.querySelector('mark.sf-v2-mark')
    expect(mark).not.toBeNull()
    expect(mark).toHaveClass('sf-v2-mark-warn')
    expect(mark).toHaveTextContent('绝境中')
    expect(value.firstChild?.textContent).toBe('在')
    expect(mark!.nextSibling?.textContent).toBe('给出破局的爽感')
  })

  it('emits no mark when the evidence quote misses', () => {
    render(
      <StoryFrameV2Board
        document={overlayDoc}
        onChange={() => {}}
        readOnly
        markerPresentation={makeOverlayPresentation({ evidence: '并不存在的引文' })}
      />,
    )
    const value = screen.getByTestId('sf-value-theme_tone-emotionalPromise')
    expect(value.querySelector('mark')).toBeNull()
    expect(value.textContent).toBe('在绝境中给出破局的爽感')
  })

  it('keeps the editing textarea mark-free even with evidence present', () => {
    const { container } = render(
      <StoryFrameV2Board
        document={overlayDoc}
        onChange={() => {}}
        markerPresentation={makeOverlayPresentation()}
      />,
    )
    expect(
      screen.getByTestId('sf-input-theme_tone-emotionalPromise'),
    ).toBeInTheDocument()
    expect(container.querySelector('mark')).toBeNull()
  })

  it('keeps the inline slot as fallback when no CommentOverlayProvider is present', () => {
    render(
      <StoryFrameV2Board
        document={overlayDoc}
        onChange={() => {}}
        readOnly
        markerPresentation={makeOverlayPresentation()}
      />,
    )
    const host = screen.getByTestId('sf-field-theme_tone-emotionalPromise')
    expect(host.querySelector('.sf-v2-marker-card-slot')).not.toBeNull()
    expect(within(host).getByTestId('mock-marker-issue-card')).toHaveTextContent(
      '承诺太弱',
    )
  })

  it('floats the marker card on field hover and drops the inline slot', () => {
    stubOverlayRects()
    renderWithOverlay(
      <StoryFrameV2Board
        document={overlayDoc}
        onChange={() => {}}
        readOnly
        markerPresentation={makeOverlayPresentation()}
      />,
    )
    const host = screen.getByTestId('sf-field-theme_tone-emotionalPromise')
    // 定位指示保留，内联插槽撤出
    expect(host).toHaveClass('sf-v2-field-marker')
    expect(host).toHaveAttribute('data-marker-issue-id', 'sf-overlay-issue')
    expect(host.querySelector('.sf-v2-marker-card-slot')).toBeNull()

    fireEvent.pointerOver(host, { clientY: 160 })
    expect(document.querySelector('.aw-floating-comment-panel')).toHaveTextContent(
      '承诺太弱',
    )
    // 卡内容来自 markerPresentation.card（同一渲染源）
    expect(
      document.querySelector('.aw-floating-comment-panel [data-testid="mock-marker-issue-card"]'),
    ).not.toBeNull()
  })

  it('anchors on the whole field when evidence misses (hover still floats)', () => {
    stubOverlayRects()
    renderWithOverlay(
      <StoryFrameV2Board
        document={overlayDoc}
        onChange={() => {}}
        readOnly
        markerPresentation={makeOverlayPresentation({ evidence: '并不存在的引文' })}
      />,
    )
    expect(
      screen.getByTestId('sf-value-theme_tone-emotionalPromise').querySelector('mark'),
    ).toBeNull()
    fireEvent.pointerOver(screen.getByTestId('sf-field-theme_tone-emotionalPromise'), {
      clientY: 160,
    })
    expect(document.querySelector('.aw-floating-comment-panel')).toHaveTextContent(
      '承诺太弱',
    )
  })

  it('unregisters the anchor on unmount so the floating panel is torn down', () => {
    stubOverlayRects()
    const { unmount } = renderWithOverlay(
      <StoryFrameV2Board
        document={overlayDoc}
        onChange={() => {}}
        readOnly
        markerPresentation={makeOverlayPresentation()}
      />,
    )
    fireEvent.pointerOver(screen.getByTestId('sf-field-theme_tone-emotionalPromise'), {
      clientY: 160,
    })
    expect(document.querySelector('.aw-floating-comment-panel')).toHaveTextContent(
      '承诺太弱',
    )
    unmount()
    expect(document.querySelector('.aw-floating-comment-panel')).toBeNull()
  })

  it('openFromRail really scrolls the field into the local canvas and floats the card', () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(Date.now()), 16),
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id))
    // 字段在视口下方 → 必须真的滚动画布
    stubOverlayRects(new DOMRect(40, 900, 400, 60))
    const { container, probe } = renderWithOverlay(
      <StoryFrameV2Board
        document={overlayDoc}
        onChange={() => {}}
        readOnly
        markerPresentation={makeOverlayPresentation()}
      />,
    )
    const canvas = container.querySelector<HTMLElement>('.aw-section-canvas')!
    Object.defineProperties(canvas, {
      scrollHeight: { configurable: true, value: 2000 },
      clientHeight: { configurable: true, value: 400 },
      scrollTop: { configurable: true, value: 0, writable: true },
    })

    act(() => {
      probe.current!.openFromRail('sf-overlay-issue')
    })
    act(() => {
      vi.advanceTimersByTime(64)
    })

    expect(canvas.scrollTop).toBeGreaterThan(0)
    expect(document.querySelector('.aw-floating-comment-panel')).toHaveTextContent(
      '承诺太弱',
    )
  })

  it('floating panel carries the issue severity class for rail-skin alignment', async () => {
    stubOverlayRects()
    renderWithOverlay(
      <StoryFrameV2Board
        document={overlayDoc}
        onChange={() => {}}
        readOnly
        markerPresentation={makeOverlayPresentation({
          card: (
            <div
              className="aw-marker-card aw-marker-sev-warn"
              data-testid="mock-marker-issue-card"
            >
              承诺太弱
            </div>
          ),
        })}
      />,
    )
    fireEvent.pointerOver(screen.getByTestId('sf-field-theme_tone-emotionalPromise'), {
      clientY: 160,
    })
    // severity 语义类随卡内容进入浮出面板——CSS 经 :has 把它染成面板边框色
    expect(
      document.querySelector('.aw-floating-comment-panel .aw-marker-sev-warn'),
    ).not.toBeNull()

    // 面板皮与 rail 卡同源（同一渐变卡底/圆角），severity 边框走 :has
    const { readFileSync } = await import('node:fs')
    const { dirname, join } = await import('node:path')
    const { fileURLToPath } = await import('node:url')
    const cssText = readFileSync(
      join(
        dirname(fileURLToPath(import.meta.url)),
        '..', '..', '..', 'styles', 'p1-additions.css',
      ),
      'utf8',
    )
    expect(cssText).toContain('.aw-floating-comment-panel:has(.aw-marker-sev-warn)')
    expect(cssText).toContain('.aw-floating-comment-panel:has(.aw-marker-sev-block)')
    expect(cssText).toMatch(
      /\.aw-floating-comment-panel\s*\{[^}]*--aw-comment-skin:\s*linear-gradient\(145deg,var\(--brand-soft\),rgba\(21,17,15,\.82\)\),var\(--color-panel\)/s,
    )
    expect(cssText).toMatch(
      /\.aw-floating-comment-panel\s*\{[^}]*background:\s*var\(--aw-comment-skin\)/s,
    )
    // 内层卡（任何 variant）在面板内透明平铺防双框
    expect(cssText).toMatch(
      /\.aw-floating-comment-panel \.aw-marker-card\s*\{[^}]*background:\s*transparent[^}]*border-color:\s*transparent/s,
    )
    // notch 与面板同源同料（含不透明基底），不画独立内描边
    expect(cssText).toMatch(
      /\.aw-floating-comment-panel::before\s*\{[^}]*background:\s*var\(--aw-comment-skin\)[^}]*box-shadow:\s*none/s,
    )
    // above placement 的 notch 取面板下沿合成色
    expect(cssText).toMatch(
      /\.aw-floating-comment-panel\[data-placement="above"\]::before\s*\{[^}]*background:\s*var\(--aw-comment-skin-bottom\)/s,
    )
  })
})
