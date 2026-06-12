// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { BoardsView } from './boards-view'
import { ProseBoard } from './ProseBoard'
import { __resetSnapshotCache } from './use-attempt-snapshot'

const readAttempt = vi.fn()

const baseProse = (over: Partial<BoardsView['prose']> = {}): BoardsView['prose'] => ({
  legacy: false,
  attempts: [],
  editOps: {},
  headAttemptId: null,
  attemptText: {},
  streamingAttemptId: null,
  ...over,
})

beforeEach(() => {
  __resetSnapshotCache()
  readAttempt.mockReset().mockResolvedValue({
    attemptId: 'attempt-000001',
    revision: 'sha256:a',
    text: '基线第一行\n基线第二行\n基线第三行',
  })
  ;(window as unknown as { muses: unknown }).muses = { drafts: { readAttempt } }
})

afterEach(cleanup)

describe('ProseBoard three states', () => {
  it('renders the version rail as bamboo slips and keeps direct draft selection', () => {
    const onSelect = vi.fn()
    render(
      <ProseBoard
        prose={baseProse({
          attempts: Array.from({ length: 8 }, (_, idx) => ({
            attemptId: `attempt-${String(idx + 1).padStart(6, '0')}`,
            seq: idx,
            agent: idx === 0 ? 'writer' : 'reviser',
            stage: idx === 0 ? 'writing' : 'revising',
            status: 'committed',
            label: `稿${idx + 1}`,
            issueIds: [],
            revision: `sha256:${idx + 1}`,
            ...(idx > 0 ? { parentAttemptId: `attempt-${String(idx).padStart(6, '0')}` } : {}),
          })),
          headAttemptId: 'attempt-000008',
          attemptText: { 'attempt-000002': ['第二稿正文'] },
        })}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={onSelect}
      />,
    )

    expect(screen.getByText('共 8 稿')).toBeInTheDocument()
    expect(document.querySelector('.tx-bamboo-rail')).toHaveClass('is-scrollable')
    expect(document.querySelectorAll('.tx-bamboo-slip')).toHaveLength(8)
    expect(screen.getByRole('button', { name: '稿2' })).toHaveClass('is-selected')
    fireEvent.click(screen.getByRole('button', { name: '稿7' }))
    expect(onSelect).toHaveBeenCalledWith('attempt-000007')
  })

  it('marks edge drafts so a fitted rail can show the selected last slip', () => {
    render(
      <ProseBoard
        prose={baseProse({
          attempts: [1, 2, 3].map((n) => ({
            attemptId: `attempt-00000${n}`,
            seq: n,
            agent: n === 1 ? 'writer' : 'reviser',
            stage: n === 1 ? 'writing' : 'revising',
            status: 'committed',
            label: `稿${n}`,
            issueIds: [],
            revision: `sha256:${n}`,
          })),
          headAttemptId: 'attempt-000003',
        })}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000003"
        onSelectAttempt={vi.fn()}
      />,
    )

    expect(document.querySelector('.tx-bamboo-rail')).toHaveClass('is-fit')
    expect(screen.getByRole('button', { name: '稿1' })).toHaveClass('is-edge-start')
    expect(screen.getByRole('button', { name: '稿3' })).toHaveClass('is-edge-end', 'is-selected')
  })

  it('writing follow mode streams lines with cursor and does not fetch', () => {
    render(
      <ProseBoard
        prose={baseProse({
          attempts: [{
            attemptId: 'attempt-000001', seq: 0, agent: 'writer', stage: 'writing',
            status: 'working', label: '稿1', issueIds: [],
          }],
          streamingAttemptId: 'attempt-000001',
          attemptText: { 'attempt-000001': ['雨落下', '第二行'] },
        })}
        bookId="book-1"
        chapter={21}
        live
        selectedAttemptId={null}
        onSelectAttempt={vi.fn()}
      />,
    )

    expect(screen.getByText('雨落下')).toBeInTheDocument()
    expect(document.querySelector('.tx-line-cursor')).toBeInTheDocument()
    expect(readAttempt).not.toHaveBeenCalled()
  })

  it('revising follow pins baseline, fetches parent, and anchors cards inline', async () => {
    render(
      <ProseBoard
        prose={baseProse({
          attempts: [
            {
              attemptId: 'attempt-000001', seq: 0, agent: 'writer', stage: 'writing',
              status: 'committed', label: '稿1', issueIds: [], revision: 'sha256:a',
            },
            {
              attemptId: 'attempt-000002', seq: 1, agent: 'reviser', stage: 'revising',
              status: 'working', label: '稿2', issueIds: [],
              parentAttemptId: 'attempt-000001',
            },
          ],
          headAttemptId: 'attempt-000001',
          editOps: {
            'attempt-000002': [
              {
                opId: 'op-1', seq: 2, attemptId: 'attempt-000002', state: 'applied',
                tool: 'replace_range', issueIds: ['issue-1'], summary: '行内改动',
                range: { baselineRevision: 'sha256:a', lineStart: 2, lineEnd: 2, charStart: 0, charEnd: 4 },
              },
              {
                opId: 'op-2', seq: 3, attemptId: 'attempt-000002', state: 'proposed',
                tool: 'insert', issueIds: [], summary: '尾部改动',
              },
            ],
          },
        })}
        bookId="book-1"
        chapter={21}
        live
        selectedAttemptId={null}
        onSelectAttempt={vi.fn()}
      />,
    )

    await waitFor(() => expect(readAttempt).toHaveBeenCalledWith({
      bookId: 'book-1',
      chapter: 21,
      attemptId: 'attempt-000001',
    }))
    await waitFor(() => expect(screen.getByText('基线第一行')).toBeInTheDocument())
    expect(screen.getByText('行内改动')).toBeInTheDocument()
    expect(screen.getByText('未定位改动')).toBeInTheDocument()
    expect(screen.getByText('尾部改动')).toBeInTheDocument()
  })

  it('post-mortem failed selection shows banner, baseline, inline cards, and fires onSelectAttempt', async () => {
    const onSelect = vi.fn()
    render(
      <ProseBoard
        prose={baseProse({
          attempts: [
            {
              attemptId: 'attempt-000001', seq: 0, agent: 'writer', stage: 'writing',
              status: 'committed', label: '稿1', issueIds: [], revision: 'sha256:a',
            },
            {
              attemptId: 'attempt-000002', seq: 1, agent: 'reviser', stage: 'revising',
              status: 'failed', label: '稿2', issueIds: [], reason: 'guard_failed',
              parentAttemptId: 'attempt-000001',
            },
          ],
          headAttemptId: 'attempt-000001',
          editOps: {
            'attempt-000002': [{
              opId: 'op-1', seq: 2, attemptId: 'attempt-000002', state: 'failed',
              tool: 'replace_range', issueIds: [], summary: '失败改动',
              range: { baselineRevision: 'sha256:a', lineStart: 1, lineEnd: 1, charStart: 0, charEnd: 4 },
              error: { code: 'guard_failed', message: 'out of range' },
            }],
          },
        })}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={onSelect}
      />,
    )

    // ch27 2026-06-12: dead-round text = parent text, so the banner must say
    // so explicitly instead of dumping the raw reason.
    await waitFor(() => expect(
      screen.getByText(/本稿修订失败 · 正文显示上一稿原文：guard_failed/),
    ).toBeInTheDocument())
    expect(screen.getByText('失败改动')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '稿2' }))
    expect(onSelect).toHaveBeenCalledWith('attempt-000002')
    // The badge follows the SELECTED attempt (稿2), not the parent viewport
    // (稿1) the failed round resolves its text to.
    const badge = document.querySelector('.tx-draft-current')
    expect(badge?.textContent).toContain('2')
  })

  it('committed selection fetches own snapshot and collapses cards instead of inline', async () => {
    readAttempt.mockResolvedValue({
      attemptId: 'attempt-000002',
      revision: 'sha256:b',
      text: '成稿A\n成稿B',
    })
    const onSelect = vi.fn()
    const prose = baseProse({
      attempts: [
        {
          attemptId: 'attempt-000001', seq: 0, agent: 'writer', stage: 'writing',
          status: 'committed', label: '稿1', issueIds: [], revision: 'sha256:a',
        },
        {
          attemptId: 'attempt-000002', seq: 1, agent: 'reviser', stage: 'revising',
          status: 'committed', label: '稿2', issueIds: [], revision: 'sha256:b',
          parentAttemptId: 'attempt-000001',
        },
      ],
      headAttemptId: 'attempt-000002',
      editOps: {
        'attempt-000002': [{
          opId: 'op-1', seq: 2, attemptId: 'attempt-000002', state: 'applied',
          tool: 'replace_range', issueIds: [], summary: '已折叠改动',
          range: { baselineRevision: 'sha256:a', lineStart: 1, lineEnd: 1, charStart: 0, charEnd: 4 },
        }],
      },
    })
    const { rerender } = render(
      <ProseBoard
        prose={prose}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId={null}
        onSelectAttempt={onSelect}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '稿2' }))
    expect(onSelect).toHaveBeenCalledWith('attempt-000002')

    rerender(
      <ProseBoard
        prose={prose}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={onSelect}
      />,
    )

    await waitFor(() => expect(readAttempt).toHaveBeenCalledWith({
      bookId: 'book-1',
      chapter: 21,
      attemptId: 'attempt-000002',
    }))
    expect(screen.getByText('本稿改动 1 处')).toBeInTheDocument()
    const collapsedBody = document.querySelector('.tx-op-collapsed-body')
    expect(collapsedBody?.textContent).toContain('已折叠改动')
    expect(document.querySelectorAll('.tx-line-group .tx-op-card')).toHaveLength(0)
  })
})

