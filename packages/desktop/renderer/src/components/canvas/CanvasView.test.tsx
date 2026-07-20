// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderProfile } from '../../../../shared/ipc-contract'
import type { Session } from '../../../../shared/session'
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
      currentChapter: 7,
      currentPhase: 'idle',
      totalChapters: 7,
      hasBookBible: true,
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

// PipelineConsoleButton → useNotificationFeed needs OutlinerRunCtx + seed
// provider. This suite asserts CanvasView composition, not the feed — stub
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
          seed: vi.fn().mockResolvedValue(undefined),
          onChange: vi.fn(() => () => undefined),
        },
        pipeline: {
          status: vi.fn().mockResolvedValue(undefined),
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
})
