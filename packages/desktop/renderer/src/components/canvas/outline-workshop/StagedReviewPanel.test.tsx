// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, screen, cleanup, act, waitFor } from '@testing-library/react'
import { StagedReviewPanel } from './StagedReviewPanel.js'
import type { OutlinerProposal, OutlinerProposalItem, ProposalMode } from '@muses/writing-contracts'

function makeItem(
  id: string,
  overrides: Partial<OutlinerProposalItem> = {},
): OutlinerProposalItem {
  return {
    id,
    kind: 'create',
    patch: {},
    reason: `reason ${id}`,
    destructive: false,
    canApply: true,
    status: 'pending',
    dependsOn: [],
    ...overrides,
  } as OutlinerProposalItem
}

function makeProposal(
  overrides: Partial<OutlinerProposal> & { items?: OutlinerProposalItem[] } = {},
): OutlinerProposal {
  return {
    id: 'prop-1',
    status: 'pending',
    mode: 'cold-start' as ProposalMode,
    baseDocumentVersion: 0,
    items: overrides.items ?? [makeItem('i1'), makeItem('i2')],
    usedContext: {
      bibleSections: [],
      codexEntryIds: [],
      neighborNodes: [],
      chapterSummaries: [],
    },
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  } as OutlinerProposal
}

const mockApplyItems = vi.fn()
const mockRevertProposal = vi.fn()
const mockResolveProposal = vi.fn()

function installMusesApi(): void {
  Object.defineProperty(window, 'muses', {
    value: {
      outline: {
        applyItems: mockApplyItems,
        revertProposal: mockRevertProposal,
        resolveProposal: mockResolveProposal,
      },
    },
    writable: true,
    configurable: true,
  })
}

const baseProps = {
  bookId: 'b1',
  docVersion: 5,
  onClose: vi.fn(),
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  mockApplyItems.mockResolvedValue({
    newVersion: 6,
    applyId: 'apply-1',
    results: [
      { itemId: 'i1', status: 'applied' },
      { itemId: 'i2', status: 'skipped' },
    ],
    impactSet: [],
  })
  mockRevertProposal.mockResolvedValue(undefined)
  mockResolveProposal.mockResolvedValue(undefined)
  baseProps.onClose = vi.fn()
  installMusesApi()
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  delete (window as unknown as { muses?: unknown }).muses
})

