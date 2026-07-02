// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react'
import { PipelineRunDrawer } from './PipelineRunDrawer'
import { RunGateProvider } from '../../contexts/run-gate'
import { BoardsModeProvider } from '../../contexts/boards-mode'

const mockResolveRevise = vi.fn()

const mockRunGateValue = {
  state: {} as any,
  rewrittenConflicts: new Set(),
  begin: vi.fn(),
  resolveRevise: (action: any, selectedIssueIds: any) => mockResolveRevise(action, selectedIssueIds),
  abort: vi.fn(),
  takeover: vi.fn(),
  reset: vi.fn(),
  resolveStoryConflict: vi.fn(),
  dismissStoryConflict: vi.fn(),
  revokeStoryConflict: vi.fn(),
}

function render(ui: React.ReactElement) {
  return rtlRender(
    <BoardsModeProvider>
      <RunGateProvider value={mockRunGateValue as any}>
        {ui}
      </RunGateProvider>
    </BoardsModeProvider>
  )
}

afterEach(() => {
  cleanup()
  mockResolveRevise.mockReset()
})

const noop = () => {}

function makeChapterState(overrides: any = {}) {
  return {
    runId: 'r1',
    status: 'running',
    phase: 'composing',
    chapter: 3,
    tokensPrompt: 100,
    tokensCompletion: 200,
    llmCallCount: 5,
    cost: 0.0123,
    costByPhase: {},
    durationMs: 12000,
    logTail: [],
    reviseGate: null,
    error: null,
    chapterPath: 'books/test/ch-03',
    sources: [],
    ...overrides,
  }
}

