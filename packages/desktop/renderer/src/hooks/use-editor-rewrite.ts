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
  const [streamId, setStreamId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Tracking references to manage mutable states in callbacks safely
  const originalTextRef = useRef<string>('')
  const fromRef = useRef<number>(0)
  const toRef = useRef<number>(0)
  const cursorRef = useRef<number>(0)
  const isFirstDeltaRef = useRef<boolean>(true)
  const streamIdRef = useRef<string | null>(null)
  const currentParamsRef = useRef<StartRewriteParams | null>(null)

  const start = useCallback(
    async (params: StartRewriteParams) => {
      if (!editorApi || !bookId || chapter === null) return
      
      setState('streaming')
      setError(null)
      setStreamId(null)
      
      originalTextRef.current = params.selection
      fromRef.current = params.range.from
      toRef.current = params.range.to
      cursorRef.current = params.range.from
      isFirstDeltaRef.current = true
      currentParamsRef.current = params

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
        
        setStreamId(res.streamId)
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
    if (sId) {
      try {
        await window.muses.editorPrompt.stop(sId)
      } catch (err) {}
      setState('done')
    }
  }, [])

  const accept = useCallback(() => {
    setState('idle')
    setStreamId(null)
    streamIdRef.current = null
  }, [])

  const reject = useCallback(() => {
    if (!editorApi) return
    // Revert what has been written so far back to original selected text
    editorApi.replaceRange(fromRef.current, cursorRef.current, originalTextRef.current)
    setState('idle')
    setStreamId(null)
    streamIdRef.current = null
  }, [editorApi])

  const retry = useCallback(() => {
    if (!editorApi) return null
    // Revert the written text
    editorApi.replaceRange(fromRef.current, cursorRef.current, originalTextRef.current)
    const params = currentParamsRef.current
    setState('idle')
    setStreamId(null)
    streamIdRef.current = null
    return params // Return the original params so the caller can trigger generate again
  }, [editorApi])

  useEffect(() => {
    const offStream = window.muses?.events?.onEditorStream?.((payload) => {
      if (payload.streamId !== streamIdRef.current || !editorApi) return
      
      if (isFirstDeltaRef.current) {
        // Delete original text first
        editorApi.replaceRange(fromRef.current, toRef.current, '')
        isFirstDeltaRef.current = false
      }
      
      // Insert delta at cursor position
      const currentCursor = cursorRef.current
      editorApi.replaceRange(currentCursor, currentCursor, payload.delta)
      cursorRef.current = currentCursor + payload.delta.length
    })

    const offDone = window.muses?.events?.onEditorStreamDone?.((payload) => {
      if (payload.streamId !== streamIdRef.current) return
      
      if (payload.ok) {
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
    streamId,
    error,
    start,
    stop,
    accept,
    reject,
    retry,
    params: currentParamsRef.current,
  }
}
