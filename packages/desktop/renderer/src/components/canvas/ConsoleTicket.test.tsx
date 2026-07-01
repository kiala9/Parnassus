// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { ConsoleTicket } from './ConsoleTicket'
import type { RunState } from '../../hooks/use-begin-chapter'

afterEach(cleanup)

function runState(overrides: Partial<RunState> = {}): RunState {
  return {
    runId: 'r1',
    status: 'running',
    phase: 'writing',
    chapter: 3,
    tokensPrompt: 0,
    tokensCompletion: 0,
    llmCallCount: 5,
    cost: 0.0123,
    costByPhase: {},
    durationMs: 23300,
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

describe('ConsoleTicket', () => {
  it('running: shows 第N章 + one current punch hole + cinematic 写作 row (WRITER) & 放映中 stamp', () => {
    const { container } = render(
      <ConsoleTicket
        state={runState({ status: 'running', chapter: 3, phase: 'writing' })}
        onAbort={vi.fn()}
      />,
    )
    expect(screen.getByText('第 3 章')).toBeInTheDocument()
    // punches: exactly one 'now' hole at the current station
    expect(container.querySelectorAll('.cc-hole.now')).toHaveLength(1)
    // cinematic station row: role + label + 放映中 stamp come from <ConsoleStations>
    expect(screen.getByText('写作')).toBeInTheDocument()
    expect(screen.getByText('WRITER')).toBeInTheDocument()
    expect(screen.getByText('放映中')).toBeInTheDocument()
  })

  it('abort: fires onAbort when active, button absent when completed', () => {
    const onAbort = vi.fn()
    const { rerender, container } = render(
      <ConsoleTicket state={runState({ status: 'running' })} onAbort={onAbort} />,
    )
    fireEvent.click(container.querySelector('.cc-tk-abort')!)
    expect(onAbort).toHaveBeenCalledTimes(1)

    rerender(
      <ConsoleTicket
        state={runState({ status: 'completed', phase: 'completed' })}
        onAbort={onAbort}
      />,
    )
    expect(container.querySelector('.cc-tk-abort')).toBeNull()
  })

  it('idle: renders blank 未有排场 with no ticket progress or station rows', () => {
    const { container } = render(
      <ConsoleTicket
        state={runState({ status: 'idle', phase: 'idle', chapter: null })}
        onAbort={vi.fn()}
      />,
    )
    expect(screen.getByText('未有排场')).toBeInTheDocument()
    expect(container.querySelector('.cc-punches')).toBeNull()
    expect(container.querySelector('.prs-section')).toBeNull()
  })

  it('costByPhase flows through ConsoleStations/deriveConsoleStationRows station cost', () => {
    // phase 'writing' puts 'plan' one station in the past (done, non-current)
    // so its cost renders as .cc-pval — the current station shows the 放映中
    // stamp instead of its cost (see ConsoleStations Task 2 spec).
    render(
      <ConsoleTicket
        state={runState({ status: 'running', phase: 'writing', costByPhase: { planning: 0.0021 } })}
        onAbort={vi.fn()}
      />,
    )
    expect(screen.getByText('$0.0021')).toBeInTheDocument()
  })
})