describe('PipelineRunDrawer', () => {
  it('returns null when both chapter and bookbible state are null', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={null}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('renders ChapterCard when chapterState is provided', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState() as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.chc-card')).toBeInTheDocument()
  })

  it('renders ProgressSection when chapterState is provided', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState() as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.prs-section')).toBeInTheDocument()
  })

  it('renders PipelineCounters with LLM calls + Cost', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState() as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(screen.getByText('LLM calls')).toBeInTheDocument()
    expect(screen.getByText('Cost')).toBeInTheDocument()
    expect(screen.queryByText('Prompt')).not.toBeInTheDocument()
    expect(screen.queryByText('Completion')).not.toBeInTheDocument()
  })

  it('does NOT render OutputsSection when outputs is empty', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState() as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.outs-section')).not.toBeInTheDocument()
  })

  it('does NOT render SourcesSection when sources is empty', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState({ sources: [] }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.srcs-section')).not.toBeInTheDocument()
  })

  it('renders SourcesSection with pills when sources has items', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          sources: [{ kind: 'chapter', label: '第二章' }],
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(screen.getByText('来源')).toBeInTheDocument()
    expect(screen.getByText('章节')).toBeInTheDocument()
  })

  it('renders ReviseGate when reviseGate is present', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'awaiting-revise-decision',
          reviseGate: {
            runId: 'r1',
            auditReport: {
              totalIssues: 1,
              moduleResults: [{ module: 'pacing', passed: false, issueCount: 1, topIssues: ['节奏过快'] }],
            },
          },
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.rev-gate')).toBeInTheDocument()
    expect(screen.getByText('接受现稿')).toBeInTheDocument()
    expect(screen.getByText('运行 Revise')).toBeInTheDocument()
  })

  // Real fix site is App.tsx onResolveRevise adapter — this proves the drawer
  // boundary forwards picker selection to the parent callback.
  it('hides story-conflict cards while revise is running even if warnings persist', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'running',
          phase: 'revising',
          reviseGate: null,
          storyConflictWarnings: [
            {
              id: 'scw-1',
              kind: 'exclusive_state_overlap',
              severity: 'warn',
              subject: '林烬',
              predicateFamily: 'possession',
              oldFactIds: [],
              newFactIds: [],
              chapters: [1, 3],
              explanation: '缺少过渡桥段',
              suggestedAction: '补桥段',
            },
          ],
          continuityAuditDue: false,
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(screen.queryByLabelText('设定冲突')).not.toBeInTheDocument()
    expect(screen.queryByText('采纳本章')).not.toBeInTheDocument()
    expect(screen.queryByText('改本章')).not.toBeInTheDocument()
    expect(screen.queryByText('两说待定')).not.toBeInTheDocument()
  })

  it('shows story-conflict cards during continuity-audit failure fallback while running', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'running',
          phase: 'awaiting_continuity_acceptance',
          reviseGate: null,
          continuityAuditDue: true,
          continuityGate: {
            runId: 'r1',
            chapter: 3,
            phase: 'awaiting_continuity_acceptance',
            pending: {
              failureClass: 'timeout',
              reason: 'Request timed out after 30s',
              chapterRange: { from: 1, to: 3 },
            },
          },
          storyConflictWarnings: [
            {
              id: 'scw-1',
              kind: 'exclusive_state_overlap',
              severity: 'warn',
              subject: '林烬',
              predicateFamily: 'possession',
              oldFactIds: [],
              newFactIds: [],
              chapters: [1, 3],
              explanation: '缺少过渡桥段',
              suggestedAction: '补桥段',
            },
          ],
          storyConflictDecisions: [],
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(screen.getByLabelText('设定冲突')).toBeInTheDocument()
    expect(screen.getByText('采纳本章')).toBeInTheDocument()
    expect(screen.getByText('改本章')).toBeInTheDocument()
    expect(screen.getByText('两说待定')).toBeInTheDocument()
  })

  it('shows story-conflict cards at awaiting-revise-decision', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'awaiting-revise-decision',
          phase: 'awaiting_decisions',
          reviseGate: {
            runId: 'r1',
            chapter: 3,
            auditReport: { totalIssues: 0, moduleResults: [] },
            suggestedReviseMode: 'instruct',
            storyConflictWarnings: [
              {
                id: 'scw-1',
                kind: 'exclusive_state_overlap',
                severity: 'warn',
                subject: '林烬',
                predicateFamily: 'possession',
                oldFactIds: [],
                newFactIds: [],
                chapters: [1, 3],
                explanation: '缺少过渡桥段',
                suggestedAction: '补桥段',
              },
            ],
            riskBrief: { riskLevel: 'low', reasons: [] },
          },
          storyConflictWarnings: [
            {
              id: 'scw-1',
              kind: 'exclusive_state_overlap',
              severity: 'warn',
              subject: '林烬',
              predicateFamily: 'possession',
              oldFactIds: [],
              newFactIds: [],
              chapters: [1, 3],
              explanation: '缺少过渡桥段',
              suggestedAction: '补桥段',
            },
          ],
          storyConflictDecisions: [],
          continuityAuditDue: false,
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(screen.getByLabelText('设定冲突')).toBeInTheDocument()
  })

  it('does NOT render story-conflict cards for a staged run with residual warnings (SP-D luga F2 no-regression)', () => {
    // The legacy drawer's staged state keeps residual storyConflictWarnings
    // (use-begin-chapter reduceStaged does not clear them). SP-D's staged
    // story-conflict rendering must stay BOARD-only; the shared visibility
    // helper must not render staged conflicts in the drawer.
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'staged',
          phase: 'awaiting_decisions',
          storyConflictWarnings: [
            {
              id: 'scw-1',
              kind: 'exclusive_state_overlap',
              severity: 'warn',
              subject: '林烬',
              predicateFamily: 'possession',
              oldFactIds: [],
              newFactIds: [],
              chapters: [1, 3],
              explanation: '缺少过渡桥段',
              suggestedAction: '补桥段',
            },
          ],
          storyConflictDecisions: [],
          continuityAuditDue: false,
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(screen.queryByLabelText('设定冲突')).not.toBeInTheDocument()
  })

  it('forwards selectedIssueIds from ReviseGate picker through onResolveRevise', () => {
    mockResolveRevise.mockClear()
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'awaiting-revise-decision',
          phase: 'awaiting_decisions',
          reviseGate: {
            runId: 'r1',
            chapter: 3,
            auditReport: {
              totalIssues: 2,
              passed: false,
              overallScore: 70,
              moduleResults: [],
            },
            reviseIssues: [
              { id: 'pick-a', severity: 'block', dimension: 'pacing', description: 'issue a' },
              { id: 'pick-b', severity: 'info', dimension: 'voice', description: 'issue b' },
            ],
            suggestedReviseMode: 'spot-fix',
            storyConflictWarnings: [],
            riskBrief: { riskLevel: 'low', reasons: [] },
          },
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    const boxes = screen.getAllByRole('checkbox')
    fireEvent.click(boxes[0]!)
    fireEvent.click(boxes[1]!)
    fireEvent.click(screen.getByRole('button', { name: '运行 Revise' }))
    expect(mockResolveRevise).toHaveBeenCalledWith('run', ['pick-b'])
  })

  it('does not render live revise controls for staged gate snapshots', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'staged',
          phase: 'awaiting_decisions',
          reviseGate: {
            runId: 'r1',
            auditReport: {
              totalIssues: 1,
              moduleResults: [{ module: 'pacing', passed: false, issueCount: 1, topIssues: ['节奏过快'] }],
            },
          },
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.rev-gate')).not.toBeInTheDocument()
    expect(screen.queryByText('接受现稿')).not.toBeInTheDocument()
    expect(screen.queryByText('运行 Revise')).not.toBeInTheDocument()
    expect(screen.getByText('已暂存')).toBeInTheDocument()
  })

  it('does NOT render log tail JSX (deleted in C8)', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState({ logTail: ['line 1', 'line 2'] }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.prd-tail')).not.toBeInTheDocument()
  })

  it('does NOT render inline phases list JSX (extracted to ProgressSection)', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState() as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.prd-phases')).not.toBeInTheDocument()
  })

  it('progress phase click scrolls to matching transcript stage anchor when present', () => {
    const scrollSpy = vi.fn()
    Element.prototype.scrollIntoView = scrollSpy
    const anchor = document.createElement('div')
    anchor.id = 'stage-planning-3'
    document.body.appendChild(anchor)
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({ phase: 'composing' }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    screen.getByRole('button', { name: /跳转到 规划/ }).click()
    expect(scrollSpy).toHaveBeenCalled()
  })

  it('renders staged chapter runs as terminal, not in-progress', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({ status: 'staged', phase: 'planning' }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )

    expect(screen.getByText('已暂存')).toBeInTheDocument()
    expect(screen.queryByText('进行中')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '中止' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '关闭' })).toBeInTheDocument()
  })

  it('dismisses staged chapter runs from the drawer', () => {
    const onDismiss = vi.fn()
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({ status: 'staged', phase: 'planning' }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={onDismiss}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(onDismiss).toHaveBeenCalled()
  })

  // Route-prediction model: the revise loop re-enters the 写作 station in
  // place (打回) — the station relabels to 修订 instead of appending a row.
  it('relabels the 写作 station to 修订 while revising', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({ phase: 'revising' }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(screen.getByText('修订')).toBeInTheDocument()
    expect(screen.queryByText('写作')).not.toBeInTheDocument()
  })

  it('keeps the 写作 label for a run that never revised', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({ phase: 'composing', costByPhase: {} }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(screen.getByText('写作')).toBeInTheDocument()
    expect(screen.queryByText('修订')).not.toBeInTheDocument()
  })

  it('shows the 修订 relabel on a completed run that revised (cost attributed)', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'completed',
          phase: 'completed',
          costByPhase: { revising: 0.004 },
        // expects 修订 relabel via the data-known returned hint
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(screen.getByText('修订')).toBeInTheDocument()
  })

  // Coexistence flow: both gates live at awaiting_decisions — continuity on top,
  // revise below. Backend keeps both resolvers; neither gate suppresses the other.
  it('renders continuity and revise gates side by side when both are pending', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'awaiting-revise-decision',
          phase: 'awaiting_decisions',
          reviseGate: {
            runId: 'r1',
            chapter: 3,
            continuitySettled: false,
            continuityAuditDue: true,
            auditReport: {
              totalIssues: 1,
              moduleResults: [{ module: 'pacing', passed: false, issueCount: 1, topIssues: ['节奏过快'] }],
            },
            storyConflictWarnings: [],
            riskBrief: { riskLevel: 'low', reasons: [] },
          },
          continuityGate: {
            runId: 'r1',
            chapter: 3,
            phase: 'awaiting_decisions',
            pending: {
              issues: [
                {
                  id: 'ci-1',
                  severity: 'warn',
                  kind: 'missing_transition',
                  title: 'sidecar warn',
                  description: '需要作者确认',
                  evidence: [{ chapter: 3, source: 'chapter' }],
                  suggestedAction: '接受或修订',
                },
              ],
              acceptances: [],
              chapterRange: { from: 1, to: 3 },
            },
          },
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )

    const cag = container.querySelector('.cag-gate')
    const rev = container.querySelector('.rev-gate')
    expect(cag).toBeInTheDocument()
    expect(rev).toBeInTheDocument()
    expect(screen.getByText('连续性审计门')).toBeInTheDocument()
    expect(screen.getByText('运行 Revise')).toBeInTheDocument()
    // Continuity card must appear before revise card in DOM order.
    expect(
      cag!.compareDocumentPosition(rev!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  // Legacy park gap (serial continuity / pre-coexistence): phase parks at
  // awaiting_continuity_acceptance before continuity-audit-gate lands — revise
  // resolver is dead, so only the placeholder shows.
  it('surfaces the continuity gate and hides the stale revise gate on the sidecar/revise race', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'awaiting-revise-decision',
          phase: 'awaiting_continuity_acceptance',
          reviseGate: {
            runId: 'r1',
            auditReport: {
              totalIssues: 1,
              moduleResults: [{ module: 'pacing', passed: false, issueCount: 1, topIssues: ['节奏过快'] }],
            },
          },
          continuityGate: {
            runId: 'r1',
            chapter: 3,
            phase: 'awaiting_continuity_acceptance',
            pending: {
              issues: [
                {
                  id: 'ci-1',
                  severity: 'warn',
                  kind: 'missing_transition',
                  title: 'sidecar warn',
                  description: '需要作者确认',
                  evidence: [{ chapter: 3, source: 'chapter' }],
                  suggestedAction: '接受或修订',
                },
              ],
              acceptances: [],
              chapterRange: { from: 1, to: 3 },
            },
          },
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    // Continuity gate shows...
    expect(container.querySelector('.cag-gate')).toBeInTheDocument()
    expect(screen.getByText('连续性审计门')).toBeInTheDocument()
    // ...and the now-dead revise gate is suppressed.
    expect(container.querySelector('.rev-gate')).not.toBeInTheDocument()
    expect(screen.queryByText('运行 Revise')).not.toBeInTheDocument()
  })

  // Sidecar park gap: the SM phase parks at awaiting_continuity_acceptance but
  // the continuity-audit-gate payload hasn't landed yet (continuityGate null).
  // Show the waiting placeholder, suppress the now-dead revise gate.
  it('shows a continuity gate placeholder when phase parks before continuity-audit-gate lands', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'running',
          phase: 'awaiting_continuity_acceptance',
          reviseGate: null,
          continuityGate: null,
          costByPhase: { auditing: 0.01 },
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )

    expect(container.querySelector('.cag-gate-pending')).toBeInTheDocument()
    expect(container.querySelector('.rev-gate')).not.toBeInTheDocument()
    expect(container.querySelector('.cag-gate:not(.cag-gate-pending)')).not.toBeInTheDocument()
    expect(screen.getByText('审计结果')).toBeInTheDocument()
  })

  it('surfaces a pending continuity placeholder in the sidecar park gap before payload arrives', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'awaiting-revise-decision',
          phase: 'awaiting_continuity_acceptance',
          reviseGate: {
            runId: 'r1',
            auditReport: {
              totalIssues: 1,
              moduleResults: [{ module: 'pacing', passed: false, issueCount: 1, topIssues: ['节奏过快'] }],
            },
          },
          continuityGate: null,
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )

    expect(container.querySelector('.cag-gate-pending')).toBeInTheDocument()
    expect(container.querySelector('.rev-gate')).not.toBeInTheDocument()
    expect(container.querySelector('.cag-gate:not(.cag-gate-pending)')).not.toBeInTheDocument()
  })

  it('shows the revise gate when a lingering continuity gate has a cleared (null) payload', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'awaiting-revise-decision',
          phase: 'awaiting_decisions',
          reviseGate: {
            runId: 'r1',
            auditReport: {
              totalIssues: 1,
              moduleResults: [{ module: 'pacing', passed: false, issueCount: 1, topIssues: ['节奏过快'] }],
            },
          },
          continuityGate: {
            runId: 'r1',
            chapter: 3,
            phase: 'awaiting_continuity_acceptance',
            pending: null,
          },
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.rev-gate')).toBeInTheDocument()
    expect(screen.getByText('运行 Revise')).toBeInTheDocument()
    expect(container.querySelector('.cag-gate')).not.toBeInTheDocument()
  })

  it('surfaces a continuity-only gate when revise gate is absent at awaiting_decisions', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'running',
          phase: 'awaiting_decisions',
          reviseGate: null,
          continuityGate: {
            runId: 'r1',
            chapter: 3,
            phase: 'awaiting_decisions',
            pending: {
              issues: [
                {
                  id: 'ci-1',
                  severity: 'info',
                  kind: 'show_vs_tell',
                  title: 'comment',
                  description: '保留关键悬念句',
                  evidence: [{ chapter: 3, source: 'chapter' }],
                  suggestedAction: '保留',
                },
              ],
              acceptances: [],
              chapterRange: { from: 1, to: 3 },
            },
          },
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )

    expect(container.querySelector('.cag-gate')).toBeInTheDocument()
    expect(screen.getByText('连续性审计门')).toBeInTheDocument()
    expect(container.querySelector('.cag-gate-pending')).not.toBeInTheDocument()
    expect(container.querySelector('.rev-gate')).not.toBeInTheDocument()
  })

  // Race: the common audit returns before the continuity sidecar. The revise
  // gate shows with continuity unsettled but no continuity gate above to act on
  // — the hint must say "等待…", not "请先处理上方连贯性" (nothing is up there yet).
  it('shows a waiting-for-continuity hint on the revise gate when the continuity audit has not returned', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'awaiting-revise-decision',
          phase: 'awaiting_decisions',
          reviseGate: {
            runId: 'r1',
            continuitySettled: false,
            continuityAuditDue: true,
            auditReport: {
              totalIssues: 1,
              moduleResults: [{ module: 'pacing', passed: false, issueCount: 1, topIssues: ['节奏过快'] }],
            },
          },
          continuityGate: null,
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )

    expect(screen.getByText('等待连续性审计返回…')).toBeInTheDocument()
    expect(screen.queryByText('请先处理上方连贯性')).not.toBeInTheDocument()
  })

  // SP3 Phase C: once issues are handed to the reviser and the run is actively
  // revising, the continuity gate must disappear (it reappears at the next
  // decision point). A gate you cannot action mid-revise reads as a ghost.
  it('hides the continuity gate while the reviser is running (phase revising)', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'running',
          phase: 'revising',
          reviseGate: null,
          continuityGate: {
            runId: 'r1',
            chapter: 3,
            phase: 'awaiting_decisions',
            delegatedContinuityIssueIds: ['ci-1'],
            pending: {
              issues: [
                {
                  id: 'ci-1',
                  severity: 'warn',
                  kind: 'missing_transition',
                  title: 'sidecar warn',
                  description: '需要作者确认',
                  evidence: [{ chapter: 3, source: 'chapter' }],
                  suggestedAction: '接受或修订',
                },
              ],
              acceptances: [],
              chapterRange: { from: 1, to: 3 },
            },
          },
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )

    expect(container.querySelector('.cag-gate')).not.toBeInTheDocument()
    expect(screen.queryByText('连续性审计门')).not.toBeInTheDocument()
  })
})
