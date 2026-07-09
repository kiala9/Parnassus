// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, it, expect } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { EditOpRow } from './EditOpCard'
import type { EditOpCard } from './boards-view'

afterEach(cleanup)

const baseCard = (over: Partial<EditOpCard> = {}): EditOpCard => ({
  opId: 'op-1',
  seq: 1,
  attemptId: 'attempt-000002',
  state: 'applied',
  tool: 'replace_range',
  issueIds: ['ca-revise:car-1:issue-ps-001'],
  summary: '补过渡句',
  range: { baselineRevision: 'sha256:a', lineStart: 3, lineEnd: 4, charStart: 0, charEnd: 10 },
  oldSnippet: '旧片段',
  newSnippet: '新片段',
  ...over,
})

describe('EditOpRow', () => {
  it('maps tool labels, line range, and state classes', () => {
    const { container, rerender } = render(<EditOpRow card={baseCard({ state: 'applied' })} />)
    expect(screen.getByText('替换')).toBeInTheDocument()
    expect(screen.getByText('L3–4')).toBeInTheDocument()
    expect(container.querySelector('.tx-op-row')).toHaveClass('is-applied')

    rerender(<EditOpRow card={baseCard({ tool: 'insert', state: 'running' })} />)
    expect(screen.getByText('插入')).toBeInTheDocument()
    expect(container.querySelector('.tx-op-row')).toHaveClass('is-running')

    rerender(<EditOpRow card={baseCard({ tool: 'delete', state: 'failed' })} />)
    expect(screen.getByText('删除')).toBeInTheDocument()
    expect(container.querySelector('.tx-op-row')).toHaveClass('is-failed')
  })

  it('collapses a single-line range to L3 (no dash)', () => {
    render(
      <EditOpRow
        card={baseCard({
          range: { baselineRevision: 'sha256:a', lineStart: 3, lineEnd: 3, charStart: 0, charEnd: 4 },
        })}
      />,
    )
    expect(screen.getByText('L3')).toBeInTheDocument()
  })

  it('renders the diff as RX lines — struck 原文, gold 新文', () => {
    render(<EditOpRow card={baseCard()} />)
    expect(screen.getByText('旧片段')).toHaveClass('rx-del-line')
    expect(screen.getByText('新片段')).toHaveClass('rx-ins-new')
    expect(screen.getByText('issue-ps-001')).toBeInTheDocument()
  })

  it('omits the missing side: delete has no 新文, insert has no 原文', () => {
    // exactOptionalPropertyTypes: the absent side must be an absent key, not undefined
    const { newSnippet: _n, ...deleteOp } = baseCard({ tool: 'delete' })
    const { oldSnippet: _o, ...insertOp } = baseCard({ tool: 'insert' })

    const { container, rerender } = render(<EditOpRow card={deleteOp} />)
    expect(container.querySelector('.rx-del-line')).toBeInTheDocument()
    expect(container.querySelector('.rx-ins-new')).not.toBeInTheDocument()

    rerender(<EditOpRow card={insertOp} />)
    expect(container.querySelector('.rx-del-line')).not.toBeInTheDocument()
    expect(container.querySelector('.rx-ins-new')).toBeInTheDocument()
  })

  // boss 2026-07-09: 「revise card 这尊大佛赶紧请走吧，卡片套卡片真是"天才"设计」
  // The row must stay flat — no card, no nested diff boxes, ever again.
  it('never renders the retired nested-card shells', () => {
    const { container } = render(<EditOpRow card={baseCard()} />)
    const dead = [
      '.tx-op-card',
      '.tx-op-top',
      '.tx-op-head',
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

  it('renders finish_revision variant with declared fix count and no diff', () => {
    const { container } = render(
      <EditOpRow
        card={baseCard({ tool: 'finish_revision', state: 'applied', issueIds: ['a', 'b', 'c'], summary: 'done' })}
      />,
    )
    expect(screen.getByText('完成修订')).toBeInTheDocument()
    expect(screen.getByText('声明修复 3 处')).toBeInTheDocument()
    expect(container.querySelector('.tx-op-rx')).toBeNull()
    // finish carries no line anchor
    expect(container.querySelector('.tx-op-range')).toBeNull()
  })

  it('renders error row for failed ops', () => {
    render(
      <EditOpRow
        card={baseCard({ state: 'failed', error: { code: 'guard_failed', message: 'range out of bounds' } })}
      />,
    )
    expect(screen.getByText('guard_failed: range out of bounds')).toBeInTheDocument()
  })
})
