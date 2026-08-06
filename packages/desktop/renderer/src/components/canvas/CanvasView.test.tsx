// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderProfile } from '../../../../shared/ipc-contract'
import type { FoundationInterviewV1, Session } from '../../../../shared/session'
import { CanvasView } from './CanvasView'
import { OutlinerRunProvider } from './outline-workshop/OutlinerRunContext'

const providers: ProviderProfile[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'preset',
    presetId: 'openai',
    baseURL: 'https://api.openai.com/v1',
    apiKeySource: 'env',
    apiKeyEnv: 'OPENAI_API_KEY',
    apiKey: '***',
    models: [
      { slug: 'gpt-5', name: 'GPT-5', enabled: true, capabilities: [] },
    ],
    temperature: 0.7,
    isEnabled: true,
  },
  {
    id: 'opencode-go',
    label: 'OpenCode Go',
    kind: 'preset',
    presetId: 'opencode-go',
    baseURL: 'https://opencode.ai/zen/go/v1',
    apiKeySource: 'env',
    apiKeyEnv: 'OPENCODE_API_KEY',
    apiKey: '***',
    models: [
      {
        slug: 'deepseek-v4-flash',
        name: 'DeepSeek V4 Flash',
        enabled: true,
        capabilities: [],
      },
    ],
    temperature: 0.7,
    isEnabled: true,
  },
]

const session: Session = {
  id: 'session-1',
  title: 'Session 1',
  bookId: 'book-1',
  scope: 'book',
  systemPromptKey: 'book-revision',
  createdAt: '2026-05-28T00:00:00.000Z',
  updatedAt: '2026-05-28T00:00:00.000Z',
  messages: [],
  events: [],
}

let mockHasBookBible = true
let mockCurrentChapter: number | null = 7

vi.mock('../../hooks/useFoundationWeakLinksTab', () => ({
  useFoundationWeakLinksTab: () => ({
    tab: null,
    active: false,
    hostElement: null,
    openTab: vi.fn(),
    activate: vi.fn(),
    deactivate: vi.fn(),
    closeTab: vi.fn(),
    registerHost: vi.fn(),
  }),
}))

vi.mock('../../hooks/useWorkshopAuditTab', () => ({
  useWorkshopAuditTab: () => ({
    tab: null,
    active: false,
    hostElement: null,
    openTab: vi.fn(),
    activate: vi.fn(),
    deactivate: vi.fn(),
    closeTab: vi.fn(),
    registerHost: vi.fn(),
  }),
}))

vi.mock('../../hooks/use-book', () => ({
  useBook: () => ({
    current: {
      path: 'C:/books/test',
      bookId: 'book-1',
      bookTitle: 'Test Book',
      genre: 'fantasy',
      platform: 'test',
      targetChapters: 120,
      chapterWordCount: 2000,
      lastOpenedAt: '2026-05-28T00:00:00.000Z',
      currentChapter: mockCurrentChapter,
      currentPhase: 'idle',
      totalChapters: 7,
      hasBookBible: mockHasBookBible,
    },
  }),
}))

vi.mock('../../hooks/use-session', () => ({
  useSession: () => ({
    session,
    messageGroups: new Map(),
    sending: false,
    error: null,
    appendMessage: vi.fn(),
    clearMessages: vi.fn(),
    clearError: vi.fn(),
    regenerate: vi.fn(),
    rewindTo: vi.fn(),
    editAndResend: vi.fn(),
    setActiveVersion: vi.fn(),
    answerQuestion: vi.fn(),
    foundationCommand: vi.fn(),
    resolveToolCall: vi.fn(),
  }),
}))

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({
    profiles: providers,
    loading: false,
    error: null,
    hasActive: true,
  }),
}))

vi.mock('./outline-workshop/CodexScreen', () => ({
  CodexScreen: ({
    bookTitle,
    requestedProposalId,
  }: {
    bookTitle: string
    requestedProposalId?: string | null
  }) => (
    <section aria-label="Codex manager" data-requested={requestedProposalId ?? ''}>
      {bookTitle}
    </section>
  ),
}))

