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

    // TBO Ship5 E: the LCD readout names the selected draft; the focus track
    // holds one cell per attempt (selected = the digit cell, rest = blocks).
    expect(document.querySelector('.pfh-readout .pfh-r-no')!.textContent).toBe('稿2')
    expect(document.querySelectorAll('.pfh-cell, .pfh-block')).toHaveLength(8)
    expect(screen.getByRole('button', { name: '稿2' })).toHaveClass('is-current')
    fireEvent.click(screen.getByRole('button', { name: '稿7' }))
    expect(onSelect).toHaveBeenCalledWith('attempt-000007')
  })

  it('keeps the selected last frame selectable on a short rail', () => {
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

    expect(document.querySelectorAll('.pfh-cell, .pfh-block')).toHaveLength(3)
    expect(screen.getByRole('button', { name: '稿3' })).toHaveClass('is-current')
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
    // TBO Ship1 B3: dead-round ops live in the collapsed 未保留/被拒 card,
    // not anchored into the parent text; expand to see the intent.
    fireEvent.click(screen.getByRole('button', { name: /该稿 1 处改动被拒/ }))
    expect(screen.getByText('失败改动')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '稿2' }))
    expect(onSelect).toHaveBeenCalledWith('attempt-000002')
    // The readout follows the SELECTED attempt (稿2), not the parent viewport
    // (稿1) the failed round resolves its text to — and the viewport digit sits
    // on the parent cell (selected ≠ viewport, TBO Ship5 E).
    expect(document.querySelector('.pfh-readout .pfh-r-no')!.textContent).toBe('稿2')
    expect(screen.getByRole('button', { name: '稿2' })).toHaveClass('is-current')
    expect(screen.getByRole('button', { name: '稿1' })).toHaveClass('is-viewport')
  })

  it('committed selection fetches own snapshot and renders cards inline', async () => {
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
          tool: 'replace_range', issueIds: [], summary: '已应用改动',
          range: { baselineRevision: 'sha256:a', lineStart: 1, lineEnd: 1, charStart: 0, charEnd: 4 },
          newSnippet: '成稿A',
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
    expect(screen.queryByText(/本稿改动/)).not.toBeInTheDocument()
    expect(document.querySelector('.tx-op-collapsed-body')).not.toBeInTheDocument()
    // RX redaction-reveal: the anchored applied op renders IN the prose line
    // as a settled trace (archive → no animation phases), not an under-line
    // card. Its metadata lives on the hover pill; toggling flips 原文↔改文.
    await waitFor(() =>
      expect(document.querySelector('.tx-line-group .rx-trace')).toBeInTheDocument())
    expect(document.querySelector('.tx-line-group .tx-op-row')).not.toBeInTheDocument()
    expect(document.querySelector('.rx-bar')).not.toBeInTheDocument() // settled, no covering replay
    const trace = document.querySelector('.tx-line-group .rx-trace')!
    expect(trace.textContent).toBe('成稿A')
    expect(screen.getByText('已应用')).toBeInTheDocument() // pill state chip
    // toggle to 原文 (op carries no oldSnippet here → empty old view is legal;
    // use the pill button which reflects the view)
    fireEvent.click(screen.getByRole('button', { name: '看原文' }))
    expect(document.querySelector('.rx-trace.showing-old')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '看改文' }))
    expect(document.querySelector('.rx-trace.showing-old')).not.toBeInTheDocument()
  })
})

