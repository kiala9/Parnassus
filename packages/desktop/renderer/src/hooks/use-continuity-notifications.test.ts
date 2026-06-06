// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useContinuityNotifications } from './use-continuity-notifications'

const PENDING_SUGGESTION = {
  id: 'cis-1',
  kind: 'continuity_interval_suggestion' as const,
  status: 'pending' as const,
  triggerPasses: 3,
  currentIntervalChapters: 10,
  suggestedIntervalChapters: 20,
  createdAt: '2026-06-06T00:00:00.000Z',
}

function installMocks(getStateSequence: Array<Record<string, unknown>>) {
  let idx = 0
  let gateHandler: (() => void) | undefined
  let musesEventHandler: ((event: { type: string }) => void) | undefined
  const getState = vi.fn(async () => getStateSequence[Math.min(idx++, getStateSequence.length - 1)])
  const resolveIntervalSuggestion = vi.fn(async () => ({
    consecutiveContinuityPasses: 0,
    continuityIntervalOverride: 20,
    continuityIntervalSuggestions: [],
  }))

  ;(globalThis.window as { muses?: unknown }).muses = {
    continuityAudit: {
      getState,
      resolveIntervalSuggestion,
      onGateUpdated: (cb: () => void) => {
        gateHandler = cb
        return () => {
          gateHandler = undefined
        }
      },
    },
    events: {
      onMusesEvent: (cb: (event: { type: string }) => void) => {
        musesEventHandler = cb
        return () => {
          musesEventHandler = undefined
        }
      },
    },
  }

  return { getState, resolveIntervalSuggestion, getGateHandler: () => gateHandler, getMusesEventHandler: () => musesEventHandler }
}

describe('useContinuityNotifications', () => {
  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
    vi.restoreAllMocks()
  })

  it('loads pending interval suggestions on mount', async () => {
    installMocks([{
      consecutiveContinuityPasses: 3,
      continuityIntervalSuggestions: [PENDING_SUGGESTION],
    }])
    const { result } = renderHook(() => useContinuityNotifications())
    await waitFor(() => expect(result.current.pendingCount).toBe(1))
    expect(result.current.pendingIntervalSuggestions[0]?.id).toBe('cis-1')
  })

  it('refreshes when continuity.intervalSuggestion event fires', async () => {
    const mocks = installMocks([
      { consecutiveContinuityPasses: 0, continuityIntervalSuggestions: [] },
      { consecutiveContinuityPasses: 3, continuityIntervalSuggestions: [PENDING_SUGGESTION] },
    ])
    const { result } = renderHook(() => useContinuityNotifications())
    await waitFor(() => expect(mocks.getState).toHaveBeenCalledTimes(1))

    act(() => {
      mocks.getMusesEventHandler()?.({ type: 'continuity.intervalSuggestion' })
    })

    await waitFor(() => expect(result.current.pendingCount).toBe(1))
    expect(mocks.getState).toHaveBeenCalledTimes(2)
  })

  it('resolves interval suggestions through IPC', async () => {
    const mocks = installMocks([{
      consecutiveContinuityPasses: 3,
      continuityIntervalSuggestions: [PENDING_SUGGESTION],
    }])
    const { result } = renderHook(() => useContinuityNotifications())
    await waitFor(() => expect(result.current.pendingCount).toBe(1))

    await act(async () => {
      await result.current.resolveIntervalSuggestion(PENDING_SUGGESTION, 'accept')
    })

    expect(mocks.resolveIntervalSuggestion).toHaveBeenCalledWith({
      suggestionId: 'cis-1',
      action: 'accept',
    })
    await waitFor(() => expect(result.current.pendingCount).toBe(0))
  })
})
