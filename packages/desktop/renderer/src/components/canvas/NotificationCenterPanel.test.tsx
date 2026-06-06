// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NotificationCenterPanel } from './NotificationCenterPanel'

const PENDING_SUGGESTION = {
  id: 'cis-1',
  kind: 'continuity_interval_suggestion' as const,
  status: 'pending' as const,
  triggerPasses: 3,
  currentIntervalChapters: 10,
  suggestedIntervalChapters: 20,
  createdAt: '2026-06-06T00:00:00.000Z',
}

type NotificationTestMuses = {
  continuityAudit: Pick<
    Window['muses']['continuityAudit'],
    'getState' | 'resolveIntervalSuggestion' | 'onGateUpdated'
  >
  events: Pick<Window['muses']['events'], 'onMusesEvent'>
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function installWindow(getState: ReturnType<typeof vi.fn>, resolveIntervalSuggestion: ReturnType<typeof vi.fn>) {
  ;(window as unknown as { muses: NotificationTestMuses }).muses = {
    continuityAudit: {
      getState,
      resolveIntervalSuggestion,
      onGateUpdated: vi.fn(() => () => undefined),
    },
    events: {
      onMusesEvent: vi.fn(() => () => undefined),
    },
  }
}

describe('NotificationCenterPanel', () => {
  it('shows empty state when there are no pending notifications', async () => {
    installWindow(
      vi.fn().mockResolvedValue({
        consecutiveContinuityPasses: 0,
        continuityIntervalSuggestions: [],
      }),
      vi.fn(),
    )
    render(<NotificationCenterPanel onClose={() => undefined} />)
    await waitFor(() => expect(screen.getByText('暂无通知')).toBeInTheDocument())
  })

  it('renders a pending interval suggestion and accepts it', async () => {
    const resolveIntervalSuggestion = vi.fn().mockResolvedValue({
      consecutiveContinuityPasses: 0,
      continuityIntervalOverride: 20,
      continuityIntervalSuggestions: [],
    })
    installWindow(
      vi.fn().mockResolvedValue({
        consecutiveContinuityPasses: 3,
        continuityIntervalSuggestions: [PENDING_SUGGESTION],
      }),
      resolveIntervalSuggestion,
    )
    render(<NotificationCenterPanel onClose={() => undefined} />)

    await waitFor(() => {
      expect(screen.getByText(/本书连续 3 次通过连续性审计/)).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: '允许' }))

    await waitFor(() => {
      expect(resolveIntervalSuggestion).toHaveBeenCalledWith({
        suggestionId: 'cis-1',
        action: 'accept',
      })
    })
    expect(screen.getByText('已为本书调大审计间隔')).toBeInTheDocument()
  })

  it('dismisses a pending interval suggestion', async () => {
    const resolveIntervalSuggestion = vi.fn().mockResolvedValue({
      consecutiveContinuityPasses: 0,
      continuityIntervalSuggestions: [],
    })
    installWindow(
      vi.fn().mockResolvedValue({
        consecutiveContinuityPasses: 3,
        continuityIntervalSuggestions: [PENDING_SUGGESTION],
      }),
      resolveIntervalSuggestion,
    )
    render(<NotificationCenterPanel onClose={() => undefined} />)

    await waitFor(() => {
      expect(screen.getByText(/本书连续 3 次通过连续性审计/)).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: '忽略' }))

    await waitFor(() => {
      expect(resolveIntervalSuggestion).toHaveBeenCalledWith({
        suggestionId: 'cis-1',
        action: 'dismiss',
      })
    })
  })
})