describe('ProseBoard redaction-reveal (RX T5)', () => {
  const rxProse = (op: Partial<BoardsView['prose']['editOps'][string][number]>) => baseProse({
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
    attemptText: { 'attempt-000002': ['第一行正文成稿A结尾', '第二行'] },
    editOps: {
      'attempt-000002': [{
        opId: 'op-1', seq: 2, attemptId: 'attempt-000002', state: 'applied',
        tool: 'replace_range', issueIds: ['w:1'], summary: '改动',
        range: { baselineRevision: 'sha256:a', lineStart: 1, lineEnd: 1, charStart: 0, charEnd: 4 },
        oldSnippet: '旧稿A', newSnippet: '成稿A',
        ...op,
      } as BoardsView['prose']['editOps'][string][number]],
    },
  })

  it('cross-line op (multi-line newSnippet) falls back to the unanchored list — never a guessed inline span', async () => {
    render(
      <ProseBoard
        prose={rxProse({
          newSnippet: '成稿A\n跨行内容',
          range: { baselineRevision: 'sha256:a', lineStart: 1, lineEnd: 2, charStart: 0, charEnd: 4 },
        })}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(screen.getByText('未定位改动')).toBeInTheDocument())
    expect(document.querySelector('.rx-host')).not.toBeInTheDocument()
  })

  it('live board starts an applied op in the covering ink phase', async () => {
    render(
      <ProseBoard
        prose={rxProse({})}
        bookId="book-1"
        chapter={21}
        live
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(document.querySelector('.rx-bar')).toBeInTheDocument())
    // covering keeps the old span's length as a ghost — nothing revealed yet
    expect(document.querySelector('.rx-bar .rx-ghost')?.textContent).toBe('旧稿A')
  })

  it('snippet missing from the anchored line falls back to the unanchored list', async () => {
    render(
      <ProseBoard
        prose={rxProse({ newSnippet: '正文里不存在的片段' })}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(screen.getByText('未定位改动')).toBeInTheDocument())
    expect(document.querySelector('.rx-host')).not.toBeInTheDocument()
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

    await waitFor(() => expect(screen.getAllByText('火把光从窑口晃进来')[0]).toBeInTheDocument())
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

    await waitFor(() => expect(screen.getAllByText('火把光从窑口晃进来')[0]).toBeInTheDocument())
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

describe('ProseBoard Ship2 seam (B5 activity bar)', () => {
  it('keeps the activity bar between the film head and the banner (TBO Ship3 T3 seam)', () => {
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
        })}
        bookId="book-1"
        chapter={21}
        live
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
        activity={{ phase: 'thinking', elapsedSec: 12, counters: {} } as never}
      />,
    )
    const board = document.querySelector('.tx-prose-board')!
    const kids = [...board.children]
    const headIdx = kids.findIndex((el) => el.classList.contains('pfh-head'))
    const barIdx = kids.findIndex((el) => el.classList.contains('tx-activity-bar'))
    const bannerIdx = kids.findIndex((el) => el.classList.contains('tx-prose-banner'))
    expect(headIdx).toBeGreaterThanOrEqual(0)
    expect(barIdx).toBeGreaterThan(headIdx)
    expect(bannerIdx).toBeGreaterThan(barIdx)
  })
})

