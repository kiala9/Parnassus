// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { IssueThreadView, threadRangeNote } from './IssueThread'
import { buildIssueThreads } from './edit-op-threads'
import type { EditOpCard } from './boards-view'

afterEach(cleanup)

const card = (over: Partial<EditOpCard> & Pick<EditOpCard, 'opId'>): EditOpCard => ({
  seq: 1,
  attemptId: 'attempt-000002',
  state: 'applied',
  tool: 'replace_range',
  issueIds: [],
  summary: '',
  ...over,
})

describe('threadRangeNote', () => {
  it('omits the range when no op in the thread carries one', () => {
    const [thread] = buildIssueThreads([
      card({ opId: 'op-1', issueIds: ['ps-001'], tool: 'insert', newSnippet: 'x' }),
    ])
    expect(threadRangeNote(thread!)).toBe('1 op')
  })

  it('shows the single range when only one op in the thread carries one', () => {
    const [thread] = buildIssueThreads([
      card({ opId: 'op-1', issueIds: ['ps-001'], tool: 'insert', newSnippet: 'x' }),
      card({
        opId: 'op-2',
        issueIds: ['ps-001'],
        range: { baselineRevision: 'sha256:a', lineStart: 159, lineEnd: 161, charStart: 0, charEnd: 4 },
      }),
    ])
    expect(threadRangeNote(thread!)).toBe('2 op · L159–161')
  })

  it('shows min–max when ranges disagree', () => {
    const [thread] = buildIssueThreads([
      card({
        opId: 'op-1',
        issueIds: ['ps-001'],
        summary: '删除重复描写',
        range: { baselineRevision: 'sha256:a', lineStart: 159, lineEnd: 161, charStart: 0, charEnd: 4 },
      }),
      card({
        opId: 'op-2',
        issueIds: ['ps-001'],
        summary: '统一称呼',
        range: { baselineRevision: 'sha256:a', lineStart: 204, lineEnd: 204, charStart: 0, charEnd: 4 },
      }),
    ])
    expect(threadRangeNote(thread!)).toBe('2 op · L159–204')
  })

  it('collapses a single-line range with no dash', () => {
    const [thread] = buildIssueThreads([
      card({
        opId: 'op-1',
        issueIds: ['co-001'],
        range: { baselineRevision: 'sha256:a', lineStart: 88, lineEnd: 88, charStart: 0, charEnd: 4 },
      }),
    ])
    expect(threadRangeNote(thread!)).toBe('1 op · L88')
  })
})

describe('IssueThreadView', () => {
  it('renders a fixed thread with the green dot + 已修 badge, expanded by default', () => {
    const [thread] = buildIssueThreads([
      card({ opId: 'op-1', issueIds: ['ps-001'], state: 'applied', summary: '补句' }),
    ])
    const { container } = render(<IssueThreadView thread={thread!} />)
    expect(container.querySelector('.tx-th')).toHaveClass('is-fixed')
    expect(container.querySelector('.tx-th')).toHaveClass('is-open')
    expect(screen.getByText('已修')).toBeInTheDocument()
    expect(container.querySelector('.tx-th-body')).toBeInTheDocument()
  })

  it('renders an unlanded thread with 未落地 and collapses on header click', () => {
    const [thread] = buildIssueThreads([
      card({ opId: 'op-1', issueIds: ['co-001'], state: 'failed', error: { code: 'old_text_mismatch', message: 'x' } }),
    ])
    const { container } = render(<IssueThreadView thread={thread!} />)
    expect(container.querySelector('.tx-th')).toHaveClass('is-unlanded')
    expect(screen.getByText('未落地')).toBeInTheDocument()
    expect(container.querySelector('.tx-th-body')).toBeInTheDocument()
    fireEvent.click(container.querySelector('.tx-th-head')!)
    expect(container.querySelector('.tx-th-body')).toBeNull()
    // Regression: collapsed thread must drop `is-open` — the connecting
    // rail (.tx-th.is-open::before) is scoped to it, otherwise the rail
    // overshoots the now-headless-only box and pokes a stray tail below
    // the collapsed row when threads stack (boss-observed "小尾巴").
    expect(container.querySelector('.tx-th')).not.toHaveClass('is-open')
  })

  it('renders the null-issue tail with no dot/badge/note, always expanded', () => {
    const [thread] = buildIssueThreads([
      card({ opId: 'op-1', issueIds: [], state: 'running', summary: '统一称呼' }),
    ])
    const { container } = render(<IssueThreadView thread={thread!} />)
    expect(container.querySelector('.tx-th')).toHaveClass('is-orphan')
    expect(screen.getByText('未挂 issue')).toBeInTheDocument()
    expect(container.querySelector('.tx-th-badge')).toBeNull()
    expect(container.querySelector('.tx-th-node')).toBeNull()
    expect(container.querySelector('.tx-th-head')).toBeNull()
  })

  it('gives a multi-issue op distinct React keys per thread (no duplicate-key warning)', () => {
    const threads = buildIssueThreads([
      card({ opId: 'op-1', issueIds: ['ps-001', 'ps-002'], state: 'applied', summary: '合并句' }),
    ])
    expect(threads).toHaveLength(2)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const thread of threads) {
      render(<IssueThreadView thread={thread} />)
    }
    const keyWarnings = consoleError.mock.calls.filter((c) => String(c[0]).includes('key'))
    expect(keyWarnings).toHaveLength(0)
    consoleError.mockRestore()
  })
})