describe('StagedReviewPanel', () => {
  it('renders all items with checkboxes', () => {
    const proposal = makeProposal({
      items: [makeItem('i1'), makeItem('i2'), makeItem('i3')],
    })
    render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes.length).toBe(3)
    expect(screen.getByText('reason i1')).toBeTruthy()
    expect(screen.getByText('reason i2')).toBeTruthy()
    expect(screen.getByText('reason i3')).toBeTruthy()
  })

  it('canApply=false items have disabled checkbox', () => {
    const proposal = makeProposal({
      items: [makeItem('i1', { canApply: false, notes: '上下文过期' }), makeItem('i2')],
    })
    const { container } = render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(checkboxes[0]!.disabled).toBe(true)
    expect(checkboxes[1]!.disabled).toBe(false)
    // Destructive/canApply-false styling on the li
    expect(container.querySelectorAll('.ow-staged-item.disabled').length).toBe(1)
  })

  it('destructive items get red-border class and start unchecked', () => {
    const proposal = makeProposal({
      items: [makeItem('i1', { destructive: true }), makeItem('i2')],
    })
    const { container } = render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    expect(container.querySelectorAll('.ow-staged-item.destructive').length).toBe(1)
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    // Destructive starts unchecked (must be explicitly checked)
    expect(checkboxes[0]!.checked).toBe(false)
    // Non-destructive canApply starts checked
    expect(checkboxes[1]!.checked).toBe(true)
  })

  it('apply calls IPC with checked itemIds', async () => {
    const proposal = makeProposal({
      items: [makeItem('i1'), makeItem('i2'), makeItem('i3', { destructive: true })],
    })
    render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    // i1 + i2 are checked by default (non-destructive, canApply). i3
    // (destructive) is unchecked. Apply should send i1 + i2.
    const applyBtn = screen.getByText('应用所选 (2)')
    await act(async () => {
      fireEvent.click(applyBtn)
    })
    expect(mockApplyItems).toHaveBeenCalledWith({
      bookId: 'b1',
      proposalId: 'prop-1',
      itemIds: ['i1', 'i2'],
      expectedVersion: 5,
    })
  })

  it('shows result bubbles after apply', async () => {
    const proposal = makeProposal({ items: [makeItem('i1'), makeItem('i2')] })
    render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    await act(async () => {
      fireEvent.click(screen.getByText('应用所选 (2)'))
    })
    expect(screen.getByTestId('ow-staged-result-i1')).toBeTruthy()
    expect(screen.getByTestId('ow-staged-result-i2')).toBeTruthy()
    expect(screen.getByText('已应用')).toBeTruthy()
    expect(screen.getByText('已跳过')).toBeTruthy()
  })

  it('revert countdown appears after successful apply', async () => {
    const proposal = makeProposal({ items: [makeItem('i1'), makeItem('i2')] })
    render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    await act(async () => {
      fireEvent.click(screen.getByText('应用所选 (2)'))
    })
    expect(screen.getByTestId('ow-revert-toast')).toBeTruthy()
    expect(screen.getByText('8s')).toBeTruthy()
    // Tick one second
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByText('7s')).toBeTruthy()
  })

  it('revert uses applyResult.newVersion, not panel-open docVersion (S2 fix)', async () => {
    const proposal = makeProposal({ items: [makeItem('i1'), makeItem('i2')] })
    render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    await act(async () => {
      fireEvent.click(screen.getByText('应用所选 (2)'))
    })
    await act(async () => {
      fireEvent.click(screen.getByText('撤销应用'))
    })
    expect(mockRevertProposal).toHaveBeenCalledWith({
      bookId: 'b1',
      proposalId: 'prop-1',
      // newVersion=6 from apply result, NOT docVersion=5
      expectedVersion: 6,
    })
  })

  it('reject calls resolveProposal with rejected resolution', async () => {
    const proposal = makeProposal({ items: [makeItem('i1')] })
    render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    await act(async () => {
      fireEvent.click(screen.getByText('全部拒绝'))
    })
    expect(mockResolveProposal).toHaveBeenCalledWith({
      bookId: 'b1',
      proposalId: 'prop-1',
      resolution: 'rejected',
      expectedVersion: 5,
    })
    expect(baseProps.onClose).toHaveBeenCalled()
  })

  it('unchecked items are not in apply itemIds', async () => {
    const proposal = makeProposal({
      items: [makeItem('i1'), makeItem('i2'), makeItem('i3')],
    })
    render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    // All 3 start checked. Uncheck i2.
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    await act(async () => {
      fireEvent.click(checkboxes[1]!)
    })
    expect(checkboxes[1]!.checked).toBe(false)
    await act(async () => {
      fireEvent.click(screen.getByText('应用所选 (2)'))
    })
    const call = mockApplyItems.mock.calls[0]?.[0] as { itemIds: string[] }
    expect(call.itemIds).toContain('i1')
    expect(call.itemIds).toContain('i3')
    expect(call.itemIds).not.toContain('i2')
  })

  it('MED-1: 全部拒绝 hidden after apply (post-apply reject would mismatch)', async () => {
    const proposal = makeProposal({ items: [makeItem('i1'), makeItem('i2')] })
    render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    // Pre-apply: reject button present.
    expect(screen.getByText('全部拒绝')).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByText('应用所选 (2)'))
    })
    // Post-apply: reject button gone (flow is now revert/close, not reject).
    expect(screen.queryByText('全部拒绝')).toBeNull()
    // resolveProposal must NOT be called post-apply.
    expect(mockResolveProposal).not.toHaveBeenCalled()
  })

  it('MED-2: apply IPC throw surfaces a panel error (not silent)', async () => {
    mockApplyItems.mockRejectedValueOnce(new Error('IPC transport down'))
    const proposal = makeProposal({ items: [makeItem('i1')] })
    render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    await act(async () => {
      fireEvent.click(screen.getByText('应用所选 (1)'))
    })
    expect(screen.getByTestId('ow-staged-panel-error')).toBeTruthy()
    expect(screen.getByText('IPC transport down')).toBeTruthy()
  })

  it('MED-2: revert IPC throw surfaces a panel error (not silent)', async () => {
    mockRevertProposal.mockRejectedValueOnce(new Error('revert version mismatch'))
    const proposal = makeProposal({ items: [makeItem('i1')] })
    render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    await act(async () => {
      fireEvent.click(screen.getByText('应用所选 (1)'))
    })
    await act(async () => {
      fireEvent.click(screen.getByText('撤销应用'))
    })
    expect(screen.getByTestId('ow-staged-panel-error')).toBeTruthy()
    expect(screen.getByText('revert version mismatch')).toBeTruthy()
  })

  it('MED-2: reject IPC throw surfaces a panel error and does not close', async () => {
    mockResolveProposal.mockRejectedValueOnce(new Error('resolve failed'))
    const proposal = makeProposal({ items: [makeItem('i1')] })
    render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    await act(async () => {
      fireEvent.click(screen.getByText('全部拒绝'))
    })
    expect(screen.getByTestId('ow-staged-panel-error')).toBeTruthy()
    expect(screen.getByText('resolve failed')).toBeTruthy()
    // onClose must NOT fire on reject failure (panel stays open).
    expect(baseProps.onClose).not.toHaveBeenCalled()
  })
})