describe('ProseBoard rail auto-scroll (A3)', () => {
  const committedAttempts = (count: number) =>
    Array.from({ length: count }, (_, idx) => ({
      attemptId: `attempt-${String(idx + 1).padStart(6, '0')}`,
      seq: idx,
      agent: (idx === 0 ? 'writer' : 'reviser') as 'writer' | 'reviser',
      stage: (idx === 0 ? 'writing' : 'revising') as 'writing' | 'revising',
      status: 'committed' as const,
      label: `稿${idx + 1}`,
      issueIds: [] as string[],
      revision: `sha256:${idx + 1}`,
      ...(idx > 0 ? { parentAttemptId: `attempt-${String(idx).padStart(6, '0')}` } : {}),
    }))

  it('scrolls only the rail (never the page) to center the selected slip', () => {
    const railScrolls: Element[] = []
    HTMLElement.prototype.scrollTo = function (this: HTMLElement) {
      railScrolls.push(this)
    } as typeof HTMLElement.prototype.scrollTo
    const intoView = vi.fn()
    Element.prototype.scrollIntoView = intoView
    render(
      <ProseBoard
        prose={baseProse({
          attempts: committedAttempts(8),
          headAttemptId: 'attempt-000008',
          attemptText: { 'attempt-000007': ['第七稿正文'] },
        })}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000007"
        onSelectAttempt={vi.fn()}
      />,
    )
    // The strip's own scroll is driven (film head owns the A3 logic now)...
    expect(railScrolls).toContain(document.querySelector('.pfh-strip'))
    // ...and scrollIntoView is NOT used (it would drag the prose pane / page).
    expect(intoView).not.toHaveBeenCalled()
  })

  it('scrolls the rail to the streaming (viewport) slip with no manual selection', () => {
    const railScrolls: Element[] = []
    HTMLElement.prototype.scrollTo = function (this: HTMLElement) {
      railScrolls.push(this)
    } as typeof HTMLElement.prototype.scrollTo
    const intoView = vi.fn()
    Element.prototype.scrollIntoView = intoView
    const attempts = committedAttempts(8)
    attempts[7] = { ...attempts[7]!, status: 'working' as unknown as 'committed' }
    render(
      <ProseBoard
        prose={baseProse({
          attempts,
          headAttemptId: 'attempt-000007',
          streamingAttemptId: 'attempt-000008',
          attemptText: { 'attempt-000008': ['流式正文'] },
        })}
        bookId="book-1"
        chapter={21}
        live
        selectedAttemptId={null}
        onSelectAttempt={vi.fn()}
      />,
    )
    expect(railScrolls).toContain(document.querySelector('.pfh-strip'))
    expect(intoView).not.toHaveBeenCalled()
  })
})

describe('ProseBoard focus track (E, A1 spirit)', () => {
  it('keeps every draft cell inside the scrolling strip', () => {
    render(
      <ProseBoard
        prose={baseProse({
          attempts: Array.from({ length: 6 }, (_, idx) => ({
            attemptId: `attempt-${String(idx + 1).padStart(6, '0')}`,
            seq: idx,
            agent: (idx === 0 ? 'writer' : 'reviser') as 'writer' | 'reviser',
            stage: (idx === 0 ? 'writing' : 'revising') as 'writing' | 'revising',
            status: 'committed' as const,
            label: `稿${idx + 1}`,
            issueIds: [] as string[],
            revision: `sha256:${idx + 1}`,
            ...(idx > 0 ? { parentAttemptId: `attempt-${String(idx).padStart(6, '0')}` } : {}),
          })),
          headAttemptId: 'attempt-000006',
          attemptText: { 'attempt-000006': ['第六稿正文'] },
        })}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000006"
        onSelectAttempt={vi.fn()}
      />,
    )
    const strip = document.querySelector('.pfh-strip')!
    const rail = document.querySelector('.pfh-rail')
    // The rail is the max-content cell row inside the strip scrollport — the
    // strip is the ONLY scroll container (Ship2 B9), the rail rides it.
    expect(rail).not.toBeNull()
    expect(rail!.parentElement).toBe(strip)
    const cells = document.querySelectorAll('.pfh-cell, .pfh-block')
    expect(cells).toHaveLength(6)
    cells.forEach((cell) => expect(rail!.contains(cell)).toBe(true))
  })
})

