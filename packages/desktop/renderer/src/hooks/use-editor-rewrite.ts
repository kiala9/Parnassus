import { useState, useEffect, useRef, useCallback } from 'react'
import type { CodeEditorApi } from '../components/right-sidebar/CodeEditor'
import type { PromptApplyMode } from '../../../shared/ipc-contract'

export type RewriteState = 'idle' | 'streaming' | 'done' | 'error'

interface RewriteRequestBase {
  bookId: string
  promptId?: string
  selection: string
  range: { from: number; to: number }
  instruction?: string
  attach?: string[]
  modelOverride?: string
  applyMode?: PromptApplyMode
}

export type StartRewriteParams = RewriteRequestBase & (
  | { target?: 'chapter'; chapter: number }
  | {
      target: 'synopsis'
      draftIndex: number
      draftRevision: number
      synopsisVersion: number
      documentText: string
    }
)

/** The doc span the rewrite is bound to. During streaming `to` grows with each
 * delta; after completion it spans the freshly written text. Drives both the
 * in-editor highlight and the floating toolbar anchor. */
export interface RewriteRegion {
  from: number
  to: number
}

export interface UseEditorRewriteProps {
  editorApi: CodeEditorApi | null
  bookId: string | null
  chapter: number | null
}

// Session-unique trace ids for accepted rewrites (RX redaction-reveal).
let rxTraceSeq = 0

