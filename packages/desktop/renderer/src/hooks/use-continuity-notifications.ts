import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ContinuityIntervalSuggestion } from '@muses/writing-contracts'
import type { ContinuityAuditStateView } from '../types/global'

export function useContinuityNotifications() {
  const [runtimeState, setRuntimeState] = useState<ContinuityAuditStateView | null>(null)
  const [resolvingSuggestionId, setResolvingSuggestionId] = useState<string | null>(null)
  const refreshRequestIdRef = useRef(0)
  const mountedRef = useRef(true)

  const refresh = useCallback(async () => {
    const requestId = ++refreshRequestIdRef.current
    try {
      const next = await window.muses?.continuityAudit?.getState?.()
      if (next && mountedRef.current && requestId === refreshRequestIdRef.current) {
        setRuntimeState(next)
      }
    } catch {
      // keep current state
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void refresh()
    const offMusesEvent = window.muses?.events?.onMusesEvent?.((event) => {
      if (event.type === 'continuity.intervalSuggestion') {
        void refresh()
      }
    })
    const offGateUpdated = window.muses?.continuityAudit?.onGateUpdated?.(() => {
      void refresh()
    })
    return () => {
      mountedRef.current = false
      offMusesEvent?.()
      offGateUpdated?.()
    }
  }, [refresh])

  const pendingIntervalSuggestions = useMemo(
    () =>
      (runtimeState?.continuityIntervalSuggestions ?? []).filter(
        (suggestion) => suggestion.status === 'pending',
      ),
    [runtimeState],
  )

  const pendingCount = pendingIntervalSuggestions.length

  const resolveIntervalSuggestion = useCallback(
    async (suggestion: ContinuityIntervalSuggestion, action: 'accept' | 'dismiss') => {
      setResolvingSuggestionId(suggestion.id)
      try {
        const next = await window.muses.continuityAudit.resolveIntervalSuggestion({
          suggestionId: suggestion.id,
          action,
        })
        setRuntimeState(next)
      } finally {
        setResolvingSuggestionId(null)
      }
    },
    [],
  )

  return {
    runtimeState,
    pendingIntervalSuggestions,
    pendingCount,
    resolvingSuggestionId,
    resolveIntervalSuggestion,
    refresh,
  }
}
