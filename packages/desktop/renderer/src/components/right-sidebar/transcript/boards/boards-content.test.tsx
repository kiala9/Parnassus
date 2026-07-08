// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { __resetSnapshotCache } from './use-attempt-snapshot'
import type { AuditReport } from '@muses/writing-contracts'
import type { BoardsView } from './boards-view'
import { PlanBoard } from './PlanBoard'
import { ProseBoard } from './ProseBoard'
import { ReviewBoard } from './ReviewBoard'

beforeEach(() => {
  __resetSnapshotCache()
  ;(window as unknown as { muses: unknown }).muses = {
    drafts: { readAttempt: vi.fn().mockResolvedValue({ attemptId: 'a1', revision: 'sha:a', text: 'x' }) },
  }
})

afterEach(cleanup)

const proseBoardProps = {
  bookId: 'book-1',
  chapter: 21,
  live: false,
  selectedAttemptId: null as string | null,
  onSelectAttempt: vi.fn(),
}

const emptyReport = {
  reportId: 'r1',
  generatedAt: '',
  chapter: 1,
  passed: false,
  issues: [
    { id: 'i1', severity: 'warn' as const, dimension: 'x', description: 'd' },
    { id: 'i2', severity: 'block' as const, dimension: 'y', description: 'd2' },
  ],
  summary: '',
  generatedBy: {
    agent: { name: 'auditor' as const, version: '1' },
    promptRef: { agent: 'auditor' as const, version: '1', language: 'zh' as const, domain: 'webnovel' as const },
    model: 'm',
    provider: 'p',
  },
} satisfies AuditReport

describe('board content (presentational)', () => {
  it('ProseBoard focus track renders one cell per attempt with status classes', () => {
    const prose: BoardsView['prose'] = {
      legacy: false,
      attempts: [
        {
          attemptId: 'a1', seq: 0, agent: 'writer', stage: 'writing',
          status: 'committed', label: '稿1', issueIds: [], revision: 'sha:a',
        },
        {
          attemptId: 'a2', seq: 1, agent: 'reviser', stage: 'revising',
          status: 'failed', label: '稿2', issueIds: [], reason: 'guard',
        },
      ],
      editOps: {},
      headAttemptId: 'a1',
      attemptText: {},
      streamingAttemptId: null,
    }
    const { container } = render(<ProseBoard prose={prose} {...proseBoardProps} />)
    // TBO Ship5 E focus track: attempt label is the accessible name; the failed
    // draft is a dim status block, and the selected/last draft is the digit cell.
    expect(screen.getByRole('button', { name: '稿2' })).toHaveClass('is-dead') // failed
    expect(container.querySelector('.pfh-cell.is-current')).toBeInTheDocument()
    expect(container.querySelectorAll('.pfh-cell, .pfh-block')).toHaveLength(2)
  })

  it('ProseBoard shows placeholder when no text available', () => {
    const prose: BoardsView['prose'] = {
      legacy: false,
      attempts: [],
      editOps: {},
      headAttemptId: null,
      attemptText: {},
      streamingAttemptId: null,
    }
    render(<ProseBoard prose={prose} {...proseBoardProps} />)
    expect(screen.getByText('暂无正文')).toBeInTheDocument()
  })

  const minimalView = (over: Partial<BoardsView> = {}): BoardsView => ({
    runId: 'r1',
    bookId: 'book-1',
    chapter: 21,
    status: 'running',
    recordingComplete: true,
    livePhase: null,
    plan: { blocks: [] },
    prose: {
      legacy: false,
      attempts: [{
        attemptId: 'a1', seq: 0, agent: 'writer', stage: 'writing',
        status: 'committed', label: '稿1', issueIds: [], revision: 'sha:a',
      }],
      editOps: {},
      headAttemptId: 'a1',
      attemptText: {},
      streamingAttemptId: null,
    },
    review: { blocks: [], audits: [] },
    faults: [],
    camera: { liveBoard: 'prose' },
    ...over,
  })

  it('ReviewBoard shows stale badge with attempt stamp', () => {
    render(
      <ReviewBoard
        view={minimalView({
          review: {
            blocks: [],
            audits: [{
              seq: 1,
              report: emptyReport,
              againstAttemptId: 'a1',
              stale: true,
            }],
          },
        })}
        onJumpToProse={vi.fn()}
      />,
    )
    // TBO Ship5 T3/v2: a lone stale round is history — open the fold, then
    // expand its summary line to reach the ledger
    fireEvent.click(screen.getByRole('button', { name: /审核历史/ }))
    fireEvent.click(screen.getByRole('button', { name: /展开/ }))
    expect(screen.getByText(/审核 · 对稿1/)).toBeInTheDocument()
    expect(screen.getAllByText('已过期').length).toBeGreaterThan(0)
  })

  it('ReviewBoard hides stale badge when not stale', () => {
    render(
      <ReviewBoard
        view={minimalView({
          review: {
            blocks: [],
            audits: [{
              seq: 1,
              report: emptyReport,
              againstAttemptId: 'a1',
              stale: false,
            }],
          },
        })}
        onJumpToProse={vi.fn()}
      />,
    )
    expect(screen.queryByText(/已过期/)).not.toBeInTheDocument()
  })

  it('PlanBoard falls back to plain text when memo does not parse', () => {
    render(
      <PlanBoard
        live={false}
        blocks={[{
          stage: 'planning',
          agent: 'planner',
          anchorId: 'stage-planning-0',
          t: 0,
          textLines: ['这不是 planner memo', '第二行'],
          hasThinking: false,
          thinkingTokens: 0,
          running: false,
        }]}
      />,
    )
    expect(screen.getByText(/这不是 planner memo/)).toBeInTheDocument()
  })
})
