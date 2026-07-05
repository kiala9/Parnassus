// use-boards-events.ts — live/history acquisition for BoardsTranscript.
// History: events.jsonl order (already total). Live: subscribe-first buffer, seed
// from runs.read archive snapshot, dedup mirror tail by seq, then fold live events.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { RunArchiveEvent, RunMeta } from '@muses/writing-contracts'
import type { RendererEvents } from '../../../../../../shared/ipc-contract.js'
import { reduceBoardsView, type BoardsView } from './boards-view'

const LIVE_META = (runId: string): RunMeta => ({
  runId, chapter: 0, bookId: '', startedAt: 0, status: 'running', recordingComplete: true,
})

interface SeqEvent { seq: number; event: RunArchiveEvent }
interface BufferedEvent { seq: number | undefined; event: RunArchiveEvent }

export function useBoardsEvents(
  runId: string | null,
  // SP-K T7: bookId scopes the archive read to the run's own book — a tab
  // opened for a non-current book reads the right transcript.
  opts: { live: boolean; bookId?: string },
): BoardsView | null {
  const [items, setItems] = useState<SeqEvent[]>([])
  const [meta, setMeta] = useState<RunMeta | null>(null)
  const [status, setStatus] = useState<BoardsView['status'] | null>(null)
  const localSeq = useRef(0)

  // history: one-shot read, file order is authoritative
  useEffect(() => {
    if (!runId || opts.live) return
    let cancelled = false
    void (async () => {
      const res = await window.muses?.runs.read(runId, opts.bookId)
      if (cancelled || !res) return
      setItems(res.events.map((event, i) => ({ seq: i, event })))
      setMeta(res.meta)
      setStatus(null)
    })()
    return () => { cancelled = true }
  }, [runId, opts.live, opts.bookId])

  // live: subscribe first, seed archive, dedup tail by seq
  useEffect(() => {
    if (!runId || !opts.live) return
    let cancelled = false
    setItems([])
    setMeta(LIVE_META(runId))
    setStatus('running')
    localSeq.current = 0
    let seeded = false
    let maxArchivedSeq = -1
    const buffered: BufferedEvent[] = []

    const claim = (seq?: number): number => {
      if (seq !== undefined) {
        localSeq.current = Math.max(localSeq.current, seq + 1)
        return seq
      }
      return localSeq.current++
    }
    const fold = (seq: number | undefined, event: RunArchiveEvent) => {
      if (seq !== undefined && seq <= maxArchivedSeq) return
      setItems((prev) => [...prev, { seq: claim(seq), event }])
    }
    const push = (seq: number | undefined, event: RunArchiveEvent) => {
      if (!seeded) {
        buffered.push({ seq, event })
        return
      }
      fold(seq, event)
    }

    const offs: Array<(() => void) | undefined> = [
      window.muses?.events.onPipelineStream((p) => {
        if (p.runId !== runId) return
        push(p.seq, {
          type: 'delta', t: p.seq, stage: p.stage, agent: p.agent, kind: p.kind, text: p.delta,
        })
      }),
      window.muses?.events.onPipelinePhase((p) => {
        if (p.runId !== runId) return
        push(p.seq, {
          type: 'stage-entered', t: p.seq ?? 0, stage: p.phase, agent: agentForPhase(p.phase),
        })
      }),
      window.muses?.events.onPipelineStageExited?.((p) => {
        if (p.runId !== runId) return
        push(p.seq, { type: 'stage-exited', t: p.seq, stage: p.stage })
      }),
      window.muses?.events.onPipelineEditOp?.((p) => {
        if (p.runId !== runId) return
        push(p.seq, editOpFromPayload(p))
      }),
      window.muses?.events.onPipelineDraftAttempt?.((p) => {
        if (p.runId !== runId) return
        push(p.seq, draftAttemptFromPayload(p))
      }),
      window.muses?.events.onPipelineAuditReport?.((p) => {
        if (p.runId !== runId) return
        push(p.seq, {
          type: 'audit-report',
          t: p.seq ?? 0,
          report: p.report,
          ...(p.attemptId !== undefined ? { attemptId: p.attemptId } : {}),
        })
      }),
      window.muses?.events.onRunStaged?.((p) => {
        if (p.runId !== runId) return
        setStatus('staged')
        push(p.seq, {
          type: 'run-staged',
          t: p.seq ?? 0,
          runId: p.runId,
          reason: p.reason,
          phase: p.phase,
          ...(p.message !== undefined ? { message: p.message } : {}),
          recoverable: p.recoverable,
          availableActions: p.availableActions,
          ...(p.at !== undefined ? { at: p.at } : {}),
        })
      }),
      window.muses?.events.onStageResumeStarted?.((p) => {
        if (p.runId !== runId) return
        setStatus('running')
        push(p.seq, {
          type: 'stage-resume-started',
          t: p.seq ?? 0,
          runId: p.runId,
          stage: p.stage,
          attempt: p.attempt,
          degraded: p.degraded,
          ...(p.seq !== undefined ? { seq: p.seq } : {}),
        })
      }),
      window.muses?.events.onStageRetryStarted?.((p) => {
        if (p.runId !== runId) return
        setStatus('running')
        push(p.seq, {
          type: 'stage-retry-started',
          t: p.seq ?? 0,
          runId: p.runId,
          stage: p.stage,
          previousAttempt: p.previousAttempt,
          nextAttempt: p.nextAttempt,
          ...(p.seq !== undefined ? { seq: p.seq } : {}),
        })
      }),
      window.muses?.events.onPipelineStreamDone((p) => {
        if (p.runId !== runId) return
        setStatus(
          p.ok ? 'completed'
            : p.error === 'aborted' ? 'aborted'
              : p.error === 'staged' ? 'staged'
                : 'errored',
        )
      }),
    ]

    const readArchive = async (): Promise<Awaited<ReturnType<NonNullable<typeof window.muses>['runs']['read']>> | null> => {
      try {
        return (await window.muses?.runs.read(runId, opts.bookId)) ?? null
      } catch {
        return null
      }
    }

    void (async () => {
      try {
        let res = await readArchive()
        if (!res && !cancelled) res = await readArchive()
        if (cancelled) return
        if (res) {
          let prevSeq = -1
          const seed = res.events.map((event) => {
            const raw = (event as { seq?: number }).seq ?? 0
            const seq = Math.max(prevSeq + 1, raw)
            prevSeq = seq
            if (seq > maxArchivedSeq) maxArchivedSeq = seq
            return { seq, event }
          })
          localSeq.current = maxArchivedSeq + 1
          setMeta(res.meta)
          setItems(seed)
        }
      } finally {
        if (cancelled) return
        seeded = true
        for (const b of buffered) fold(b.seq, b.event)
        buffered.length = 0
      }
    })()

    return () => { cancelled = true; for (const off of offs) off?.() }
  }, [runId, opts.live, opts.bookId])

  return useMemo(() => {
    if (!runId || !meta) return null
    const ordered = [...items].sort((a, b) => a.seq - b.seq).map((x) => x.event)
    const view = reduceBoardsView(ordered, meta)
    if (status) view.status = status
    return view
  }, [runId, items, meta, status])
}

