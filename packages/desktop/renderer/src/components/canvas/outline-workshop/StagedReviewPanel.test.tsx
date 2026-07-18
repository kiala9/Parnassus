// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, screen, cleanup, act, waitFor } from '@testing-library/react'
import { StagedReviewPanel } from './StagedReviewPanel.js'
import type { OutlineDocument, OutlineNode, OutlinerProposal, OutlinerProposalItem, ProposalMode } from '@muses/writing-contracts'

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

function makeNode(id: string, title: string): OutlineNode {
  return {
    id,
    type: 'chapter',
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: 'chapter-default',
      summary: '',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'ai_draft',
    },
    contentStatus: 'planned',
    provenance: { source: 'outliner' },
    children: [],
    wordCount: 0,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  } as OutlineNode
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

  it('does not expose stale target ids or generated English diff summaries', () => {
    const staleId = '5d08523c-241e-48da-ae83-8f479249a583'
    const proposal = makeProposal({
      mode: 'single-chapter',
      items: [
        makeItem('i1', {
          kind: 'update',
          targetNodeId: staleId,
          canApply: false,
          notes: `Target node not found: ${staleId}`,
          reason: '本章建议围绕第一次主动选择展开。',
          diffPreview: {
            summary: `Update "${staleId}" outline`,
            affectedNodeIds: [staleId],
          },
        }),
      ],
    })

    const { container } = render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    const text = container.textContent ?? ''

    expect(text).toContain('目标节点已不存在')
    expect(text).toContain('本章建议围绕第一次主动选择展开。')
    expect(text).not.toContain(staleId)
    expect(text).not.toContain('Update')
    expect(text).not.toContain('outline')
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText('应用所选 (0)')).toBeTruthy()
  })

  it('uses outline node titles instead of node ids for item targets', () => {
    const nodes: OutlineDocument['nodes'] = {
      'ch-1': makeNode('ch-1', '第1章'),
    }
    const proposal = makeProposal({
      items: [
        makeItem('i1', {
          kind: 'update',
          targetNodeId: 'ch-1',
          reason: '补强冲突。',
          diffPreview: { summary: 'Update "ch-1" outline', affectedNodeIds: ['ch-1'] },
        }),
      ],
    })

    const { container } = render(
      <StagedReviewPanel
        proposal={proposal}
        nodes={nodes}
        {...baseProps}
      />,
    )
    const text = container.textContent ?? ''

    expect(text).toContain('修改「第1章」')
    expect(text).not.toContain('ch-1')
    expect(text).not.toContain('Update')
  })

  // Fix A: a create item used to render "新建 / 新建节点 / 新建大纲节点" — three
  // redundant "新建". Show the proposed title + a type-aware kind label instead.
  it('a create item shows the proposed title, not the triple 新建 repeat', () => {
    const proposal = makeProposal({
      mode: 'chapter-create',
      items: [makeItem('c1', { kind: 'create', patch: { type: 'chapter', title: '便利店验证记录' } })],
    })
    const { container } = render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    const text = container.textContent ?? ''
    expect(text).toContain('新建章节')
    expect(text).toContain('「便利店验证记录」')
    expect(text).not.toContain('新建节点')
    expect(text).not.toContain('新建大纲节点')
  })

  it('a create item without a title falls back to 新章 and still drops the redundant diff line', () => {
    const proposal = makeProposal({
      mode: 'chapter-create',
      items: [makeItem('c2', { kind: 'create', patch: { type: 'chapter' } })],
    })
    const { container } = render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    const text = container.textContent ?? ''
    expect(text).toContain('新建章节')
    expect(text).toContain('新章')
    expect(text).not.toContain('新建大纲节点')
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

  it('maps every apply result to the shared lifecycle badge axis', async () => {
    mockApplyItems.mockResolvedValueOnce({
      newVersion: 6,
      applyId: 'apply-1',
      results: [
        { itemId: 'i1', status: 'applied' },
        { itemId: 'i2', status: 'skipped' },
        { itemId: 'i3', status: 'conflict' },
        { itemId: 'i4', status: 'failed' },
      ],
      impactSet: [],
    })
    const proposal = makeProposal({
      items: [makeItem('i1'), makeItem('i2'), makeItem('i3'), makeItem('i4')],
    })
    render(<StagedReviewPanel proposal={proposal} {...baseProps} />)

    await act(async () => {
      fireEvent.click(screen.getByText('应用所选 (4)'))
    })

    expect(screen.getByTestId('ow-staged-result-i1')).toHaveClass('card-badge--success')
    expect(screen.getByTestId('ow-staged-result-i2')).toHaveClass('card-badge--neutral')
    expect(screen.getByTestId('ow-staged-result-i3')).toHaveClass('card-badge--warn')
    expect(screen.getByTestId('ow-staged-result-i4')).toHaveClass('card-badge--fail')
  })

  it('revert countdown appears after successful apply', async () => {
    const proposal = makeProposal({ items: [makeItem('i1'), makeItem('i2')] })
    render(<StagedReviewPanel proposal={proposal} {...baseProps} />)
    await act(async () => {
      fireEvent.click(screen.getByText('应用所选 (2)'))
    })
    expect(screen.getByTestId('ow-revert-toast')).toBeTruthy()
    expect(screen.getByText('5s')).toBeTruthy()
    // Tick one second
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByText('4s')).toBeTruthy()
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

  it('D#16: clean all-applied apply fires onSettled and closes the panel', async () => {
    mockApplyItems.mockResolvedValueOnce({
      newVersion: 6,
      applyId: 'apply-1',
      results: [
        { itemId: 'i1', status: 'applied' },
        { itemId: 'i2', status: 'applied' },
      ],
      impactSet: [],
    })
    const onSettled = vi.fn()
    const proposal = makeProposal({ items: [makeItem('i1'), makeItem('i2')] })
    render(
      <StagedReviewPanel
        proposal={proposal}
        {...baseProps}
        onSettled={onSettled}
      />,
    )
    await act(async () => {
      fireEvent.click(screen.getByText('应用所选 (2)'))
    })
    expect(onSettled).toHaveBeenCalledTimes(1)
    // onSettled receives applyState carrying newVersion for revert.
    const settledArg = onSettled.mock.calls[0]?.[0] as { newVersion: number; anyApplied: boolean }
    expect(settledArg.newVersion).toBe(6)
    expect(settledArg.anyApplied).toBe(true)
    // Panel closes (collapses into the parent-owned banner).
    expect(baseProps.onClose).toHaveBeenCalledTimes(1)
  })

  it('D#16: mixed apply (skipped/conflict/failed) does NOT fire onSettled and keeps panel open', async () => {
    // Default mock returns 1 applied + 1 skipped (mixed).
    const onSettled = vi.fn()
    const proposal = makeProposal({ items: [makeItem('i1'), makeItem('i2')] })
    render(
      <StagedReviewPanel
        proposal={proposal}
        {...baseProps}
        onSettled={onSettled}
      />,
    )
    await act(async () => {
      fireEvent.click(screen.getByText('应用所选 (2)'))
    })
    // Mixed results → panel stays open, no collapse.
    expect(onSettled).not.toHaveBeenCalled()
    expect(baseProps.onClose).not.toHaveBeenCalled()
    // Inline revert toast still shown so the author can revert the partial apply.
    expect(screen.getByTestId('ow-revert-toast')).toBeTruthy()
  })
})
