// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { RunGateProvider } from '../../contexts/run-gate'
import { RunGateStoreProvider } from '../../contexts/run-gate-store'
import { emptySlice } from '../../contexts/gate-slice-reducer'

// SP-D: ConsolePanel's notification feed reads the per-runId gate store.
const seedGates = (v: any): any =>
  v?.state?.runId
    ? new Map([[v.state.runId, { ...emptySlice(v.state.runId), ...v.state }]])
    : undefined
import { OutlinerRunProvider } from './outline-workshop/OutlinerRunContext'
import { ConsolePanel } from './ConsolePanel'
import type { RunState } from '../../hooks/use-begin-chapter'

function makeRunState(overrides: Partial<RunState> = {}): RunState {
  return {
    runId: 'r1',
    status: 'running',
    phase: 'writing',
    chapter: 3,
    tokensPrompt: 0,
    tokensCompletion: 0,
    llmCallCount: 2,
    cost: 0.01,
    costByPhase: {},
    durationMs: 12000,
    logTail: [],
    sources: [],
    reviseGate: null,
    continuityGate: null,
    storyConflictWarnings: [],
    storyConflictDecisions: [],
    riskBrief: { riskLevel: 'low', reasons: [] },
    continuityAuditDue: false,
    continuitySettled: true,
    error: null,
    chapterPath: null,
    ...overrides,
  } as RunState
}

const mockUseContinuityNotifications = vi.fn()
const mockUseOutlinerRunCtx = vi.fn()
const mockUseRuns = vi.fn()
const mockUseLiveRuns = vi.fn()

vi.mock('../../hooks/use-continuity-notifications.js', () => ({
  useContinuityNotifications: () => mockUseContinuityNotifications()
}))
vi.mock('./outline-workshop/OutlinerRunContext.js', () => ({
  useOutlinerRunCtx: () => mockUseOutlinerRunCtx(),
  OutlinerRunProvider: ({ children }: any) => children
}))
vi.mock('./notifications/codex-seed-notification-context.js', () => ({
  CodexSeedNotificationProvider: ({ children }: any) => children,
  useCodexSeedNotification: () => ({
    bookId: null,
    lastOpenedAt: null,
    status: null,
    visible: false,
    refresh: vi.fn(),
    requestSeedImport: vi.fn(),
    dismissSeedLater: vi.fn(),
  }),
}))
vi.mock('./notifications/codex-proposal-notification-context.js', () => ({
  CodexProposalNotificationProvider: ({ children }: any) => children,
  useCodexProposalNotification: () => ({
    bookId: null,
    reviewableProposals: [],
    reload: vi.fn(),
  }),
}))
vi.mock('../../hooks/use-runs.js', () => ({
  useRuns: () => mockUseRuns()
}))
vi.mock('../../hooks/use-live-runs.js', () => ({
  useLiveRuns: () => mockUseLiveRuns()
}))