describe('ProseBoard locate button', () => {
  it('floating 定位到改动 button cycles to the applied op line and flashes it', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    render(
      <ProseBoard
        prose={baseProse({
          attempts: [
            {
              attemptId: 'attempt-000001', seq: 0, agent: 'writer', stage: 'writing',
              status: 'committed', label: '稿1', issueIds: [], revision: 'sha256:a',
            },
            {
              attemptId: 'attempt-000002', seq: 1, agent: 'reviser', stage: 'revising',
              status: 'working', label: '稿2', issueIds: [],
              parentAttemptId: 'attempt-000001',
            },
          ],
          headAttemptId: 'attempt-000001',
          editOps: {
            'attempt-000002': [
              {
                opId: 'op-1', seq: 2, attemptId: 'attempt-000002', state: 'applied',
                tool: 'replace_range', issueIds: ['issue-1'], summary: '行内改动',
                range: { baselineRevision: 'sha256:a', lineStart: 2, lineEnd: 2, charStart: 0, charEnd: 4 },
              },
            ],
          },
        })}
        bookId="book-1"
        chapter={21}
        live
        selectedAttemptId={null}
        onSelectAttempt={vi.fn()}
      />,
    )

    await waitFor(() => expect(screen.getByText('基线第一行')).toBeInTheDocument())
    const button = screen.getByRole('button', { name: '定位到改动' })
    expect(button.textContent).toContain('1/1')
    fireEvent.click(button)
    expect(scrollIntoView).toHaveBeenCalled()
    const line = document.querySelector('[data-tx-line="2"]')
    expect(line).toHaveClass('tx-line-flash')
  })

  it('re-anchors by newSnippet against the committed text, beating a stale lineStart, and excludes finish_revision from counts', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    readAttempt.mockResolvedValue({
      attemptId: 'attempt-000002',
      revision: 'sha256:b',
      text: '开头一行\n新插入的一行\n中间一行\n火把光从窑口晃进来',
    })
    render(
      <ProseBoard
        prose={baseProse({
          attempts: [
            {
              attemptId: 'attempt-000001', seq: 0, agent: 'writer', stage: 'writing',
              status: 'committed', label: '稿1', issueIds: [], revision: 'sha256:a',
            },
            {
              attemptId: 'attempt-000002', seq: 1, agent: 'reviser', stage: 'revising',
              status: 'committed', label: '稿2', issueIds: [], revision: 'sha256:b',
              parentAttemptId: 'attempt-000001',
            },
          ],
          headAttemptId: 'attempt-000002',
          editOps: {
            'attempt-000002': [
              {
                opId: 'op-1', seq: 2, attemptId: 'attempt-000002', state: 'applied',
                tool: 'replace_range', issueIds: ['issue-1'], summary: '改火把段',
                // baseline 行号已因前面插入漂移：真实文本在第 4 行
                range: { baselineRevision: 'sha256:a', lineStart: 3, lineEnd: 3, charStart: 0, charEnd: 4 },
                newSnippet: '火把光从窑口晃进来',
              },
              {
                opId: 'op-finish', seq: 3, attemptId: 'attempt-000002', state: 'applied',
                tool: 'finish_revision', issueIds: ['issue-1'], summary: '',
              },
            ],
          },
        })}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )

    await waitFor(() => expect(screen.getByText('火把光从窑口晃进来')).toBeInTheDocument())
    // finish_revision 不计入「本稿改动 N 处」，与定位器分母一致
    expect(screen.getByText('本稿改动 1 处')).toBeInTheDocument()
    const button = screen.getByRole('button', { name: '定位到改动' })
    expect(button.textContent).toContain('1/1')
    fireEvent.click(button)
    expect(document.querySelector('[data-tx-line="4"]')).toHaveClass('tx-line-flash')
    expect(document.querySelector('[data-tx-line="3"]')).not.toHaveClass('tx-line-flash')
  })

  it('hovering the locator pops a menu listing line, tool, issue and summary; clicking an item jumps', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    readAttempt.mockResolvedValue({
      attemptId: 'attempt-000002',
      revision: 'sha256:b',
      text: '第一行\n火把光从窑口晃进来\n第三行',
    })
    render(
      <ProseBoard
        prose={baseProse({
          attempts: [
            {
              attemptId: 'attempt-000001', seq: 0, agent: 'writer', stage: 'writing',
              status: 'committed', label: '稿1', issueIds: [], revision: 'sha256:a',
            },
            {
              attemptId: 'attempt-000002', seq: 1, agent: 'reviser', stage: 'revising',
              status: 'committed', label: '稿2', issueIds: [], revision: 'sha256:b',
              parentAttemptId: 'attempt-000001',
            },
          ],
          headAttemptId: 'attempt-000002',
          editOps: {
            'attempt-000002': [
              {
                opId: 'op-1', seq: 2, attemptId: 'attempt-000002', state: 'applied',
                tool: 'replace_range', issueIds: ['audit:W1'], summary: '改火把段',
                range: { baselineRevision: 'sha256:a', lineStart: 2, lineEnd: 2, charStart: 0, charEnd: 4 },
                newSnippet: '火把光从窑口晃进来',
              },
            ],
          },
        })}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )

    await waitFor(() => expect(screen.getByText('火把光从窑口晃进来')).toBeInTheDocument())
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    fireEvent.mouseEnter(document.querySelector('.tx-locate-float-wrap')!)
    const menu = screen.getByRole('menu', { name: '本稿改动清单' })
    const item = screen.getByRole('menuitem')
    expect(item.textContent).toContain('L2')
    expect(item.textContent).toContain('替换')
    expect(item.textContent).toContain('W1')
    expect(item.textContent).toContain('改火把段')
    fireEvent.click(item)
    expect(document.querySelector('[data-tx-line="2"]')).toHaveClass('tx-line-flash')
    fireEvent.mouseLeave(document.querySelector('.tx-locate-float-wrap')!)
    expect(menu).not.toBeInTheDocument()
  })
})

