// use-run-events.ts
import { useEffect, useMemo, useRef, useState } from 'react'
import type { RunArchiveEvent, RunMeta } from '@muses/writing-contracts'
import { reduceRunEvents, type RunView } from '../components/right-sidebar/transcript/run-view.js'
import { onRendererRunPurged } from '../utils/run-purge-notification'

const LIVE_META = (runId: string): RunMeta => ({
  runId, chapter: 0, bookId: '', startedAt: 0, status: 'running', recordingComplete: true,
})

export function useRunEvents(
  runId: string | null,
  opts: { live: boolean },
): RunView | null {
  const [events, setEvents] = useState<RunArchiveEvent[]>([])
  const [meta, setMeta] = useState<RunMeta | null>(null)
  const [status, setStatus] = useState<RunView['status'] | null>(null)
  const seqRef = useRef(0)

  // history: one-shot read
  useEffect(() => {
    if (!runId || opts.live) return
    let cancelled = false
    void (async () => {
      const res = await window.muses?.runs.read(runId)
      if (cancelled || !res) return
      setEvents([...res.events])
      setMeta(res.meta)
      setStatus(null)
    })()
    return () => { cancelled = true }
  }, [runId, opts.live])

  // live: subscribe
  useEffect(() => {
    if (!runId || !opts.live) return
    setEvents([])
    setMeta(LIVE_META(runId))
    setStatus('running')
    seqRef.current = 0
    const offStream = window.muses?.events.onPipelineStream((p) => {
      if (p.runId !== runId) return
      setEvents((prev) => [...prev, {
        type: 'delta', t: seqRef.current++, stage: p.stage, agent: p.agent,
        kind: p.kind, text: p.delta,
      }])
    })
    const offPhase = window.muses?.events.onPipelinePhase((p) => {
      if (p.runId !== runId) return
      setEvents((prev) => [...prev, { type: 'stage-entered', t: seqRef.current++, stage: p.phase, agent: agentForPhase(p.phase) }])
    })
    const offDone = window.muses?.events.onPipelineStreamDone((p) => {
      if (p.runId !== runId) return
      setStatus(
        p.ok ? 'completed'
        : p.error === 'aborted' ? 'aborted'
        : p.error === 'staged' ? 'staged'
        : 'errored',
      )
    })
    const offAudit = window.muses?.events.onPipelineAuditReport?.((p) => {
      if (p.runId !== runId) return
      setEvents((prev) => [...prev, { type: 'audit-report', t: seqRef.current++, report: p.report }])
    })
    const offStaged = window.muses?.events.onRunStaged?.((p) => {
      if (p.runId !== runId) return
      setStatus('staged')
      setEvents((prev) => [...prev, {
        type: 'run-staged',
        t: seqRef.current++,
        runId: p.runId,
        reason: p.reason,
        phase: p.phase,
        ...(p.message !== undefined ? { message: p.message } : {}),
        recoverable: p.recoverable,
        availableActions: p.availableActions,
      }])
    })
    const handlePurged = (p: { runId: string; chapter: number; purgedRefs: number }) => {
      if (p.runId !== runId) return
      setStatus('purged')
      setEvents((prev) => [...prev, {
        type: 'run-purged',
        t: seqRef.current++,
        runId: p.runId,
        chapter: p.chapter,
        purgedRefs: p.purgedRefs,
      }])
    }
    const offPurged = window.muses?.events.onRunPurged?.(handlePurged)
    const offLocalPurged = onRendererRunPurged(handlePurged)
    return () => { offStream?.(); offPhase?.(); offDone?.(); offAudit?.(); offStaged?.(); offPurged?.(); offLocalPurged() }
  }, [runId, opts.live])

  return useMemo(() => {
    if (!runId || !meta) return null
    const view = reduceRunEvents(events, meta)
    if (status) view.status = status
    return view
  }, [runId, events, meta, status])
}

function agentForPhase(phase: string): string {
  const map: Record<string, string> = {
    planning: 'planner', writing: 'writer', revising: 'reviser',
    auditing: 'auditor', composing: 'composer', extracting: 'extractor', reconciling: 'reconciler',
  }
  return map[phase] ?? phase
}