describe('ConsolePanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseContinuityNotifications.mockReturnValue({
      pendingIntervalSuggestions: [],
      resolveIntervalSuggestion: vi.fn(),
    })
    mockUseOutlinerRunCtx.mockReturnValue({
      pendingProposals: [],
      requestOpenProposal: vi.fn(),
    })
    mockUseRuns.mockReturnValue({
      runs: [],
    })
    mockUseLiveRuns.mockReturnValue({
      runs: [],
    })
  })

  afterEach(() => {
    cleanup()
  })

  const mockGateValue = (stateOverrides: any = {}) => ({
    state: {
      runId: null,
      chapter: null,
      status: 'idle',
      reviseGate: null,
      continuityGate: null,
      storyConflictWarnings: [],
      ...stateOverrides,
    },
    rewrittenConflicts: new Set(),
    begin: vi.fn(),
    resolveRevise: vi.fn(),
    abort: vi.fn(),
    takeover: vi.fn(),
    reset: vi.fn(),
    resolveStoryConflict: vi.fn(),
    dismissStoryConflict: vi.fn(),
    revokeStoryConflict: vi.fn(),
  })

  function renderConsole(gateValue: any) {
    return render(
      <OutlinerRunProvider bookId="b1">
        <RunGateProvider value={gateValue}>
          <RunGateStoreProvider initialGates={seedGates(gateValue)}>
            <ConsolePanel />
          </RunGateStoreProvider>
        </RunGateProvider>
      </OutlinerRunProvider>
    )
  }

  function renderConsoleWithRun(gateValue: any, runState: RunState, onAbort = vi.fn()) {
    return render(
      <OutlinerRunProvider bookId="b1">
        <RunGateProvider value={gateValue}>
          <RunGateStoreProvider initialGates={seedGates(gateValue)}>
            <ConsolePanel runState={runState} onAbort={onAbort} />
          </RunGateStoreProvider>
        </RunGateProvider>
      </OutlinerRunProvider>
    )
  }

  it('renders empty placeholder when no items', () => {
    const val = mockGateValue()
    renderConsole(val)
    expect(screen.getByText('暂无待处理通知')).toBeInTheDocument()
  })

  it('renders a single active card as is-solo and is-primary without pill wrapper', () => {
    const val = mockGateValue({
      runId: 'r1',
      chapter: 3,
      status: 'awaiting-revise-decision',
      reviseGate: {
        runId: 'r1',
        chapter: 3,
        auditReport: {
          totalIssues: 2,
          severityCounts: { block: 2 }
        }
      }
    })
    const { container } = renderConsole(val)
    const card = container.querySelector('.cc-ncard')!
    expect(card).toHaveClass('is-primary')
    expect(card).toHaveClass('is-solo')
    expect(container.querySelector('.cc-pill')).toBeNull() // no pill rendered for solo
    expect(screen.getByText('第3章 审计打回')).toBeInTheDocument()
  })

  it('renders primary + sibling cards, toggling .exp class on pill click', () => {
    mockUseOutlinerRunCtx.mockReturnValue({
      pendingProposals: [{ id: 'p1', createdAt: '2026-06-22T00:00:00Z', items: [] }],
      requestOpenProposal: vi.fn(),
    })
    const val = mockGateValue({
      runId: 'r1',
      chapter: 3,
      status: 'awaiting-revise-decision',
      reviseGate: {
        runId: 'r1',
        chapter: 3,
        auditReport: {
          totalIssues: 2,
          severityCounts: { block: 2 }
        }
      }
    })
    const { container } = renderConsole(val)
    const stack = container.querySelector('.cc-nstack')!
    expect(stack).not.toHaveClass('exp') // initially collapsed

    const pill = container.querySelector('.cc-pill')!
    fireEvent.click(pill)
    expect(stack).toHaveClass('exp') // expanded on click

    fireEvent.click(pill)
    expect(stack).not.toHaveClass('exp') // collapsed on second click
  })

  // ── Ship 2: 放映券 Ticket / blank composition (additive) ──

  it('running run + 0 notifications → renders ticket, not the empty placeholder', () => {
    const { container } = renderConsoleWithRun(
      mockGateValue(),
      makeRunState({ status: 'running', chapter: 3, phase: 'writing' }),
    )
    expect(container.querySelector('.cc-ticket')).not.toBeNull()
    expect(screen.getByText('第 3 章')).toBeInTheDocument()
    expect(screen.queryByText('暂无待处理通知')).toBeNull()
  })

  it('idle run + 0 notifications → renders blank 未有排场', () => {
    renderConsoleWithRun(
      mockGateValue(),
      makeRunState({ status: 'idle', chapter: null, phase: 'idle' }),
    )
    expect(screen.getByText('未有排场')).toBeInTheDocument()
    expect(screen.queryByText('暂无待处理通知')).toBeNull()
  })

  it('notifications + running run → stack and ticket coexist', () => {
    const val = mockGateValue({
      runId: 'r1',
      chapter: 3,
      status: 'awaiting-revise-decision',
      reviseGate: {
        runId: 'r1',
        chapter: 3,
        auditReport: { totalIssues: 2, severityCounts: { block: 2 } },
      },
    })
    const { container } = renderConsoleWithRun(
      val,
      makeRunState({ status: 'awaiting-revise-decision', chapter: 3, phase: 'awaiting_decisions' }),
    )
    expect(container.querySelector('.cc-ncard')).not.toBeNull() // notification stack
    expect(container.querySelector('.cc-ticket')).not.toBeNull() // 放映券
  })

  it('no runState prop (backward compat) + 0 notifications → empty placeholder, no crash', () => {
    renderConsole(mockGateValue())
    expect(screen.getByText('暂无待处理通知')).toBeInTheDocument()
  })
})