// ── RX-E9 (2026-07-07): insert/delete line traces + slim finish bar ─────────
describe('RX-E9 insert/delete traces', () => {
  const e9Prose = (
    ops: Array<Partial<BoardsView['prose']['editOps'][string][number]>>,
    over: Partial<BoardsView['prose']> = {},
  ) => baseProse({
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
    attemptText: { 'attempt-000002': ['第一行', '封印撕了，夜坛那根线没断。', '第三行'] },
    editOps: {
      'attempt-000002': ops.map((op, i) => ({
        opId: `op-${i + 1}`, seq: i + 2, attemptId: 'attempt-000002', state: 'applied',
        tool: 'insert', issueIds: [], summary: '改动', ...op,
      } as BoardsView['prose']['editOps'][string][number])),
    },
    ...over,
  })

  it('whole-line insert with trailing newline anchors inline (was: unanchored)', async () => {
    render(
      <ProseBoard
        prose={e9Prose([{
          tool: 'insert', newSnippet: '封印撕了，夜坛那根线没断。\n',
          range: { baselineRevision: 'sha256:a', lineStart: 2, lineEnd: 2, charStart: 0, charEnd: 0 },
          issueIds: ['issue-mc-001'], summary: '增加内心独白',
        }])}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(document.querySelector('.rx-trace')).toBeInTheDocument())
    expect(screen.queryByText('未定位改动')).not.toBeInTheDocument()
    expect(document.querySelector('.rx-trace')!.textContent).toBe('封印撕了，夜坛那根线没断。')
  })

  it('insert 看原文 covers the line with censor ink, not vanished', async () => {
    render(
      <ProseBoard
        prose={e9Prose([{
          tool: 'insert', newSnippet: '封印撕了，夜坛那根线没断。\n',
          range: { baselineRevision: 'sha256:a', lineStart: 2, lineEnd: 2, charStart: 0, charEnd: 0 },
        }])}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(document.querySelector('.rx-trace')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '看原文' }))
    // RX-E17: 原文 view = censor-ink bar covering the line (原文无此行)
    const veil = document.querySelector('.rx-ins-veil')
    expect(veil).toBeInTheDocument()
    // ghost text keeps the exact width/height — the line must not vanish
    expect(veil!.textContent).toBe('封印撕了，夜坛那根线没断。')
    expect(veil!.querySelector('.rx-ghost')).toBeInTheDocument()
  })

  it('multi-line insert still falls back to the unanchored list (v1 boundary)', async () => {
    render(
      <ProseBoard
        prose={e9Prose([{
          tool: 'insert', newSnippet: '第一行\n第三行\n',
          range: { baselineRevision: 'sha256:a', lineStart: 1, lineEnd: 3, charStart: 0, charEnd: 0 },
        }])}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(screen.getByText('未定位改动')).toBeInTheDocument())
    expect(document.querySelector('.rx-host')).not.toBeInTheDocument()
  })

  it('applied delete renders an between-lines ink row at the clamped anchor; click reveals the deleted text', async () => {
    render(
      <ProseBoard
        prose={e9Prose([{
          tool: 'delete', oldSnippet: '他犹豫了一下，还是抬起了手。',
          range: { baselineRevision: 'sha256:a', lineStart: 2, lineEnd: 2, charStart: 0, charEnd: 14 },
          summary: '删除犹豫段',
        }])}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(document.querySelector('.rx-delrow')).toBeInTheDocument())
    expect(screen.queryByText('未定位改动')).not.toBeInTheDocument()
    // the row sits inside line 2's group (lineAfter host)
    const row = document.querySelector('.rx-delrow')!
    expect(row.closest('.tx-line-group')).not.toBeNull()
    // RX-E16: the deleted original shows struck-through + dimmed (rx-del-line),
    // always visible; toggling shows the plain 原文视图
    const struck = row.querySelector('.rx-del-line')!
    expect(struck.textContent).toBe('他犹豫了一下，还是抬起了手。')
    fireEvent.click(struck)
    await waitFor(() =>
      expect(document.querySelector('.rx-delrow .rx-trace.showing-old')).toBeInTheDocument())
    expect(document.querySelector('.rx-delrow .rx-trace')!.textContent).toBe('他犹豫了一下，还是抬起了手。')
  })

  it('finish_revision renders declared-vs-landed, listing the gap when nothing landed (no EditOpCard shell)', async () => {
    render(
      <ProseBoard
        prose={e9Prose([{
          tool: 'finish_revision', summary: '声明修复 6 处',
          issueIds: ['issue-ps-001', 'issue-ps-002', 'issue-ps-003', 'issue-ps-004', 'issue-ps-005', 'issue-mc-001'],
        }])}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(document.querySelector('.rx-finish')).toBeInTheDocument())
    expect(document.querySelector('.tx-op-finish-tail .tx-op-row')).not.toBeInTheDocument()
    expect(screen.getByText(/完成修订/)).toBeInTheDocument()
    // §4.5: no other op in this attempt landed any of the 6 declared issues.
    expect(screen.getByText('声明 6 · 落地 0')).toBeInTheDocument()
    expect(document.querySelector('.rx-finish-gap')).toHaveTextContent(
      '未落地 issue-ps-001 · issue-ps-002 · issue-ps-003 · issue-ps-004 · issue-ps-005 · issue-mc-001',
    )
  })

  it('finish_revision counts an inline-anchored applied op as landed (§4.5 trap: must scan ALL cards, not buildIssueThreads(unanchored))', async () => {
    render(
      <ProseBoard
        prose={e9Prose([
          {
            // old-mode inline anchor: oldSnippet matches inside line 2's real
            // text, so this op never enters `unanchored` — fixedIssueIds must
            // still see it via `cards`, not via the (empty) unanchored thread list.
            opId: 'op-landed', tool: 'replace_range', state: 'applied',
            issueIds: ['issue-ps-001'], summary: '统一称呼',
            oldSnippet: '夜坛', newSnippet: '夜路',
            range: { baselineRevision: 'sha256:a', lineStart: 2, lineEnd: 2, charStart: 0, charEnd: 2 },
          },
          { tool: 'finish_revision', summary: '声明修复 1 处', issueIds: ['issue-ps-001'] },
        ])}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )
    expect(screen.queryByText('未定位改动')).not.toBeInTheDocument()
    await waitFor(() => expect(document.querySelector('.rx-finish')).toBeInTheDocument())
    expect(screen.getByText('声明 1 · 落地 1')).toBeInTheDocument()
    expect(document.querySelector('.rx-finish-gap')).not.toBeInTheDocument()
  })
})