function editOpFromPayload(p: RendererEvents['event:pipeline-edit-op']): RunArchiveEvent {
  return {
    type: 'edit-op',
    t: p.seq,
    runId: p.runId,
    stage: p.stage,
    agent: p.agent,
    attemptId: p.attemptId,
    attempt: p.attempt,
    opId: p.opId,
    seq: p.seq,
    state: p.state,
    tool: p.tool,
    issueIds: p.issueIds,
    summary: p.summary,
    ...(p.range !== undefined ? { range: p.range } : {}),
    ...(p.oldSnippet !== undefined ? { oldSnippet: p.oldSnippet } : {}),
    ...(p.newSnippet !== undefined ? { newSnippet: p.newSnippet } : {}),
    ...(p.stats !== undefined ? { stats: p.stats } : {}),
    ...(p.error !== undefined ? { error: p.error } : {}),
  }
}

function draftAttemptFromPayload(p: RendererEvents['event:pipeline-draft-attempt']): RunArchiveEvent {
  const base = {
    type: 'draft-attempt' as const,
    t: p.seq,
    runId: p.runId,
    chapter: p.chapter,
    attemptId: p.attemptId,
    seq: p.seq,
    agent: p.agent,
    stage: p.stage,
    status: p.status,
    issueIds: p.issueIds,
    ...(p.parentAttemptId !== undefined ? { parentAttemptId: p.parentAttemptId } : {}),
    ...(p.revision !== undefined ? { revision: p.revision } : {}),
    ...(p.parentRevision !== undefined ? { parentRevision: p.parentRevision } : {}),
    ...(p.reason !== undefined ? { reason: p.reason } : {}),
    ...(p.causeCategory !== undefined ? { causeCategory: p.causeCategory } : {}),
  }
  return base as RunArchiveEvent
}

function agentForPhase(phase: string): string {
  const map: Record<string, string> = {
    planning: 'planner', writing: 'writer', revising: 'reviser',
    auditing: 'auditor', composing: 'composer', extracting: 'extractor', reconciling: 'reconciler',
  }
  return map[phase] ?? phase
}