// PipelineConsoleButton → useNotificationFeed needs OutlinerRunCtx.
// This suite asserts CanvasView composition, not the feed — stub
// unreadCount (same pattern as CanvasUtilityBar.outline-workshop.test.tsx).
vi.mock('./notifications/use-notification-feed.js', () => ({
  useNotificationFeed: () => ({
    items: [],
    unreadCount: 0,
    actionContext: {},
    message: null,
    setMessage: vi.fn(),
    onActionError: vi.fn(),
  }),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  session.scope = 'book'
  session.bookId = 'book-1'
  session.messages = []
  delete session.foundationInterview
  mockHasBookBible = true
  mockCurrentChapter = 7
})

describe('CanvasView Ask composer replacement', () => {
  it('replaces Composer with the current Ask card and restores Composer when the interview pauses', () => {
    const interview: FoundationInterviewV1 = {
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
      usage: {
        calls: 1,
        promptTokens: 100,
        completionTokens: 20,
        costReportedCalls: 0,
        cacheReadReportedCalls: 0,
        cacheWriteReportedCalls: 0,
      },
      usageLineages: [{
        id: 'cache-1',
        providerId: 'openai',
        modelSlug: 'gpt-5',
        usage: {
          calls: 1,
          promptTokens: 100,
          completionTokens: 20,
          costReportedCalls: 0,
          cacheReadReportedCalls: 0,
          cacheWriteReportedCalls: 0,
        },
        createdAt: '2026-07-30T00:00:00.000Z',
      }],
      currentQuestion: {
        messageId: 'ask-message',
        questionId: 'premise-1',
        revision: 1,
      },
      createdAt: '2026-07-30T00:00:00.000Z',
      updatedAt: '2026-07-30T00:00:00.000Z',
    }
    session.scope = 'scratch'
    session.bookId = null
    session.foundationInterview = interview
    session.messages = [{
      id: 'ask-message',
      role: 'assistant',
      content: '',
      createdAt: '2026-07-30T00:00:01.000Z',
      segments: [{
        kind: 'askQuestion',
        toolCallId: 'tool-1',
        questionId: 'premise-1',
        interviewId: interview.id,
        anchorKey: 'premise_hook',
        question: '哪一种前提最能支撑长线？',
        options: [
          { id: 'a', slotId: 'slot-1', label: '注销神籍', description: '找到神的真名' },
          { id: 'b', slotId: 'slot-2', label: '反向供奉', description: '让神依赖人类' },
          { id: 'c', slotId: 'slot-3', label: '神权审计', description: '证明神迹是债务' },
        ],
        allowFreeform: true,
        allowSkip: true,
        allowCancel: true,
        revision: 1,
        state: 'waiting',
        lockedOptionIds: [],
        rerollCount: 0,
      }],
    }]
    const props = {
      activeSessionId: 'session-1',
      onToggleRightSidebar: vi.fn(),
      isRightSidebarVisible: true,
      onTogglePipeline: vi.fn(),
      isPipelineOpen: false,
      isRoutingOpen: false,
      onToggleRouting: vi.fn(),
      onBeginChapter: vi.fn(),
      runInFlight: false,
      onOpenBookPicker: vi.fn(),
      onOpenNewBookWizard: vi.fn(),
      onOpenSettings: vi.fn(),
      noActiveSessionProps: {
        scope: { kind: 'scratch' as const },
        refs: [],
        onOpenSession: vi.fn(),
        onNewSession: vi.fn(),
      },
      onAdopt: vi.fn(),
      outlineWorkshopOpen: false,
      onOpenOutlineWorkshop: vi.fn(),
      onCloseOutlineWorkshop: vi.fn(),
    }
    const { rerender } = render(<CanvasView {...props} />)
    expect(screen.getByRole('region', { name: 'Ask Question' })).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/随便问点什么/)).not.toBeInTheDocument()

    session.foundationInterview = { ...interview, status: 'paused' }
    rerender(<CanvasView {...props} />)
    expect(screen.queryByRole('region', { name: 'Ask Question' })).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText(/随便问点什么/)).toBeInTheDocument()
  })
})

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