// ── RX-E11: baseline coordinate system (boss 拍板 2026-07-07) ───────────────
describe('RX-E11 baseline line numbers', () => {
  const ledgerProse = (
    ops: Array<Partial<BoardsView['prose']['editOps'][string][number]>> = [],
  ) => baseProse({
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
    // parent (via readAttempt mock): 首段 / 中段 / 要删的行 / 尾段
    // shown: 首段 / 插入的新行 / 中段 / 尾段 — the insert and the delete sit
    // at different edit sites (adjacent del+ins would pair as a modified
    // block per 决定 2, which is its own test in line-ledger.test.ts)
    attemptText: { 'attempt-000002': ['首段', '插入的新行', '中段', '尾段'] },
    editOps: {
      'attempt-000002': ops.map((op, i) => ({
        opId: `op-${i + 1}`, seq: i + 2, attemptId: 'attempt-000002', state: 'applied',
        tool: 'insert', issueIds: [], summary: '改动', ...op,
      } as BoardsView['prose']['editOps'][string][number])),
    },
  })

  beforeEach(() => {
    readAttempt.mockImplementation(async ({ attemptId }: { attemptId: string }) => ({
      attemptId,
      revision: 'sha256:a',
      text: '首段\n中段\n要删的行\n尾段',
    }))
  })

  it('inserted line shows 上邻行.x; unchanged lines keep parent numbers', async () => {
    render(
      <ProseBoard
        prose={ledgerProse()}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(document.querySelector('.rx-delrow')).toBeInTheDocument())
    // RX-E16: the delete row's reserved number rides the SAME .tx-line-no
    // column as the prose — the full sequence reads 1, 1/1, 2, 3̶, 4.
    // RX-E17: dotted labels render as a stacked fraction (numerator 上邻行号 /
    // denominator 增行编号) instead of the overflowing "1.1" text.
    const nos = [...document.querySelectorAll('.tx-line-no')].map((el) => {
      const frac = el.querySelector('.tx-no-frac')
      return frac ? `${frac.children[0]!.textContent}/${frac.children[1]!.textContent}` : el.textContent
    })
    expect(nos).toEqual(['1', '1/1', '2', '3', '4'])
  })

  it('deleted parent line reserves its number as an ink row at the exact diff position', async () => {
    render(
      <ProseBoard
        prose={ledgerProse()}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(document.querySelector('.rx-delrow')).toBeInTheDocument())
    const row = document.querySelector('.rx-delrow')!
    expect(row.querySelector('.rx-delrow-no')!.textContent).toBe('3')
    // the row hangs off display line 3 (after 中段 — diff exact, not clamped)
    expect(row.closest('.tx-line-group')!.querySelector('[data-tx-line="3"]')).not.toBeNull()
    // bare row: the deleted original is always visible, struck + dimmed;
    // clicking flips to the plain 原文视图 (RX-E16)
    const struck = row.querySelector('.rx-del-line')!
    expect(struck.textContent).toBe('要删的行')
    fireEvent.click(struck)
    expect(row.querySelector('.rx-trace.showing-old')!.textContent).toBe('要删的行')
  })

  it('a delete op card whose oldSnippet matches the deleted line attaches its pill to the ledger row', async () => {
    render(
      <ProseBoard
        prose={ledgerProse([{
          tool: 'delete', oldSnippet: '要删的行',
          range: { baselineRevision: 'sha256:a', lineStart: 3, lineEnd: 3, charStart: 0, charEnd: 5 },
          issueIds: ['issue-x1'], summary: '删冗句',
        }])}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId="attempt-000002"
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(document.querySelector('.rx-delrow .rx-oppill')).toBeInTheDocument())
    const row = document.querySelector('.rx-delrow')!
    expect(row.querySelector('.rx-delrow-no')!.textContent).toBe('3')
    // one row only — the card was claimed by the ledger, not double-rendered
    expect(document.querySelectorAll('.rx-delrow')).toHaveLength(1)
  })
})

