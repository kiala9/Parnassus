// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, it, expect } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { EditOpRow } from './EditOpCard'
import type { EditOpCard } from './boards-view'
import type { OpOccurrence } from './edit-op-threads'
import type { OpSummary } from './edit-op-summary'
import { summarizeOp } from './edit-op-summary'

afterEach(cleanup)

const baseCard = (over: Partial<EditOpCard> = {}): EditOpCard => ({
  opId: 'op-1',
  seq: 1,
  attemptId: 'attempt-000002',
  state: 'applied',
  tool: 'replace_range',
  issueIds: ['issue-ps-001'],
  summary: '补过渡句',
  range: { baselineRevision: 'sha256:a', lineStart: 3, lineEnd: 4, charStart: 0, charEnd: 10 },
  oldSnippet: '旧片段',
  newSnippet: '新片段',
  ...over,
})

const occOf = (card: EditOpCard, over: Partial<OpOccurrence> = {}): OpOccurrence => ({
  card,
  retries: 1,
  occurrence: 0,
  issueIds: [...card.issueIds].sort(),
  ...over,
})

function renderRow(
  card: EditOpCard,
  opts: { occ?: Partial<OpOccurrence>; summary?: OpSummary; selfIssueId?: string | null } = {},
) {
  const occ = occOf(card, opts.occ)
  const summary = opts.summary ?? summarizeOp(card)
  const selfIssueId = 'selfIssueId' in opts ? opts.selfIssueId! : 'issue-ps-001'
  return render(<EditOpRow occ={occ} summary={summary} selfIssueId={selfIssueId} />)
}