describe('CanvasView begin chapter model forwarding', () => {
  it('passes the Composer-selected model override to begin chapter', async () => {
    const onBeginChapter = vi.fn()
    render(
      <CanvasView
        activeSessionId="session-1"
        onToggleRightSidebar={vi.fn()}
        isRightSidebarVisible
        onTogglePipeline={vi.fn()}
        isPipelineOpen={false}
        isRoutingOpen={false}
        onToggleRouting={vi.fn()}
        onBeginChapter={onBeginChapter}
        runInFlight={false}
        onOpenBookPicker={vi.fn()}
        onOpenNewBookWizard={vi.fn()}
        onOpenSettings={vi.fn()}
        noActiveSessionProps={{
          scope: { kind: 'book', bookId: 'book-1' },
          refs: [],
          onOpenSession: vi.fn(),
          onNewSession: vi.fn(),
        }}
        onAdopt={vi.fn()}
        outlineWorkshopOpen={false}
        onOpenOutlineWorkshop={vi.fn()}
        onCloseOutlineWorkshop={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByText('GPT-5'))
    fireEvent.click(screen.getByText('DeepSeek V4 Flash'))
    await waitFor(() => {
      expect(screen.getByText('DeepSeek V4 Flash')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: /开始第 8 章/ }))

    await waitFor(() => {
      expect(onBeginChapter).toHaveBeenCalledWith(8, 'buildup', {
        modelOverride: 'opencode-go::deepseek-v4-flash',
      })
    })
  })

  it('passes staged runs to the begin button and resumes by chapter', async () => {
    const onTakeoverStagedRun = vi.fn()
    render(
      <CanvasView
        activeSessionId="session-1"
        onToggleRightSidebar={vi.fn()}
        isRightSidebarVisible
        onTogglePipeline={vi.fn()}
        isPipelineOpen={false}
        isRoutingOpen={false}
        onToggleRouting={vi.fn()}
        onBeginChapter={vi.fn()}
        runInFlight={false}
        stagedRuns={[{ runId: 'staged-8', chapter: 8, recoverable: true }]}
        onTakeoverStagedRun={onTakeoverStagedRun}
        onOpenBookPicker={vi.fn()}
        onOpenNewBookWizard={vi.fn()}
        onOpenSettings={vi.fn()}
        noActiveSessionProps={{
          scope: { kind: 'book', bookId: 'book-1' },
          refs: [],
          onOpenSession: vi.fn(),
          onNewSession: vi.fn(),
        }}
        onAdopt={vi.fn()}
        outlineWorkshopOpen={false}
        onOpenOutlineWorkshop={vi.fn()}
        onCloseOutlineWorkshop={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /继续第 8 章/ }))

    await waitFor(() => {
      expect(onTakeoverStagedRun).toHaveBeenCalledWith(8, 'openai::gpt-5')
    })
  })

  it('opens Codex management even after chapter 1 has started', () => {
    render(
      <CanvasView
        activeSessionId="session-1"
        onToggleRightSidebar={vi.fn()}
        isRightSidebarVisible
        onTogglePipeline={vi.fn()}
        isPipelineOpen={false}
        isRoutingOpen={false}
        onToggleRouting={vi.fn()}
        onBeginChapter={vi.fn()}
        runInFlight={false}
        onOpenBookPicker={vi.fn()}
        onOpenNewBookWizard={vi.fn()}
        onOpenSettings={vi.fn()}
        noActiveSessionProps={{
          scope: { kind: 'book', bookId: 'book-1' },
          refs: [],
          onOpenSession: vi.fn(),
          onNewSession: vi.fn(),
        }}
        onAdopt={vi.fn()}
        outlineWorkshopOpen={false}
        onOpenOutlineWorkshop={vi.fn()}
        onCloseOutlineWorkshop={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByTitle('管理秘典'))

    expect(screen.getByLabelText('Codex manager')).toHaveTextContent('Test Book')
  })
})

describe('CanvasView pipeline cert guard (safety valve)', () => {
  const now = '2026-01-01T00:00:00Z'

  function makeDoc(reviewState: string) {
    return {
      schemaVersion: 1,
      bookId: 'book-1',
      version: 5,
      rootId: 'root',
      nodes: {
        root: {
          id: 'root', type: 'book', version: 5, title: 'Book',
          synopsis: { synopsisTemplate: 'volume-default', summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' },
          contentStatus: 'planned', provenance: { source: 'human' }, children: ['ch-8'], wordCount: 0, createdAt: now, updatedAt: now,
        },
        'ch-8': {
          id: 'ch-8', type: 'chapter', version: 3, title: 'Chapter 8',
          synopsis: { synopsisTemplate: 'chapter-default', summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState },
          contentStatus: 'planned', provenance: { source: 'human' }, children: [], pipelineChapter: 8, wordCount: 0, createdAt: now, updatedAt: now,
        },
      },
      plans: {}, certifications: {}, proposals: {}, transactionJournals: {}, proposalImpacts: {}, codexLinks: {}, synopsisTemplates: {}, createdAt: now, updatedAt: now,
    }
  }

  function stubMuses(loadResult: unknown, certifyImpl?: () => Promise<unknown>) {
    Object.defineProperty(window, 'muses', {
      value: {
        outline: {
          load: vi.fn().mockResolvedValue(loadResult),
          certify: certifyImpl ?? vi.fn().mockResolvedValue(undefined),
          onOutlinerFailed: vi.fn(() => () => {}),
        },
        pipeline: {
          status: vi.fn().mockResolvedValue(undefined),
        },
        // OutlinerRunProvider mounts useLiveRuns(), which reads
        // window.muses.liveRuns; production always exposes it via preload.
        liveRuns: {
          list: vi.fn().mockResolvedValue({ snapshotVersion: 0, runs: [] }),
          onChanged: vi.fn(() => () => {}),
          command: vi.fn().mockResolvedValue({ kind: 'disabled', reason: 'test' }),
        },
        events: {
          onPipelinePhase: vi.fn(() => () => {}),
          onRunCompleted: vi.fn(() => () => {}),
          onRunEnded: vi.fn(() => () => {}),
          onRunPurged: vi.fn(() => () => {}),
        },
      },
      writable: true,
      configurable: true,
    })
  }

  function renderCanvas(onBeginChapter = vi.fn()) {
    render(
      <CanvasView
        activeSessionId="session-1"
        onToggleRightSidebar={vi.fn()}
        isRightSidebarVisible
        onTogglePipeline={vi.fn()}
        isPipelineOpen={false}
        isRoutingOpen={false}
        onToggleRouting={vi.fn()}
        onBeginChapter={onBeginChapter}
        runInFlight={false}
        onOpenBookPicker={vi.fn()}
        onOpenNewBookWizard={vi.fn()}
        onOpenSettings={vi.fn()}
        noActiveSessionProps={{
          scope: { kind: 'book', bookId: 'book-1' },
          refs: [],
          onOpenSession: vi.fn(),
          onNewSession: vi.fn(),
        }}
        onAdopt={vi.fn()}
        outlineWorkshopOpen={false}
        onOpenOutlineWorkshop={vi.fn()}
        onCloseOutlineWorkshop={vi.fn()}
      />,
    )
    return onBeginChapter
  }

  afterEach(() => {
    delete (window as unknown as { muses?: unknown }).muses
  })

  function makeDocWithPlan(status: string = 'approved', derivedFromNodeVersion: number = 2) {
    const doc = makeDoc('certified')
    ;(doc.nodes['ch-8'] as { activePlanId?: string }).activePlanId = 'plan-8'
    doc.plans = {
      'plan-8': {
        id: 'plan-8', nodeId: 'ch-8', memo: 'm', goal: 'g', threadRefs: [],
        status: status as any, derivedFromNodeVersion, resolvedCodexSnapshot: {},
        usedContext: {}, source: 'planner', createdAt: now, updatedAt: now,
      },
    }
    return doc
  }

  it('opens the plan gate when a certified chapter already has a stale approved plan', async () => {
    stubMuses(makeDocWithPlan('approved', 2))
    const onBeginChapter = renderCanvas()

    fireEvent.click(screen.getByRole('button', { name: /开始第 8 章/ }))

    expect(await screen.findByText(/执行计划已过时/)).toBeInTheDocument()
    expect(onBeginChapter).not.toHaveBeenCalled()
  })

  it('用旧计划 begins with explicit usePlan (backend honors non-approved plans)', async () => {
    stubMuses(makeDocWithPlan('approved', 2))
    const onBeginChapter = renderCanvas()

    fireEvent.click(screen.getByRole('button', { name: /开始第 8 章/ }))
    await screen.findByText(/执行计划已过时/)

    fireEvent.click(screen.getByText('用旧计划'))
    await waitFor(() => {
      expect(onBeginChapter).toHaveBeenCalledWith(8, expect.any(String), expect.anything(), {
        usePlan: true,
      })
    })
  })

  it('不使用此纲 begins with ignorePlan', async () => {
    stubMuses(makeDocWithPlan('approved', 2))
    const onBeginChapter = renderCanvas()

    fireEvent.click(screen.getByRole('button', { name: /开始第 8 章/ }))
    await screen.findByText(/执行计划已过时/)

    fireEvent.click(screen.getByText('不使用此纲'))
    await waitFor(() => {
      expect(onBeginChapter).toHaveBeenCalledWith(8, expect.any(String), expect.anything(), {
        ignorePlan: true,
      })
    })
  })

  it('silently begins when a certified chapter has a fresh approved plan', async () => {
    stubMuses(makeDocWithPlan('approved', 3))
    const onBeginChapter = renderCanvas()

    fireEvent.click(screen.getByRole('button', { name: /开始第 8 章/ }))

    await waitFor(() => {
      expect(onBeginChapter).toHaveBeenCalledWith(8, expect.any(String), expect.anything())
    })
    expect(screen.queryByText(/执行计划已过时/)).toBeNull()
  })

  it('gates takeover/resume on stale plan state', async () => {
    stubMuses(makeDocWithPlan('approved', 2))
    const onBeginChapter = vi.fn()
    const onTakeoverStagedRun = vi.fn()
    render(
      <CanvasView
        activeSessionId="session-1"
        onToggleRightSidebar={vi.fn()}
        isRightSidebarVisible
        onTogglePipeline={vi.fn()}
        isPipelineOpen={false}
        isRoutingOpen={false}
        onToggleRouting={vi.fn()}
        onBeginChapter={onBeginChapter}
        runInFlight={false}
        onOpenBookPicker={vi.fn()}
        onOpenNewBookWizard={vi.fn()}
        onOpenSettings={vi.fn()}
        noActiveSessionProps={{
          scope: { kind: 'book', bookId: 'book-1' },
          refs: [],
          onOpenSession: vi.fn(),
          onNewSession: vi.fn(),
        }}
        onAdopt={vi.fn()}
        stagedRuns={[{ runId: 'run-8', bookId: 'book-1', chapter: 8, recoverable: true }]}
        onTakeoverStagedRun={onTakeoverStagedRun}
        outlineWorkshopOpen={false}
        onOpenOutlineWorkshop={vi.fn()}
        onCloseOutlineWorkshop={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /继续第 8 章/ }))
    expect(await screen.findByText(/执行计划已过时/)).toBeInTheDocument()
    expect(onTakeoverStagedRun).not.toHaveBeenCalled()

    // Test that using old plan resumes takeover
    fireEvent.click(screen.getByText('用旧计划'))
    await waitFor(() => {
      expect(onTakeoverStagedRun).toHaveBeenCalledWith(8, 'openai::gpt-5')
    })
  })

  it('silently resumes takeover when plan is fresh approved', async () => {
    stubMuses(makeDocWithPlan('approved', 3))
    const onBeginChapter = vi.fn()
    const onTakeoverStagedRun = vi.fn()
    render(
      <CanvasView
        activeSessionId="session-1"
        onToggleRightSidebar={vi.fn()}
        isRightSidebarVisible
        onTogglePipeline={vi.fn()}
        isPipelineOpen={false}
        isRoutingOpen={false}
        onToggleRouting={vi.fn()}
        onBeginChapter={onBeginChapter}
        runInFlight={false}
        onOpenBookPicker={vi.fn()}
        onOpenNewBookWizard={vi.fn()}
        onOpenSettings={vi.fn()}
        noActiveSessionProps={{
          scope: { kind: 'book', bookId: 'book-1' },
          refs: [],
          onOpenSession: vi.fn(),
          onNewSession: vi.fn(),
        }}
        onAdopt={vi.fn()}
        stagedRuns={[{ runId: 'run-8', bookId: 'book-1', chapter: 8, recoverable: true }]}
        onTakeoverStagedRun={onTakeoverStagedRun}
        outlineWorkshopOpen={false}
        onOpenOutlineWorkshop={vi.fn()}
        onCloseOutlineWorkshop={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /继续第 8 章/ }))
    await waitFor(() => {
      expect(onTakeoverStagedRun).toHaveBeenCalledWith(8, 'openai::gpt-5')
    })
    expect(screen.queryByText(/执行计划已过时/)).toBeNull()
  })

  it('begins immediately when a certified chapter has no plan (fast path)', async () => {
    stubMuses(makeDoc('certified'))
    const onBeginChapter = renderCanvas()

    fireEvent.click(screen.getByRole('button', { name: /开始第 8 章/ }))

    await waitFor(() => {
      expect(onBeginChapter).toHaveBeenCalledWith(8, expect.any(String), expect.anything())
    })
    expect(screen.queryByText(/执行计划已过时/)).toBeNull()
  })

  it('does not open the guard modal when chapter is certified', async () => {
    stubMuses(makeDoc('certified'))
    const onBeginChapter = renderCanvas()

    fireEvent.click(screen.getByRole('button', { name: /开始第 8 章/ }))

    await waitFor(() => {
      expect(onBeginChapter).toHaveBeenCalledWith(8, expect.any(String), expect.anything())
    })
    expect(screen.queryByText(/尚未认证/)).toBeNull()
  })

  it('opens the guard modal when chapter is uncertified', async () => {
    stubMuses(makeDoc('human_draft'))
    const onBeginChapter = renderCanvas()

    fireEvent.click(screen.getByRole('button', { name: /开始第 8 章/ }))

    expect(await screen.findByText(/第 8 章大纲尚未认证/)).toBeInTheDocument()
    expect(onBeginChapter).not.toHaveBeenCalled()
  })

  it('仍然进入 fires onBeginChapter immediately', async () => {
    stubMuses(makeDoc('human_draft'))
    const onBeginChapter = renderCanvas()

    fireEvent.click(screen.getByRole('button', { name: /开始第 8 章/ }))
    const modal = await screen.findByText(/第 8 章大纲尚未认证/)
    expect(modal).toBeInTheDocument()

    fireEvent.click(screen.getByText('仍然进入'))
    await waitFor(() => {
      expect(onBeginChapter).toHaveBeenCalledWith(8, expect.any(String), expect.anything())
    })
  })

  it('认证并进入 calls outline.certify then fires onBeginChapter', async () => {
    const certify = vi.fn().mockResolvedValue(undefined)
    stubMuses(makeDoc('human_draft'), certify)
    const onBeginChapter = renderCanvas()

    fireEvent.click(screen.getByRole('button', { name: /开始第 8 章/ }))
    await screen.findByText(/第 8 章大纲尚未认证/)

    fireEvent.click(screen.getByText('认证并进入'))
    await waitFor(() => {
      expect(onBeginChapter).toHaveBeenCalledWith(8, expect.any(String), expect.anything())
    })
    expect(certify).toHaveBeenCalledWith({
      bookId: 'book-1',
      nodeId: 'ch-8',
      expectedVersion: 3,
    })
  })

  it('认证并进入 shows error when certify rejects', async () => {
    const certify = vi.fn().mockRejectedValue(new Error('Version mismatch'))
    stubMuses(makeDoc('human_draft'), certify)
    const onBeginChapter = renderCanvas()

    fireEvent.click(screen.getByRole('button', { name: /开始第 8 章/ }))
    await screen.findByText(/第 8 章大纲尚未认证/)

    fireEvent.click(screen.getByText('认证并进入'))
    await waitFor(() => {
      expect(screen.getByText('Version mismatch')).toBeInTheDocument()
    })
    expect(onBeginChapter).not.toHaveBeenCalled()
  })

  it('取消 closes the modal without firing onBeginChapter', async () => {
    stubMuses(makeDoc('human_draft'))
    const onBeginChapter = renderCanvas()

    fireEvent.click(screen.getByRole('button', { name: /开始第 8 章/ }))
    await screen.findByText(/第 8 章大纲尚未认证/)

    fireEvent.click(screen.getByText('取消'))
    await waitFor(() => {
      expect(screen.queryByText(/尚未认证/)).toBeNull()
    })
    expect(onBeginChapter).not.toHaveBeenCalled()
  })

  it('guard modal renders in the NoActiveSessionState branch (activeSessionId=null)', async () => {
    // Regression: guardState was set but the modal only existed in the final
    // main-branch return, so clicking begin in the no-active-session branch
    // produced a silent no-op instead of surfacing the guard modal.
    stubMuses(makeDoc('human_draft'))
    const onBeginChapter = vi.fn()
    render(
      <CanvasView
        activeSessionId={null}
        onToggleRightSidebar={vi.fn()}
        isRightSidebarVisible
        onTogglePipeline={vi.fn()}
        isPipelineOpen={false}
        isRoutingOpen={false}
        onToggleRouting={vi.fn()}
        onBeginChapter={onBeginChapter}
        runInFlight={false}
        onOpenBookPicker={vi.fn()}
        onOpenNewBookWizard={vi.fn()}
        onOpenSettings={vi.fn()}
        noActiveSessionProps={{
          scope: { kind: 'book', bookId: 'book-1' },
          refs: [],
          onOpenSession: vi.fn(),
          onNewSession: vi.fn(),
        }}
        onAdopt={vi.fn()}
        outlineWorkshopOpen={false}
        onOpenOutlineWorkshop={vi.fn()}
        onCloseOutlineWorkshop={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /开始第 8 章/ }))

    // After fix: guard modal must appear in the no-active-session branch.
    expect(await screen.findByText(/第 8 章大纲尚未认证/)).toBeInTheDocument()
    expect(onBeginChapter).not.toHaveBeenCalled()
  })
})

