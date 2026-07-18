// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditProposal, EditProposalTarget } from '@muses/writing-contracts'
import { EditProposalPanel } from './EditProposalPanel'

const list = vi.fn()
const applyItems = vi.fn()
const revertItem = vi.fn()
const onEditProposalUpdated = vi.fn()
const onBookBibleLiveEdited = vi.fn()
const off = vi.fn()

const target: EditProposalTarget = { kind: 'bible', section: 'roles' }

function proposal(overrides: Partial<EditProposal> = {}): EditProposal {
  return {
    id: 'proposal-1',
    target,
    baseRef: { kind: 'bible', revision: 2 },
    status: 'pending',
    segments: [
      {
        id: 'seg-a',
        anchor: { before: '旧', oldText: '角色', after: '' },
        newText: '人物',
        status: 'pending',
      },
      {
        id: 'seg-b',
        anchor: { before: '', oldText: '旧', after: '角色' },
        newText: '新',
        status: 'pending',
      },
    ],
    createdAt: '2026-06-19T00:00:00.000Z',
    updatedAt: '2026-06-19T00:00:00.000Z',
    ...overrides,
  }
}

beforeEach(() => {
  list.mockResolvedValue([proposal()])
  applyItems.mockResolvedValue(proposal({
    segments: [
      { ...proposal().segments[0]!, status: 'applied', undo: {
        appliedAt: '2026-06-19T00:01:00.000Z',
        ownerHashBefore: 'a',
        ownerHashAfter: 'b',
        rangeBefore: { start: 1, end: 3 },
        rangeAfter: { start: 1, end: 3 },
        oldText: '角色',
        newText: '人物',
        bibleRevision: 3,
      } },
      { ...proposal().segments[1]!, status: 'conflict', reason: 'ambiguous-anchor' },
    ],
  }))
  revertItem.mockResolvedValue(proposal())
  onEditProposalUpdated.mockReturnValue(off)
  onBookBibleLiveEdited.mockReturnValue(off)
  window.muses = {
    editProposal: { list, applyItems, revertItem },
    events: { onEditProposalUpdated, onBookBibleLiveEdited },
  } as unknown as typeof window.muses
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  Reflect.deleteProperty(window, 'muses')
})

describe('EditProposalPanel', () => {
  it('renders pending segments with diff preview and applies checked ids', async () => {
    render(<EditProposalPanel bookId="book-1" target={target} />)

    await screen.findByText('proposal-1')
    expect(screen.getByText('角色')).toBeInTheDocument()
    expect(screen.getByText('人物')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '应用所选' }))

    await waitFor(() => {
      expect(applyItems).toHaveBeenCalledWith({
        bookId: 'book-1',
        proposalId: 'proposal-1',
        itemIds: ['seg-a', 'seg-b'],
      })
    })
  })

  it('shows conflict/applied badges and reverts applied items', async () => {
    list.mockResolvedValueOnce([proposal({
      segments: [
        { ...proposal().segments[0]!, status: 'applied', undo: {
          appliedAt: '2026-06-19T00:01:00.000Z',
          ownerHashBefore: 'a',
          ownerHashAfter: 'b',
          rangeBefore: { start: 1, end: 3 },
          rangeAfter: { start: 1, end: 3 },
          oldText: '角色',
          newText: '人物',
          bibleRevision: 3,
        } },
        { ...proposal().segments[1]!, status: 'conflict', reason: 'ambiguous-anchor' },
      ],
    })])

    render(<EditProposalPanel bookId="book-1" target={target} />)

    await screen.findByText('已应用')
    expect(screen.getByText('冲突')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '撤销 seg-a' }))

    await waitFor(() => {
      expect(revertItem).toHaveBeenCalledWith({
        bookId: 'book-1',
        proposalId: 'proposal-1',
        itemId: 'seg-a',
      })
    })
  })

  it('maps every segment lifecycle state to the shared badge axis', async () => {
    const states = [
      ['pending', '待处理', 'info'],
      ['applied', '已应用', 'success'],
      ['conflict', '冲突', 'warn'],
      ['failed', '失败', 'fail'],
      ['reverted', '已撤销', 'neutral'],
      ['skipped', '已跳过', 'neutral'],
      ['rejected', '已拒绝', 'neutral'],
    ] as const
    const baseSegment = proposal().segments[0]!
    list.mockResolvedValueOnce([proposal({
      segments: states.map(([status]) => ({
        ...baseSegment,
        id: `seg-${status}`,
        status,
      })),
    })])

    render(<EditProposalPanel bookId="book-1" target={target} />)

    await screen.findByText('已应用')
    for (const [, label, modifier] of states) {
      expect(screen.getByText(label)).toHaveClass('card-badge', `card-badge--${modifier}`)
    }
  })

  it('surfaces IPC errors inline', async () => {
    applyItems.mockRejectedValueOnce(new Error('stale base'))

    render(<EditProposalPanel bookId="book-1" target={target} />)
    await screen.findByText('proposal-1')
    fireEvent.click(screen.getByRole('button', { name: '应用所选' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('stale base')
  })

  it('renders a compact empty state', async () => {
    list.mockResolvedValueOnce([])

    render(<EditProposalPanel bookId="book-1" target={target} />)

    expect(await screen.findByText('暂无编辑提案')).toBeInTheDocument()
  })
})