describe('ProseBoard 对比上稿 diff mode', () => {
  it('toggles an inline line diff against the parent attempt', async () => {
    readAttempt.mockImplementation(async ({ attemptId }: { attemptId: string }) =>
      attemptId === 'attempt-000001'
        ? { attemptId, revision: 'sha256:a', text: '第一段。\n第二段拖沓。\n第三段。' }
        : { attemptId, revision: 'sha256:b', text: '第一段。\n第二段利落。\n第三段。' })
    render(
      <ProseBoard
        prose={baseProse({
          attempts: [
            {
              attemptId: 'attempt-000001', seq: 0, agent: 'writer', stage: 'writing',
              status: 'committed', label: '稿1', issueIds: [], revision: 'sha256:a',
            },
            {
              attemptId: 'attempt-000002', seq: 1, agent: 'reviser', stage: 'revising',
              status: 'committed', label: '稿2', issueIds: [],
              parentAttemptId: 'attempt-000001', revision: 'sha256:b',
            },
          ],
          headAttemptId: 'attempt-000002',
        })}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )

    await waitFor(() => expect(screen.getByText('第二段利落。')).toBeInTheDocument())
    // 按钮点名 parent 稿号——返回最优稿后 parent 不一定是 N-1
    fireEvent.click(screen.getByRole('button', { name: '对比上稿（稿1）' }))

    await waitFor(() => expect(document.querySelector('.tx-diff-view')).toBeInTheDocument())
    expect(screen.getByText('稿1 → 稿2')).toBeInTheDocument()
    expect(screen.getByText('第二段拖沓。').closest('.tx-diff-row')).toHaveClass('is-del')
    expect(screen.getByText('第二段利落。').closest('.tx-diff-row')).toHaveClass('is-add')
    expect(screen.getAllByText('第一段。')[0]!.closest('.tx-diff-row')).toHaveClass('is-same')

    fireEvent.click(screen.getByRole('button', { name: '对比上稿（稿1）' }))
    await waitFor(() => expect(document.querySelector('.tx-diff-view')).not.toBeInTheDocument())
  })
})
