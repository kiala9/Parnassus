// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, it, expect } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { UnkeptEditsCard } from './UnkeptEditsCard'
import type { EditOpCard } from './boards-view'

afterEach(cleanup)

const op = (over: Partial<EditOpCard> & Pick<EditOpCard, 'opId'>): EditOpCard => ({
  seq: 1,
  attemptId: 'attempt-000002',
  state: 'applied',
  tool: 'replace_range',
  issueIds: [],
  summary: '',
  ...over,
})

describe('UnkeptEditsCard', () => {
  it('returns null when there is nothing but a finish_revision card', () => {
    const { container } = render(<UnkeptEditsCard ops={[op({ opId: 'op-1', tool: 'finish_revision' })]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('titles by applied/rejected split and expands to a flat, seq-ordered op list', () => {
    render(
      <UnkeptEditsCard
        ops={[
          op({ opId: 'op-2', seq: 5, state: 'failed', summary: '第二条', error: { code: 'old_text_mismatch', message: 'x' } }),
          op({ opId: 'op-1', seq: 2, state: 'applied', summary: '第一条' }),
        ]}
      />,
    )
    expect(screen.getByText(/该稿 1 处改动未保留 · 1 处被拒/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /该稿/ }))
    const intents = screen.getAllByText(/第.条/)
    expect(intents.map((n) => n.textContent)).toEqual(['第一条', '第二条'])
  })

  // §1 / §4.4: this is a discarded draft — no op here is "fixed" in any real
  // sense, so nothing may render the thread-level green dot or 已修 badge
  // that IssueThreadView uses for a landed issue. This is a flat list, never
  // routed through buildIssueThreads/IssueThreadView.
  it('never renders thread furniture (no 已修 badge, no thread dot) even for an applied op', () => {
    const { container } = render(<UnkeptEditsCard ops={[op({ opId: 'op-1', state: 'applied', issueIds: ['issue-ps-001'] })]} />)
    fireEvent.click(screen.getByRole('button', { name: /该稿/ }))
    expect(screen.queryByText('已修')).not.toBeInTheDocument()
    expect(container.querySelector('.tx-th')).toBeNull()
    expect(container.querySelector('.tx-th-badge')).toBeNull()
    expect(container.querySelector('.tx-th-node')).toBeNull()
  })

  it('renders issue chips neutrally (no peer/self split) since there is no current thread', () => {
    const { container } = render(
      <UnkeptEditsCard ops={[op({ opId: 'op-1', issueIds: ['issue-ps-001', 'issue-ps-002'] })]} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /该稿/ }))
    const chips = container.querySelectorAll('.tx-op-chip.is-iss')
    expect(chips).toHaveLength(2)
    for (const chip of chips) {
      expect(chip).not.toHaveClass('is-peer')
      expect(chip).not.toHaveClass('is-self')
    }
  })

  it('shows the discarded-draft disclaimer note', () => {
    render(<UnkeptEditsCard ops={[op({ opId: 'op-1' })]} />)
    fireEvent.click(screen.getByRole('button', { name: /该稿/ }))
    expect(screen.getByText('整稿已弃。灰点表示死稿里跑过，不是已修。')).toBeInTheDocument()
  })
})