// ── RX-E12: live revise anchors by OLD text (boss ch32 截图 2026-07-07:
// 改稿卡死灰复燃 — the live working view pins the PARENT baseline, where
// newSnippet does not exist yet; the redaction theater must anchor on the
// old span it covers). ────────────────────────────────────────────────────
describe('RX-E12 live revise old-text anchoring', () => {
  const liveRevise = (
    ops: Array<Partial<BoardsView['prose']['editOps'][string][number]>>,
  ) => baseProse({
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
    // parent baseline is what the live view displays
    attemptText: { 'attempt-000001': ['林秋没有回木楼。他把米袋放下。', '黑液没有滴落。'] },
    editOps: {
      'attempt-000002': ops.map((op, i) => ({
        opId: `op-${i + 1}`, seq: i + 2, attemptId: 'attempt-000002', state: 'applied',
        tool: 'replace_range', issueIds: [], summary: '改动', ...op,
      } as BoardsView['prose']['editOps'][string][number])),
    },
  })

  it('applied replace anchors on the old span in the parent text (covering ink), not the bulwark', async () => {
    render(
      <ProseBoard
        prose={liveRevise([{
          oldSnippet: '林秋没有回木楼。', newSnippet: '林秋拐进旧巷。',
          range: { baselineRevision: 'sha256:a', lineStart: 1, lineEnd: 1, charStart: 0, charEnd: 8 },
        }])}
        bookId="book-1"
        chapter={21}
        live
        selectedAttemptId={null}
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(document.querySelector('.rx-host')).toBeInTheDocument())
    expect(screen.queryByText('未定位改动')).not.toBeInTheDocument()
    // covering: the ink bar ghosts the OLD span it sits on
    expect(document.querySelector('.rx-bar .rx-ghost')?.textContent).toBe('林秋没有回木楼。')
    // the rest of the parent line survives around the span
    expect(screen.getByText(/他把米袋放下/)).toBeInTheDocument()
  })

  it('applied delete anchors inline on its old span (strike replaces it), not a clamped row', async () => {
    render(
      <ProseBoard
        prose={liveRevise([{
          tool: 'delete', oldSnippet: '黑液没有滴落。',
          range: { baselineRevision: 'sha256:a', lineStart: 2, lineEnd: 2, charStart: 0, charEnd: 7 },
        }])}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId={null}
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(document.querySelector('.rx-host .rx-strike')).toBeInTheDocument())
    expect(document.querySelector('.rx-delrow')).not.toBeInTheDocument()
    expect(screen.queryByText('未定位改动')).not.toBeInTheDocument()
    // the struck old text is gone from the line's visible text
    expect(screen.queryByText(/黑液没有滴落/)).not.toBeInTheDocument()
  })
})

