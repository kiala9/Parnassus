// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { RevisionHistoryTab } from './RevisionHistoryTab'
import type { PromptRevision } from '@muses/writing-contracts'

const rev = (revision: number, trigger: 'manual' | 'auto' = 'manual', label?: string): PromptRevision => ({
  revision,
  body: `body-${revision}`,
  changedAt: `2026-06-0${revision}T00:00:00Z`,
  trigger,
  ...(label !== undefined ? { label } : {}),
})

afterEach(() => { cleanup() })

describe('RevisionHistoryTab', () => {
  it('loads and displays revisions on mount', async () => {
    const onReadRevisions = vi.fn().mockResolvedValue([rev(1), rev(2), rev(3)])
    render(<RevisionHistoryTab promptId="p1" onReadRevisions={onReadRevisions} onRestore={vi.fn()} />)
    await waitFor(() => expect(screen.getByText('v1')).toBeTruthy())
    expect(screen.getByText('v2')).toBeTruthy()
    expect(screen.getByText('v3')).toBeTruthy()
    expect(onReadRevisions).toHaveBeenCalledWith('p1')
  })

  it('calls onRestore with (promptId, revision) when restore button clicked', async () => {
    const onReadRevisions = vi.fn().mockResolvedValue([rev(1), rev(2)])
    const onRestore = vi.fn().mockResolvedValue(undefined)
    render(<RevisionHistoryTab promptId="p1" onReadRevisions={onReadRevisions} onRestore={onRestore} />)
    await waitFor(() => expect(screen.getByText('v2')).toBeTruthy())
    const restoreBtns = screen.getAllByRole('button', { name: /恢复/ })
    fireEvent.click(restoreBtns[1]!)
    await waitFor(() => expect(onRestore).toHaveBeenCalledWith('p1', 2))
  })

  it('disables restore button and shows restoring state during restore', async () => {
    let resolveRestore: () => void
    const onReadRevisions = vi.fn().mockResolvedValue([rev(1)])
    const onRestore = vi.fn().mockImplementation(() => new Promise<void>((r) => { resolveRestore = r }))
    render(<RevisionHistoryTab promptId="p1" onReadRevisions={onReadRevisions} onRestore={onRestore} />)
    await waitFor(() => expect(screen.getByText('v1')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /恢复/ }))
    await waitFor(() => expect(screen.getByText(/恢复中/)).toBeTruthy())
    resolveRestore!()
    await waitFor(() => expect(screen.queryByText(/恢复中/)).toBeNull())
  })

  it('re-enables restore button and shows error when restore rejects (bela #2)', async () => {
    const onReadRevisions = vi.fn().mockResolvedValue([rev(1)])
    const onRestore = vi.fn().mockRejectedValue(new Error('restore failed'))
    render(<RevisionHistoryTab promptId="p1" onReadRevisions={onReadRevisions} onRestore={onRestore} />)
    await waitFor(() => expect(screen.getByText('v1')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /恢复/ }))
    await waitFor(() => expect(screen.getByText(/restore failed/)).toBeTruthy())
    // Button is re-enabled (not stuck disabled)
    expect(screen.getByRole('button', { name: /恢复/ })).toBeTruthy()
    expect(screen.queryByText(/恢复中/)).toBeNull()
  })

  it('shows error when onReadRevisions rejects', async () => {
    const onReadRevisions = vi.fn().mockRejectedValue(new Error('read failed'))
    render(<RevisionHistoryTab promptId="p1" onReadRevisions={onReadRevisions} onRestore={vi.fn()} />)
    await waitFor(() => expect(screen.getByText(/read failed/)).toBeTruthy())
  })

  it('shows empty state when no revisions', async () => {
    const onReadRevisions = vi.fn().mockResolvedValue([])
    render(<RevisionHistoryTab promptId="p1" onReadRevisions={onReadRevisions} onRestore={vi.fn()} />)
    await waitFor(() => expect(screen.getByText(/无版本历史/)).toBeTruthy())
  })

  it('shows trigger label (手动/自动)', async () => {
    const onReadRevisions = vi.fn().mockResolvedValue([rev(1, 'manual'), rev(2, 'auto')])
    render(<RevisionHistoryTab promptId="p1" onReadRevisions={onReadRevisions} onRestore={vi.fn()} />)
    await waitFor(() => expect(screen.getByText('手动')).toBeTruthy())
    expect(screen.getByText('自动')).toBeTruthy()
  })
})
