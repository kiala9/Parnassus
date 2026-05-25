import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  ChapterTagLite,
  RendererEvents,
} from '../../../shared/ipc-contract'

export type RunStatus =
  | 'idle'
  | 'running'
  | 'awaiting-revise-decision'
  | 'aborting'    // P3-2-1.5 BC7: transient state between user click and event:run-ended
  | 'completed'
  | 'errored'
  | 'aborted'

export interface RunState {
  runId: string | null
  status: RunStatus
  phase: string
  chapter: number | null
  tokensPrompt: number
  tokensCompletion: number
  llmCallCount: number
  costUsd: number
  durationMs: number
  logTail: string[]
  sources: RendererEvents['event:composer-context']['sources']
  reviseGate: RendererEvents['event:revise-gate-pending'] | null
  error: { phase: string; message: string; retriable: boolean } | null
  chapterPath: string | null
}

const INITIAL: RunState = {
  runId: null,
  status: 'idle',
  phase: 'idle',
  chapter: null,
  tokensPrompt: 0,
  tokensCompletion: 0,
  llmCallCount: 0,
  costUsd: 0,
  durationMs: 0,
  logTail: [],
  sources: [],
  reviseGate: null,
  error: null,
  chapterPath: null,
}

const TAIL_MAX = 6

export function useBeginChapter() {
  const [state, setState] = useState<RunState>(INITIAL)
  const startTimeRef = useRef<number>(0)

  useEffect(() => {
    const offs: Array<() => void> = []

    const pushTail = (line: string) =>
      setState((s) => ({
        ...s,
        logTail: [...s.logTail, line].slice(-TAIL_MAX),
      }))

    const offPhase = window.muses?.events.onPipelinePhase((p) => {
      setState((s) =>
        s.runId === p.runId
          ? { ...s, phase: p.phase, chapter: p.chapter }
          : s,
      )
      pushTail(`phase → ${p.phase}`)
    })
    if (offPhase) offs.push(offPhase)

    const offSources = window.muses?.events.onComposerContext((c) => {
      setState((s) =>
        s.runId === c.runId
          ? { ...s, sources: c.sources }
          : s,
      )
    })
    if (offSources) offs.push(offSources)

    const offGate = window.muses?.events.onGateAutoApproved((g) => {
      setState((s) =>
        s.runId === g.runId ? { ...s, logTail: s.logTail.slice(-TAIL_MAX + 1) } : s,
      )
      pushTail(`auto-approve · ${g.gate}`)
    })
    if (offGate) offs.push(offGate)

    const offRevise = window.muses?.events.onReviseGatePending((r) => {
      setState((s) =>
        s.runId === r.runId
          ? { ...s, status: 'awaiting-revise-decision', reviseGate: r }
          : s,
      )
      pushTail(`revise gate · ${r.auditReport.totalIssues} issues`)
    })
    if (offRevise) offs.push(offRevise)

    const offError = window.muses?.events.onRunError((e) => {
      setState((s) =>
        s.runId === e.runId
          ? {
              ...s,
              status: e.message === 'aborted' ? 'aborted' : 'errored',
              error: {
                phase: e.phase,
                message: e.message,
                retriable: e.retriable,
              },
            }
          : s,
      )
      pushTail(`error · ${e.phase}: ${e.message}`)
    })
    if (offError) offs.push(offError)

    const offCompleted = window.muses?.events.onRunCompleted((c) => {
      setState((s) =>
        s.runId === c.runId
          ? {
              ...s,
              status: 'completed',
              phase: 'completed',
              chapterPath: c.chapterPath,
              durationMs: c.durationMs,
              tokensPrompt: c.totalTokens.prompt,
              tokensCompletion: c.totalTokens.completion,
              costUsd: c.totalCostUsd,
            }
          : s,
      )
      pushTail(`completed · ${c.chapterPath}`)
    })
    if (offCompleted) offs.push(offCompleted)

    const offEnded = window.muses?.events.onRunEnded((e) => {
      // P3-2-1.5 BC2: hard abort via PipelineAbortError exits through this
      // event (not event:run-error). Without this subscription, the drawer
      // never transitions out of 'running' state after a hard abort.
      setState((s) => {
        if (s.runId !== e.runId) return s
        if (e.kind !== 'chapter') return s  // bookbible cycles have their own hook
        // If we already received event:run-completed, status is already 'completed'.
        // If we already received event:run-error, status is already 'errored'/'aborted'.
        // event:run-ended is the universal post-cycle event, so ONLY transition if
        // status is still 'running' / 'awaiting-revise-decision' (no terminal event seen yet).
        if (
          s.status !== 'running' &&
          s.status !== 'awaiting-revise-decision' &&
          s.status !== 'aborting'
        ) return s
        const newStatus: RunStatus =
          e.terminated === 'aborted' ? 'aborted'
          : e.terminated === 'errored' ? 'errored'
          : 'completed'
        return {
          ...s,
          status: newStatus,
          // Clear reviseGate if was awaiting (abort while at gate must drop it)
          reviseGate: null,
          // Don't blank phase — leave whatever last phase was so log tail still readable.
          // The drawer's own auto-dismiss handles the 4s timeout for 'completed'.
        }
      })
      pushTail(`run-ended · ${e.terminated}`)
    })
    if (offEnded) offs.push(offEnded)

    const offChapter = window.muses?.events.onChapterSaved((c) => {
      pushTail(`chapter saved · ${c.path}`)
    })
    if (offChapter) offs.push(offChapter)

    // Aggregate token/cost from raw muses LLM events.
    const offMuses = window.muses?.events.onMusesEvent((event) => {
      if (event.type === 'llm.call') {
        setState((s) => ({
          ...s,
          llmCallCount: s.llmCallCount + 1,
          tokensPrompt: s.tokensPrompt + (event.tokens?.prompt ?? 0),
          tokensCompletion: s.tokensCompletion + (event.tokens?.completion ?? 0),
          costUsd: s.costUsd + (event.costUsd ?? 0),
        }))
      }
    })
    if (offMuses) offs.push(offMuses)

    return () => {
      for (const off of offs) off()
    }
  }, [])

  // Duration ticker while running
  useEffect(() => {
    if (
      state.status !== 'running' &&
      state.status !== 'awaiting-revise-decision' &&
      state.status !== 'aborting'
    )
      return
    const interval = window.setInterval(() => {
      setState((s) => ({
        ...s,
        durationMs: Date.now() - startTimeRef.current,
      }))
    }, 250)
    return () => window.clearInterval(interval)
  }, [state.status])

  const begin = useCallback(async (chapter: number, tag?: ChapterTagLite) => {
    setState({ ...INITIAL })
    startTimeRef.current = Date.now()
    try {
      const result = await window.muses?.pipeline.beginChapterFullRun({
        chapter,
        ...(tag !== undefined ? { tag } : {}),
      })
      if (!result) throw new Error('preload unavailable')
      setState((s) => ({ ...s, runId: result.runId, status: 'running' }))
    } catch (e) {
      setState((s) => ({
        ...s,
        status: 'errored',
        error: {
          phase: 'pre-flight',
          message: e instanceof Error ? e.message : String(e),
          retriable: false,
        },
      }))
    }
  }, [])

  const resolveRevise = useCallback(
    async (action: 'skip' | 'run') => {
      if (!state.runId) return
      setState((s) => ({ ...s, status: 'running', reviseGate: null }))
      await window.muses?.pipeline.resolveReviseGate({
        runId: state.runId,
        action,
      })
    },
    [state.runId],
  )

  const abort = useCallback(async () => {
    // P3-2-1.5 BC7: optimistically transition to 'aborting' so UI ack is immediate.
    // event:run-ended will arrive shortly after backend processes the abort,
    // transitioning to 'aborted' via the existing onRunEnded subscription (BC2).
    setState((s) =>
      s.status === 'running' || s.status === 'awaiting-revise-decision'
        ? { ...s, status: 'aborting' }
        : s,
    )
    await window.muses?.pipeline.abort()
  }, [])

  const reset = useCallback(() => setState({ ...INITIAL }), [])

  return { state, begin, resolveRevise, abort, reset }
}