// ── RX-E13: revise spotlight follow (boss 2026-07-07: revise 不该复用流式
// 尾随 — 镜头要跟着正在显影的改动走) ─────────────────────────────────────────
describe('RX-E13 revise spotlight', () => {
  const spotlightProse = () => baseProse({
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
    attemptText: { 'attempt-000001': ['林秋没有回木楼。', '第二行', '第三行'] },
    editOps: {
      'attempt-000002': [{
        opId: 'op-1', seq: 2, attemptId: 'attempt-000002', state: 'applied',
        tool: 'replace_range', issueIds: [], summary: '改动',
        range: { baselineRevision: 'sha256:a', lineStart: 1, lineEnd: 1, charStart: 0, charEnd: 8 },
        oldSnippet: '林秋没有回木楼。', newSnippet: '林秋拐进旧巷。',
      } as BoardsView['prose']['editOps'][string][number]],
    },
  })

  it('live revise scrolls the active redaction into view (spotlight, not tail)', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    render(
      <ProseBoard
        prose={spotlightProse()}
        bookId="book-1"
        chapter={21}
        live
        selectedAttemptId={null}
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(document.querySelector('.rx-host')).toBeInTheDocument())
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
  })

  it('user scroll breaks the spotlight; the 跟随修订 pill restores it', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const { container } = render(
      <div className="tx-board-pane">
        <ProseBoard
          prose={spotlightProse()}
          bookId="book-1"
          chapter={21}
          live
          selectedAttemptId={null}
          onSelectAttempt={vi.fn()}
        />
      </div>,
    )
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
    // a user scroll outside our suppress window breaks the follow
    await new Promise((r) => setTimeout(r, 900))
    fireEvent.scroll(container.querySelector('.tx-board-pane')!)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '跟随修订' })).toBeInTheDocument())
    scrollIntoView.mockClear()
    fireEvent.click(screen.getByRole('button', { name: '跟随修订' }))
    expect(scrollIntoView).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '跟随修订' })).toBeNull()
  })

  it('no spotlight on committed replay views (regression: archive stays put)', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    render(
      <ProseBoard
        prose={baseProse({
          attempts: [{
            attemptId: 'attempt-000001', seq: 0, agent: 'writer', stage: 'writing',
            status: 'committed', label: '稿1', issueIds: [], revision: 'sha256:a',
          }],
          headAttemptId: 'attempt-000001',
          attemptText: { 'attempt-000001': ['正文'] },
        })}
        bookId="book-1"
        chapter={21}
        live={false}
        selectedAttemptId={null}
        onSelectAttempt={vi.fn()}
      />,
    )
    await waitFor(() => expect(screen.getByText('正文')).toBeInTheDocument())
    expect(scrollIntoView).not.toHaveBeenCalled()
  })
})