describe('EditOpRow', () => {
  it('maps tool labels and line range, and marks state on the row', () => {
    const { container, rerender } = renderRow(baseCard({ state: 'applied' }))
    expect(screen.getByText('替换')).toBeInTheDocument()
    expect(screen.getByText('L3–4')).toBeInTheDocument()
    expect(container.querySelector('.tx-op-row')).toHaveClass('is-applied')

    const occ = occOf(baseCard({ tool: 'insert', state: 'running', newSnippet: '新' }))
    rerender(
      <EditOpRow
        occ={occ}
        summary={summarizeOp(occ.card)}
        selfIssueId="issue-ps-001"
      />,
    )
    expect(screen.getByText('插入')).toBeInTheDocument()
    expect(container.querySelector('.tx-op-row')).toHaveClass('is-running')
  })

  it('collapses a single-line range to L3 (no dash)', () => {
    renderRow(baseCard({
      range: { baselineRevision: 'sha256:a', lineStart: 3, lineEnd: 3, charStart: 0, charEnd: 4 },
    }))
    expect(screen.getByText('L3')).toBeInTheDocument()
  })

  it('applied renders a dot with no state-text chip; other states render one', () => {
    const { container, rerender } = renderRow(baseCard({ state: 'applied' }))
    expect(container.querySelector('.card-badge')).toBeNull()

    const skipped = baseCard({ state: 'skipped' })
    rerender(<EditOpRow occ={occOf(skipped)} summary={summarizeOp(skipped)} selfIssueId="issue-ps-001" />)
    expect(screen.getByText('已跳过')).toHaveClass('card-badge', 'card-badge--neutral')
  })

  it('maps every non-applied state to the shared lifecycle badge axis', () => {
    const states = [
      ['proposed', '待执行', 'info'],
      ['running', '执行中', 'info'],
      ['failed', '失败', 'fail'],
      ['skipped', '已跳过', 'neutral'],
    ] as const

    for (const [state, label, modifier] of states) {
      const card = baseCard({ state })
      const { unmount } = renderRow(card)
      expect(screen.getByText(label)).toHaveClass('card-badge', `card-badge--${modifier}`)
      unmount()
    }
  })

  it('failed state shows the human error text as the state chip, not the raw code', () => {
    const card = baseCard({ state: 'failed', error: { code: 'old_text_mismatch', message: 'oldText not found' } })
    const { container } = renderRow(card)
    const chip = screen.getByText('原文没对上')
    expect(chip).toHaveClass('card-badge', 'card-badge--fail')
    expect(chip).toHaveAttribute('title', 'old_text_mismatch: oldText not found')
    expect(container).not.toHaveTextContent('oldText not found')
  })

  it('unknown error code falls back to the raw string on the state chip', () => {
    const card = baseCard({ state: 'failed', error: { code: 'guard_failed', message: 'range out of bounds' } })
    renderRow(card)
    expect(screen.getByText('guard_failed')).toHaveAttribute('title', 'guard_failed: range out of bounds')
  })

  it('retries > 1 renders an ×n badge carrying the raw error as its title', () => {
    const card = baseCard({ state: 'failed', error: { code: 'old_text_mismatch', message: 'oldText not found' } })
    renderRow(card, { occ: { retries: 3 } })
    expect(screen.getByText('×3')).toHaveAttribute('title', 'old_text_mismatch: oldText not found')
  })

  it('renders co-membership chips with peer before self, and never lets self collide with peer styling', () => {
    const card = baseCard({ issueIds: ['issue-ps-001', 'issue-ps-002'] })
    const { container } = renderRow(card, { occ: { issueIds: ['issue-ps-001', 'issue-ps-002'] }, selfIssueId: 'issue-ps-002' })
    const chips = container.querySelectorAll('.tx-op-chip.is-iss')
    expect(chips).toHaveLength(2)
    expect(chips[0]).toHaveTextContent('issue-ps-001')
    expect(chips[0]).toHaveClass('is-peer')
    expect(chips[0]).toHaveAttribute('title', '也属于 issue-ps-001')
    expect(chips[1]).toHaveTextContent('issue-ps-002')
    expect(chips[1]).toHaveClass('is-self')
  })

  it('selfIssueId null (flat/UnkeptEditsCard path) renders every issue chip neutrally', () => {
    const card = baseCard({ issueIds: ['issue-ps-001', 'issue-ps-002'] })
    const { container } = renderRow(card, { occ: { issueIds: ['issue-ps-001', 'issue-ps-002'] }, selfIssueId: null })
    const chips = container.querySelectorAll('.tx-op-chip.is-iss')
    expect(chips).toHaveLength(2)
    for (const chip of chips) {
      expect(chip).not.toHaveClass('is-peer')
      expect(chip).not.toHaveClass('is-self')
    }
  })

  it('occurrence > 0 renders the ↻ marker and defaults evidence to collapsed', () => {
    const card = baseCard()
    const { container } = renderRow(card, { occ: { occurrence: 1 } })
    expect(container.querySelector('.tx-op-dup')).toBeInTheDocument()
    expect(container.querySelector('.tx-op-ev')).toBeNull()
  })

  it('expandable === false renders no chevron and no evidence (absence assertion)', () => {
    // short delete, no error: summarizeOp says expandable=false
    const { newSnippet: _n, ...deleteOp } = baseCard({ tool: 'delete', oldSnippet: '短句' })
    const card = deleteOp
    const { container } = renderRow(card, { summary: summarizeOp(card) })
    expect(container.querySelector('.tx-op-chev')).toBeNull()
    expect(container.querySelector('button.tx-op-head')).toBeNull()
    fireEvent.click(container.querySelector('.tx-op-head')!)
    expect(container.querySelector('.tx-op-ev')).toBeNull()
  })

  it('expanding a replace_range shows the full old/new lines, blank lines as ¶', () => {
    const card = baseCard({ oldSnippet: '第一行\n\n第三行', newSnippet: '合并行' })
    const { container } = renderRow(card)
    fireEvent.click(screen.getByRole('button'))
    const lines = container.querySelectorAll('.tx-op-ev-line')
    expect(lines).toHaveLength(4)
    expect(lines[0]).toHaveTextContent('第一行')
    expect(lines[0]).toHaveClass('rx-del-line')
    expect(lines[1]!.querySelector('.tx-op-ev-blank')).toHaveTextContent('¶')
    expect(lines[2]).toHaveTextContent('第三行')
    expect(lines[3]).toHaveTextContent('合并行')
    expect(lines[3]).toHaveClass('rx-ins-new')
  })

  it('expanding a failed op shows the human error line, not the old/new diff', () => {
    const card = baseCard({
      state: 'failed',
      error: { code: 'ambiguous_old_text', message: 'multiple matches' },
    })
    const { container } = renderRow(card)
    fireEvent.click(screen.getByRole('button'))
    expect(container.querySelector('.tx-op-ev-why')).toHaveTextContent('原文有多处匹配')
    expect(container.querySelector('.tx-op-ev-why')).toHaveAttribute('title', 'ambiguous_old_text: multiple matches')
    expect(container.querySelector('.rx-del-line')).toBeNull()
  })

  it('renders summary pills with −/+ prefix and full text on title', () => {
    const card = baseCard({ oldSnippet: '不是人声', newSnippet: '，' })
    renderRow(card)
    const pill = screen.getByText('−不是人声')
    expect(pill).toHaveClass('is-del')
    expect(pill).toHaveAttribute('title', '不是人声')
  })

  // boss 2026-07-09: 「revise card 这尊大佛赶紧请走吧，卡片套卡片真是"天才"设计」
  // The row must stay flat — no card, no nested diff boxes, ever again.
  it('never renders the retired nested-card shells', () => {
    const { container } = renderRow(baseCard())
    const dead = [
      '.tx-op-card',
      '.tx-op-top',
      '.tx-op-diffs',
      '.tx-op-diff',
      '.tx-op-diff-sep',
      '.tx-op-summary',
      '.tx-op-issue-list',
    ]
    for (const sel of dead) {
      expect(container.querySelector(sel), `${sel} must not come back`).toBeNull()
    }
  })
})
