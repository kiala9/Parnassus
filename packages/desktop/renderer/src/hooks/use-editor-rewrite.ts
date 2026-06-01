import { useState, useEffect, useRef, useCallback } from 'react'
import type { CodeEditorApi } from '../components/right-sidebar/CodeEditor'

export type RewriteState = 'idle' | 'streaming' | 'done' | 'error'

export interface StartRewriteParams {
  bookId: string
  chapter: number
  promptId: string
  selection: string
  range: { from: number; to: number }
  instruction?: string
  attach?: string[]
  modelOverride?: string
}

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

export function useEditorRewrite({
  editorApi,
  bookId,
  chapter,
}: UseEditorRewriteProps) {
  const [state, setState] = useState<RewriteState>('idle')
  const [region, setRegion] = useState<RewriteRegion | null>(null)
  const [error, setError] = useState<string | null>(null)

  const originalTextRef = useRef<string>('')
  const fromRef = useRef<number>(0)
  // Current end of the written region (= insertion cursor). Equals the original
  // selection end until the first delta deletes it.
  const writtenToRef = useRef<number>(0)
  const isFirstDeltaRef = useRef<boolean>(true)
  // True once the original selection has been deleted and writing has begun.
  // Guards revert: if a run errors before any delta, there is nothing to undo —
  // reverting in that case would *insert* a duplicate (the old bug).
  const wroteRef = useRef<boolean>(false)
  const streamIdRef = useRef<string | null>(null)
  const stoppedRef = useRef<boolean>(false)
  const currentParamsRef = useRef<StartRewriteParams | null>(null)

  const start = useCallback(
    async (params: StartRewriteParams) => {
      if (!editorApi || !bookId || chapter === null) return

      setState('streaming')
      setError(null)
      originalTextRef.current = params.selection
      fromRef.current = params.range.from
      writtenToRef.current = params.range.to
      isFirstDeltaRef.current = true
      wroteRef.current = false
      stoppedRef.current = false
      streamIdRef.current = null
      currentParamsRef.current = params
      setRegion({ from: params.range.from, to: params.range.to })

      try {
        const runParams = {
          bookId: params.bookId,
          chapter: params.chapter,
          promptId: params.promptId,
          selection: params.selection,
          range: params.range,
          ...(params.instruction ? { instruction: params.instruction } : {}),
          ...(params.attach ? { attach: params.attach } : {}),
          ...(params.modelOverride ? { modelOverride: params.modelOverride } : {}),
        }
        const res = await window.muses.editorPrompt.run(runParams)
        streamIdRef.current = res.streamId
      } catch (err) {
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
    try {
      await window.muses.editorPrompt.stop(sId)
    } catch {
      /* abort is best-effort; the done event still drives the terminal state */
    }
  }, [])

  // Restore the original selection text, but ONLY if we actually started writing.
  // Without the wroteRef guard a failed/aborted-before-first-delta run would
  // insert the original at `from` on top of the untouched selection → duplicate.
  const revertToOriginal = useCallback(() => {
    if (!editorApi || !wroteRef.current) return
    editorApi.replaceRange(fromRef.current, writtenToRef.current, originalTextRef.current)
    writtenToRef.current = fromRef.current + originalTextRef.current.length
    wroteRef.current = false
  }, [editorApi])

  const resetSession = useCallback(() => {
    setRegion(null)
    setState('idle')
    setError(null)
    streamIdRef.current = null
    // Collapse the leftover selection (the streamed/reverted span stays selected
    // after a rewrite) so the selection toolbar doesn't linger when we go idle.
    editorApi?.collapseSelection()
  }, [editorApi])

  const accept = useCallback(() => {
    resetSession()
    currentParamsRef.current = null
  }, [resetSession])

  const reject = useCallback(() => {
    revertToOriginal()
    resetSession()
    currentParamsRef.current = null
  }, [revertToOriginal, resetSession])

  const retry = useCallback((): StartRewriteParams | null => {
    const params = currentParamsRef.current
    revertToOriginal()
    resetSession()
    // currentParamsRef is intentionally kept — the caller re-runs start(params).
    return params
  }, [revertToOriginal, resetSession])

  useEffect(() => {
    const offStream = window.muses?.events?.onEditorStream?.((payload) => {
      if (payload.streamId !== streamIdRef.current || !editorApi) return

      if (isFirstDeltaRef.current) {
        // First delta: delete the original selection, then stream in its place.
        editorApi.replaceRange(fromRef.current, writtenToRef.current, '')
        writtenToRef.current = fromRef.current
        isFirstDeltaRef.current = false
        wroteRef.current = true
      }

      const at = writtenToRef.current
      editorApi.replaceRange(at, at, payload.delta)
      writtenToRef.current = at + payload.delta.length
      setRegion({ from: fromRef.current, to: writtenToRef.current })
    })

    const offDone = window.muses?.events?.onEditorStreamDone?.((payload) => {
      if (payload.streamId !== streamIdRef.current) return

      if (payload.ok || stoppedRef.current || payload.error === 'aborted') {
        // Success, or a user-initiated stop: keep whatever streamed and review.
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
  }, [editorApi])

  return {
    state,
    region,
    error,
    start,
    stop,
    accept,
    reject,
    retry,
    params: currentParamsRef.current,
  }
}
