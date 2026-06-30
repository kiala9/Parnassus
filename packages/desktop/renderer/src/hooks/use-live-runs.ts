import { useState, useEffect, useCallback, useRef } from 'react'
import type { LiveRun, LiveRunCommand, LiveRunCommandResult } from '../../../shared/ipc-contract'

export interface UseLiveRunsResult {
  runs: LiveRun[]
  snapshotVersion: number
  loading: boolean
  refresh: () => Promise<void>
  command: (runId: string, cmd: LiveRunCommand) => Promise<LiveRunCommandResult>
}

export function useLiveRuns(): UseLiveRunsResult {
  const [runs, setRuns] = useState<LiveRun[]>([])
  const [snapshotVersion, setSnapshotVersion] = useState<number>(0)
  const [loading, setLoading] = useState(true)

  const snapshotVersionRef = useRef(0)
  const runsRef = useRef<LiveRun[]>([])

  const updateState = useCallback((version: number, newRuns: LiveRun[]) => {
    snapshotVersionRef.current = version
    runsRef.current = newRuns
    setSnapshotVersion(version)
    setRuns(newRuns)
  }, [])

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const res = await window.muses?.liveRuns?.list()
      if (res) {
        updateState(res.snapshotVersion, res.runs)
      }
    } catch (err) {
      console.error('Failed to list live runs:', err)
    } finally {
      setLoading(false)
    }
  }, [updateState])

  const command = useCallback(async (runId: string, cmd: LiveRunCommand): Promise<LiveRunCommandResult> => {
    try {
      const fn = window.muses?.liveRuns?.command
      if (!fn) return { kind: 'disabled', reason: 'live runs unavailable' }
      return await fn(runId, cmd)
    } catch (err) {
      console.error('Failed to run live run command:', err)
      return { kind: 'disabled', reason: String(err) }
    }
  }, [])

  useEffect(() => {
    void refresh()

    // window.muses (or individual IPC namespaces) may be absent — e.g. the
    // preload bridge isn't wired, or in tests that don't stub it. Degrade
    // gracefully (no live updates) instead of crashing the whole tree, matching
    // the window.muses? convention used by sibling hooks (use-pipeline-status).
    const noop = (): void => {}
    const offChanged = window.muses?.liveRuns?.onChanged?.((payload) => {
      const currentVersion = snapshotVersionRef.current
      if (payload.version === currentVersion + 1) {
        let nextRuns = [...runsRef.current]
        if (payload.kind === 'upsert') {
          const index = nextRuns.findIndex((r) => r.id === payload.run.id)
          if (index !== -1) {
            nextRuns[index] = payload.run
          } else {
            nextRuns.push(payload.run)
          }
        } else if (payload.kind === 'remove') {
          nextRuns = nextRuns.filter((r) => r.id !== payload.id)
        }
        updateState(payload.version, nextRuns)
      } else {
        console.warn(`Version gap detected (local: ${currentVersion}, event: ${payload.version}). Triggering full refresh.`)
        void refresh()
      }
    }) ?? noop

    const handleFocus = () => {
      void refresh()
    }
    window.addEventListener('focus', handleFocus)

    const offRunEnded = window.muses?.events?.onRunEnded?.(() => {
      void refresh()
    }) ?? noop

    const offOutlinerFailed = window.muses?.outline?.onOutlinerFailed?.(() => {
      void refresh()
    }) ?? noop

    return () => {
      offChanged()
      window.removeEventListener('focus', handleFocus)
      offRunEnded()
      offOutlinerFailed()
    }
  }, [refresh, updateState])

  return {
    runs,
    snapshotVersion,
    loading,
    refresh,
    command,
  }
}