// Regression: CanvasView's bookId-reset effect depends on onCloseOutlineWorkshop.
// If App passes an inline arrow (new identity each render), the effect fires on
// every re-render and closes the workshop instantly. This test simulates that
// by rerendering with a NEW onCloseOutlineWorkshop identity (same bookId) and
// asserting the workshop stays open.
describe('CanvasView outline workshop — unstable callback regression', () => {
  // Full CanvasView with outlineWorkshopOpen mounts the whole outline-workshop
  // subtree plus the pipeline-status and live-runs hooks. Production exposes all
  // of these via preload; stub the surface the mounted tree reads so it renders.
  beforeEach(() => {
    Object.defineProperty(window, 'muses', {
      value: {
        outline: {
          load: vi.fn().mockResolvedValue({
            schemaVersion: 1,
            bookId: 'book-1',
            version: 0,
            rootId: 'root',
            nodes: {},
            plans: {},
            certifications: {},
            proposals: {},
            transactionJournals: {},
            proposalImpacts: {},
            codexLinks: {},
            synopsisTemplates: {},
            createdAt: '',
            updatedAt: '',
          }),
          onChange: vi.fn(() => () => undefined),
          createNode: vi.fn().mockResolvedValue(undefined),
          updateNode: vi.fn().mockResolvedValue(undefined),
          deleteNode: vi.fn().mockResolvedValue(undefined),
          applyItems: vi.fn().mockResolvedValue(undefined),
          acknowledgeImpacts: vi.fn().mockResolvedValue(undefined),
          resolveProposal: vi.fn().mockResolvedValue(undefined),
          revertProposal: vi.fn().mockResolvedValue(undefined),
          chapterPreviews: vi.fn().mockResolvedValue([]),
          runOutliner: vi.fn().mockResolvedValue({ runId: 'run-1' }),
          cancelOutliner: vi.fn().mockResolvedValue(undefined),
          certify: vi.fn().mockResolvedValue(undefined),
          onOutlinerComplete: vi.fn(() => () => undefined),
          onOutlinerFailed: vi.fn(() => () => undefined),
        },
        scratchpad: {
          load: vi.fn().mockResolvedValue({ notes: '' }),
          save: vi.fn().mockResolvedValue(undefined),
          onChange: vi.fn(() => () => undefined),
        },
        codex: {
          list: vi.fn().mockResolvedValue([]),
          upsert: vi.fn().mockResolvedValue(undefined),
          delete: vi.fn().mockResolvedValue(undefined),
          onChange: vi.fn(() => () => undefined),
        },
        pipeline: {
          status: vi.fn().mockResolvedValue(undefined),
          listBookBibleDrafts: vi.fn().mockResolvedValue({
            drafts: [{
              index: 1,
              status: 'final',
              createdAt: '2026-08-06T00:00:00.000Z',
              activeRevision: 1,
              revisionCount: 1,
              hasWorkingDraft: false,
            }],
            finalIndex: 1,
            nextIndex: 2,
          }),
          readBookBibleDraft: vi.fn().mockResolvedValue({
            index: 1,
            status: 'final',
            architectOutput: {
              storyFrame: '最终 Story Frame',
              volumeMap: '最终卷纲',
              roles: '最终角色',
              bookRules: '最终规则',
              pendingHooks: '最终伏笔',
            },
            auditReport: null,
            createdAt: '2026-08-06T00:00:00.000Z',
            activeRevision: 1,
            finalRevision: 1,
            revisions: [{
              version: 1,
              label: '初稿',
              content: {
                storyFrame: '最终 Story Frame',
                volumeMap: '最终卷纲',
                roles: '最终角色',
                bookRules: '最终规则',
                pendingHooks: '最终伏笔',
              },
              createdAt: '2026-08-06T00:00:00.000Z',
              source: 'architect',
            }],
          }),
          readWorkingSidecar: vi.fn().mockResolvedValue(null),
        },
        liveRuns: {
          list: vi.fn().mockResolvedValue({ snapshotVersion: 0, runs: [] }),
          onChanged: vi.fn(() => () => {}),
          command: vi.fn().mockResolvedValue({ kind: 'disabled', reason: 'test' }),
        },
        events: {
          onPipelinePhase: vi.fn(() => () => {}),
          onRunCompleted: vi.fn(() => () => {}),
          onRunEnded: vi.fn(() => () => {}),
          onRunPurged: vi.fn(() => () => {}),
          onRunError: vi.fn(() => () => {}),
          onBookBibleRunStage: vi.fn(() => () => {}),
          onPipelineStream: vi.fn(() => () => {}),
          onBookBibleDraftCreated: vi.fn(() => () => {}),
          onBookBibleDraftAudited: vi.fn(() => () => {}),
          onBookBibleFinalSet: vi.fn(() => () => {}),
          onBookBibleDraftDeleted: vi.fn(() => () => {}),
          onBookBibleMarkerUpdated: vi.fn(() => () => {}),
          onBookBibleSynopsisStatus: vi.fn(() => () => {}),
          onBookBibleSectionCompleted: vi.fn(() => () => {}),
          onBookBibleSectionProgress: vi.fn(() => () => {}),
          onBookBibleRevisionOperation: vi.fn(() => () => {}),
          onBookBibleRevisionDone: vi.fn(() => () => {}),
        },
      },
      writable: true,
      configurable: true,
    })
  })
  afterEach(() => {
    delete (window as unknown as { muses?: unknown }).muses
  })

  it('rerender with STABLE onCloseOutlineWorkshop (useCallback) does NOT close the workshop when bookId is unchanged', () => {
    // Simulates App's useCallback — the same callback identity across
    // renders. CanvasView's bookId-reset effect deps are
    // [current?.bookId, onCloseOutlineWorkshop]; with stable identity the
    // effect only fires when bookId changes, NOT on every re-render.
    // If App passed inline arrows (new identity each render), the workshop
    // would close instantly — this test guards against that regression.
    const stableOnClose = vi.fn()
    const baseProps = {
      activeSessionId: null as string | null,
      onToggleRightSidebar: vi.fn(),
      isRightSidebarVisible: true,
      onTogglePipeline: vi.fn(),
      isPipelineOpen: false,
      isRoutingOpen: false,
      onToggleRouting: vi.fn(),
      onBeginChapter: vi.fn(),
      runInFlight: false,
      onOpenBookPicker: vi.fn(),
      onOpenNewBookWizard: vi.fn(),
      onOpenSettings: vi.fn(),
      noActiveSessionProps: {
        scope: { kind: 'book' as const, bookId: 'book-1' },
        refs: [],
        onOpenSession: vi.fn(),
        onNewSession: vi.fn(),
      },
      onAdopt: vi.fn(),
      outlineWorkshopOpen: true,
      onOpenOutlineWorkshop: vi.fn(),
      onCloseOutlineWorkshop: stableOnClose,
    }
    const { rerender } = render(
      <OutlinerRunProvider bookId="book-1">
        <CanvasView {...baseProps} />
      </OutlinerRunProvider>,
    )
    // The mount effect fires once on mount (calls onClose once — expected).
    // Clear it so we only count re-render triggers.
    stableOnClose.mockClear()
    // Rerender with the SAME callback identity (useCallback behavior).
    // The effect should NOT fire again because bookId hasn't changed.
    rerender(
      <OutlinerRunProvider bookId="book-1">
        <CanvasView {...baseProps} />
      </OutlinerRunProvider>,
    )
    expect(stableOnClose).not.toHaveBeenCalled()
  })

  it('reopens the actual Architect workshop after writing starts and does not auto-close it', async () => {
    const stableOnClose = vi.fn()
    const { container } = render(
      <OutlinerRunProvider bookId="book-1">
        <CanvasView
          activeSessionId="session-1"
          onToggleRightSidebar={vi.fn()}
          isRightSidebarVisible
          onTogglePipeline={vi.fn()}
          isPipelineOpen={false}
          isRoutingOpen={false}
          onToggleRouting={vi.fn()}
          onBeginChapter={vi.fn()}
          runInFlight={false}
          onOpenBookPicker={vi.fn()}
          onOpenNewBookWizard={vi.fn()}
          onOpenSettings={vi.fn()}
          noActiveSessionProps={{
            scope: { kind: 'book', bookId: 'book-1' },
            refs: [],
            onOpenSession: vi.fn(),
            onNewSession: vi.fn(),
          }}
          onAdopt={vi.fn()}
          outlineWorkshopOpen={false}
          onOpenOutlineWorkshop={vi.fn()}
          onCloseOutlineWorkshop={stableOnClose}
        />
      </OutlinerRunProvider>,
    )
    stableOnClose.mockClear()

    fireEvent.click(screen.getByRole('button', { name: '重审设定稿' }))

    await waitFor(() => {
      expect(container.querySelector('.aw-workshop')).toBeInTheDocument()
    })
    expect(container.querySelector('.aw-title')).toHaveTextContent('Test Book')
    expect(stableOnClose).not.toHaveBeenCalled()
    await waitFor(() => expect(container.querySelector('.aw-workshop')).toBeInTheDocument())
  })

  it('keeps pre-final workspace navigation and lets the author leave and re-enter the Workshop', async () => {
    mockHasBookBible = false
    mockCurrentChapter = null
    vi.mocked(window.muses!.pipeline.listBookBibleDrafts).mockResolvedValue({
      drafts: [{
        index: 1,
        status: 'audited',
        createdAt: '2026-08-06T00:00:00.000Z',
        activeRevision: 1,
        revisionCount: 1,
        hasWorkingDraft: false,
        auditPassed: true,
        auditTotalScore: 84,
      }],
      finalIndex: null,
      nextIndex: 2,
    })
    vi.mocked(window.muses!.pipeline.readBookBibleDraft).mockResolvedValue({
      index: 1,
      status: 'audited',
      architectOutput: {
        storyFrame: '已审阅 Story Frame',
        volumeMap: '已审阅卷纲',
        roles: '已审阅角色',
        bookRules: '已审阅规则',
        pendingHooks: '已审阅伏笔',
      },
      auditReport: null,
      createdAt: '2026-08-06T00:00:00.000Z',
      activeRevision: 1,
      revisions: [{
        version: 1,
        label: '初稿',
        content: {
          storyFrame: '已审阅 Story Frame',
          volumeMap: '已审阅卷纲',
          roles: '已审阅角色',
          bookRules: '已审阅规则',
          pendingHooks: '已审阅伏笔',
        },
        createdAt: '2026-08-06T00:00:00.000Z',
        source: 'architect',
      }],
    })

    const onOpenOutlineWorkshop = vi.fn()
    const { container } = render(
      <OutlinerRunProvider bookId="book-1">
        <CanvasView
          activeSessionId="session-1"
          onToggleRightSidebar={vi.fn()}
          isRightSidebarVisible
          onTogglePipeline={vi.fn()}
          isPipelineOpen={false}
          isRoutingOpen={false}
          onToggleRouting={vi.fn()}
          onBeginChapter={vi.fn()}
          runInFlight={false}
          onOpenBookPicker={vi.fn()}
          onOpenNewBookWizard={vi.fn()}
          onOpenSettings={vi.fn()}
          noActiveSessionProps={{
            scope: { kind: 'book', bookId: 'book-1' },
            refs: [],
            onOpenSession: vi.fn(),
            onNewSession: vi.fn(),
          }}
          onAdopt={vi.fn()}
          outlineWorkshopOpen={false}
          onOpenOutlineWorkshop={onOpenOutlineWorkshop}
          onCloseOutlineWorkshop={vi.fn()}
        />
      </OutlinerRunProvider>,
    )

    await waitFor(() => expect(container.querySelector('.aw-workshop')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: '重审设定稿' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '大纲工坊' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '秘典' })).toBeInTheDocument()

    fireEvent.click(await screen.findByRole('button', { name: '返回写作' }))
    await waitFor(() => expect(container.querySelector('.aw-workshop')).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '重审设定稿' }))
    await waitFor(() => expect(container.querySelector('.aw-workshop')).toBeInTheDocument())
  })
})