export function useEditorRewrite({
  editorApi,
  bookId,
  chapter,
}: UseEditorRewriteProps) {
  const [state, setState] = useState<RewriteState>('idle')
  const [region, setRegion] = useState<RewriteRegion | null>(null)
  const [error, setError] = useState<string | null>(null)
  // RX view toggle (原文↔改文) for the in-flight rewrite — pure view: the doc
  // always holds the streamed new text; 'old' renders a replace-widget overlay.
  const [view, setView] = useState<'new' | 'old'>('new')
  const [revealStarted, setRevealStarted] = useState(false)

  const originalTextRef = useRef<string>('')
  const fromRef = useRef<number>(0)
  const outputFromRef = useRef<number>(0)
  // Current end of the written region (= insertion cursor). Equals the original
  // selection end until the first delta deletes it.
  const writtenToRef = useRef<number>(0)
  const isFirstDeltaRef = useRef<boolean>(true)
  // True once the original selection has been deleted and writing has begun.
  // Guards revert: if a run errors before any delta, there is nothing to undo —
  // reverting in that case would *insert* a duplicate (the old bug).
  const wroteRef = useRef<boolean>(false)
  const streamIdRef = useRef<string | null>(null)
  const acceptingDeltasRef = useRef<boolean>(false)
  const stoppedRef = useRef<boolean>(false)
  const currentParamsRef = useRef<StartRewriteParams | null>(null)
  const applyModeRef = useRef<PromptApplyMode>('replace-selection')
  // RX: the live rewrite's trace id, registered lazily (first toggle) or at
  // accept. Removed on reject/retry so only accepted rewrites leave a trace.
  const rxLiveIdRef = useRef<string | null>(null)

  const start = useCallback(
    async (params: StartRewriteParams) => {
      if (
        !editorApi
        || !bookId
        || (params.target !== 'synopsis' && chapter === null)
      ) return

      setState('streaming')
      setError(null)
      setView('new')
      setRevealStarted(false)
      rxLiveIdRef.current = null
      originalTextRef.current = params.selection
      fromRef.current = params.range.from
      applyModeRef.current = params.applyMode ?? 'replace-selection'
      outputFromRef.current = applyModeRef.current === 'insert-after-selection'
        ? params.range.to
        : params.range.from
      writtenToRef.current = params.range.to
      isFirstDeltaRef.current = true
      wroteRef.current = false
      stoppedRef.current = false
      acceptingDeltasRef.current = true
      streamIdRef.current = null
      currentParamsRef.current = params
      setRegion({ from: params.range.from, to: params.range.to })

      try {
        const runParams = {
          bookId: params.bookId,
          ...(params.target === 'synopsis'
            ? {
                target: 'synopsis' as const,
                draftIndex: params.draftIndex,
                draftRevision: params.draftRevision,
                synopsisVersion: params.synopsisVersion,
                documentText: params.documentText,
              }
            : { chapter: params.chapter }),
          ...(params.promptId ? { promptId: params.promptId } : {}),
          selection: params.selection,
          range: params.range,
          ...(params.instruction ? { instruction: params.instruction } : {}),
          ...(params.attach ? { attach: params.attach } : {}),
          ...(params.modelOverride ? { modelOverride: params.modelOverride } : {}),
        }
        const res = await window.muses.editorPrompt.run(runParams)
        streamIdRef.current = res.streamId
      } catch (err) {
        acceptingDeltasRef.current = false
        setState('error')
        setError(err instanceof Error ? err.message : String(err))
      }
    },
    [editorApi, bookId, chapter],
  )

  const stop = useCallback(async () => {
    const sId = streamIdRef.current
    if (!sId) return
    stoppedRef.current = true
    acceptingDeltasRef.current = false
    try {
      await window.muses.editorPrompt.stop(sId)
    } catch {
      /* abort is best-effort; the done event still drives the terminal state */
    }
  }, [])

  useEffect(() => () => {
    const streamId = streamIdRef.current
    if (!streamId || stoppedRef.current) return
    stoppedRef.current = true
    void window.muses?.editorPrompt?.stop?.(streamId)
  }, [])

  // Restore the original selection text, but ONLY if we actually started writing.
  // Without the wroteRef guard a failed/aborted-before-first-delta run would
  // insert the original at `from` on top of the untouched selection → duplicate.
  const revertToOriginal = useCallback(() => {
    if (!editorApi || !wroteRef.current) return
    if (applyModeRef.current === 'insert-after-selection') {
      editorApi.replaceRange(outputFromRef.current, writtenToRef.current, '')
      writtenToRef.current = outputFromRef.current
    } else {
      editorApi.replaceRange(fromRef.current, writtenToRef.current, originalTextRef.current)
      writtenToRef.current = fromRef.current + originalTextRef.current.length
    }
    wroteRef.current = false
  }, [editorApi])

  const resetSession = useCallback(() => {
    setRegion(null)
    setState('idle')
    setError(null)
    setView('new')
    setRevealStarted(false)
    streamIdRef.current = null
    acceptingDeltasRef.current = false
    // Collapse the leftover selection (the streamed/reverted span stays selected
    // after a rewrite) so the selection toolbar doesn't linger when we go idle.
    editorApi?.collapseSelection()
  }, [editorApi])

  // Register the live rewrite as an rx trace (lazily — at first toggle, or at
  // accept). Requires that streaming actually wrote (wroteRef).
  const ensureLiveTrace = useCallback((): string | null => {
    if (!editorApi || !wroteRef.current) return null
    if (rxLiveIdRef.current) return rxLiveIdRef.current
    const id = `rx-rewrite-${++rxTraceSeq}`
    editorApi.addRxTrace({
      id,
      from: outputFromRef.current,
      to: writtenToRef.current,
      oldText: applyModeRef.current === 'insert-after-selection' ? '' : originalTextRef.current,
    })
    rxLiveIdRef.current = id
    return id
  }, [editorApi])

  // RX 原文↔改文 view toggle — done phase only. Pure view: accept still lands
  // the new text because the doc never changes; 'old' is a widget overlay.
  const toggleView = useCallback(() => {
    if (state !== 'done' || !editorApi) return
    const id = ensureLiveTrace()
    if (!id) return
    const next = editorApi.toggleRxTrace(id)
    if (next) setView(next)
  }, [state, editorApi, ensureLiveTrace])

  const accept = useCallback(() => {
    // Land in 改文, then remove the temporary review trace immediately.
    const id = ensureLiveTrace()
    if (id && editorApi) {
      const entryView = view
      if (entryView === 'old') editorApi.toggleRxTrace(id)
      editorApi.removeRxTrace(id)
    }
    rxLiveIdRef.current = null
    resetSession()
    currentParamsRef.current = null
  }, [ensureLiveTrace, editorApi, view, resetSession])

  const dropLiveTrace = useCallback(() => {
    const id = rxLiveIdRef.current
    if (id && editorApi) editorApi.removeRxTrace(id)
    rxLiveIdRef.current = null
  }, [editorApi])

  const reject = useCallback(() => {
    dropLiveTrace()
    revertToOriginal()
    resetSession()
    currentParamsRef.current = null
  }, [dropLiveTrace, revertToOriginal, resetSession])

  const retry = useCallback((): StartRewriteParams | null => {
    const params = currentParamsRef.current
    dropLiveTrace()
    revertToOriginal()
    resetSession()
    // currentParamsRef is intentionally kept — the caller re-runs start(params).
    return params
  }, [dropLiveTrace, revertToOriginal, resetSession])

  useEffect(() => {
    const offStream = window.muses?.events?.onEditorStream?.((payload) => {
      if (
        payload.streamId !== streamIdRef.current
        || !acceptingDeltasRef.current
        || !editorApi
      ) return

      if (isFirstDeltaRef.current) {
        if (applyModeRef.current === 'replace-selection') {
          editorApi.replaceRange(fromRef.current, writtenToRef.current, '')
          writtenToRef.current = fromRef.current
        } else {
          writtenToRef.current = outputFromRef.current
        }
        isFirstDeltaRef.current = false
        wroteRef.current = true
        setRevealStarted(true)
      }

      const at = writtenToRef.current
      editorApi.replaceRange(at, at, payload.delta)
      writtenToRef.current = at + payload.delta.length
      setRegion({ from: outputFromRef.current, to: writtenToRef.current })
    })

    const offDone = window.muses?.events?.onEditorStreamDone?.((payload) => {
      if (payload.streamId !== streamIdRef.current) return
      acceptingDeltasRef.current = false

      if (payload.ok) {
        // Success/stop: atomically leave the ink phase and enter temporary review.
        ensureLiveTrace()
        setState('done')
      } else {
        setState('error')
        setError(payload.error || 'Stream failed')
      }
    })

    return () => {
      offStream?.()
      offDone?.()
    }
  }, [editorApi, ensureLiveTrace])

  return {
    state,
    region,
    error,
    view,
    revealStarted,
    toggleView,
    start,
    stop,
    accept,
    reject,
    retry,
    params: currentParamsRef.current,
  }
}
