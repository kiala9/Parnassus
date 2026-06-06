// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { PipelinePhaseChip } from './PipelinePhaseChip'

vi.mock('../../hooks/use-pipeline-status', () => ({
  usePipelineStatus: vi.fn(),
  pipelineStatusLabel: vi.fn(() => '就绪'),
}))

vi.mock('../../hooks/use-continuity-notifications', () => ({
  useContinuityNotifications: vi.fn(),
}))

import { usePipelineStatus } from '../../hooks/use-pipeline-status'
import { useContinuityNotifications } from '../../hooks/use-continuity-notifications'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('PipelinePhaseChip', () => {
  it('shows a notification badge when idle and pending notifications exist', async () => {
    vi.mocked(usePipelineStatus).mockReturnValue({
      bookId: 'bk1',
      phase: 'idle',
      chapter: null,
      chapterTag: null,
      hasPipeline: true,
    })
    vi.mocked(useContinuityNotifications).mockReturnValue({
      runtimeState: null,
      pendingIntervalSuggestions: [],
      pendingCount: 2,
      resolvingSuggestionId: null,
      resolveIntervalSuggestion: vi.fn(),
      refresh: vi.fn(),
    })

    render(<PipelinePhaseChip />)

    await waitFor(() => {
      expect(document.querySelector('.pipeline-phase-chip-badge')).not.toBeNull()
    })
    expect(screen.getByLabelText('2 条待处理通知')).toBeInTheDocument()
  })

  it('does not show a notification badge while running', async () => {
    vi.mocked(usePipelineStatus).mockReturnValue({
      bookId: 'bk1',
      phase: 'writing',
      chapter: 1,
      chapterTag: null,
      hasPipeline: true,
      kind: 'chapter',
    })
    vi.mocked(useContinuityNotifications).mockReturnValue({
      runtimeState: null,
      pendingIntervalSuggestions: [],
      pendingCount: 1,
      resolvingSuggestionId: null,
      resolveIntervalSuggestion: vi.fn(),
      refresh: vi.fn(),
    })

    render(<PipelinePhaseChip />)

    await waitFor(() => {
      expect(document.querySelector('.pipeline-phase-chip-dot')).not.toBeNull()
    })
    expect(document.querySelector('.pipeline-phase-chip-badge')).toBeNull()
  })
})
