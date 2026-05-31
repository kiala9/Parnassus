// use-runs.ts
import { useCallback, useEffect, useState } from 'react'
import type { RunIndexEntry } from '@muses/writing-contracts'
import { onRendererRunPurged } from '../utils/run-purge-notification'

export interface UseRunsResult {
  runs: RunIndexEntry[]
  loading: boolean
  refresh: () => Promise<void>
}

function sortByStartedDesc(list: RunIndexEntry[]): RunIndexEntry[] {
  return [...list].sort((a, b) => b.startedAt - a.startedAt)
}

export function useRuns(): UseRunsResult {
  const [runs, setRuns] = useState<RunIndexEntry[]>([])
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const list = (await window.muses?.runs.list()) ?? []
      setRuns(sortByStartedDesc(list))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const offEnded = window.muses?.events.onRunEnded(() => {
      void refresh()
    })
    const offPurged = window.muses?.events.onRunPurged?.(() => {
      void refresh()
    })
    const offLocalPurged = onRendererRunPurged(() => {
      void refresh()
    })
    return () => { offEnded?.(); offPurged?.(); offLocalPurged() }
  }, [refresh])

  return { runs, loading, refresh }
}
