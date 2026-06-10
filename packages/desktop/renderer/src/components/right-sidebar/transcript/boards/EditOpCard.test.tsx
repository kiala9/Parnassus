// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { EditOpCardView } from './EditOpCard'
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

describe('EditOpCardView', () => {
  it('maps tool labels, line range, and state classes', () => {
    const { container, rerender } = render(<EditOpCardView card={baseCard({ state: 'applied' })} />)
    expect(screen.getByText('替换')).toBeInTheDocument()
    expect(screen.getByText('L3–4')).toBeInTheDocument()
    expect(container.querySelector('.tx-op-card')).toHaveClass('is-applied')

    rerender(<EditOpCardView card={baseCard({ tool: 'insert', state: 'running' })} />)
    expect(screen.getByText('插入')).toBeInTheDocument()
    expect(container.querySelector('.tx-op-card')).toHaveClass('is-running')

    rerender(<EditOpCardView card={baseCard({ tool: 'delete', state: 'failed' })} />)
    expect(screen.getByText('删除')).toBeInTheDocument()
    expect(container.querySelector('.tx-op-card')).toHaveClass('is-failed')
  })

  it('renders old/new snippets with del/ins styling', () => {
    render(<EditOpCardView card={baseCard()} />)
    expect(screen.getByText('旧片段').closest('.tx-op-old')).toBeInTheDocument()
    expect(screen.getByText('新片段').closest('.tx-op-new')).toBeInTheDocument()
    expect(screen.getByText('issue-ps-001')).toBeInTheDocument()
  })

  it('renders finish_revision variant with declared fix count', () => {
    render(
      <EditOpCardView
        card={baseCard({
          tool: 'finish_revision',
          state: 'applied',
          issueIds: ['a', 'b', 'c'],
          summary: 'done',
        })}
      />,
    )
    expect(screen.getByText('完成修订')).toBeInTheDocument()
    expect(screen.getByText('声明修复 3 处')).toBeInTheDocument()
  })

  it('renders a locate button when onLocate is provided and the op has a line anchor', () => {
    const onLocate = vi.fn()
    render(<EditOpCardView card={baseCard()} onLocate={onLocate} />)
    const button = screen.getByRole('button', { name: '定位到正文' })
    fireEvent.click(button)
    expect(onLocate).toHaveBeenCalledTimes(1)
  })

  it('hides the locate button for finish_revision, missing anchors, and missing handler', () => {
    const onLocate = vi.fn()
    const { rerender } = render(
      <EditOpCardView card={baseCard({ tool: 'finish_revision' })} onLocate={onLocate} />,
    )
    expect(screen.queryByRole('button', { name: '定位到正文' })).not.toBeInTheDocument()

    const { range: _range, ...noRange } = baseCard()
    rerender(<EditOpCardView card={noRange as EditOpCard} onLocate={onLocate} />)
    expect(screen.queryByRole('button', { name: '定位到正文' })).not.toBeInTheDocument()

    rerender(<EditOpCardView card={baseCard()} />)
    expect(screen.queryByRole('button', { name: '定位到正文' })).not.toBeInTheDocument()
  })

  it('renders error row for failed ops', () => {
    render(
      <EditOpCardView
        card={baseCard({
          state: 'failed',
          error: { code: 'guard_failed', message: 'range out of bounds' },
        })}
      />,
    )
    expect(screen.getByText('guard_failed: range out of bounds')).toBeInTheDocument()
  })
})
