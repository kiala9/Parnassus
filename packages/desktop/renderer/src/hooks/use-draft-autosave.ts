import { useEffect, useRef } from 'react'
import type { DraftEditState } from '../components/canvas/architect-workshop/draft-edit-reducer'

const DEFAULT_DEBOUNCE_MS = 2500

let _clientSessionId: string | null = null
function clientSessionId(): string {
  if (_clientSessionId !== null) return _clientSessionId
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    _clientSessionId = crypto.randomUUID()
  } else {
    _clientSessionId = `cs-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  }
  return _clientSessionId
}

export interface UseDraftAutoSaveOptions {
  /** True when AI revision or other lock is in effect; pauses writes. */
  paused: boolean
  /** Debounce window. Default 2.5s. */
  debounceMs?: number
  /** Called on successful write — wired to bump local saveSeq. */
  onWriteOk?: (saveSeq: number) => void
  /** Called on rejected write (stale baseRevision / saveSeq). */
  onStale?: (reason: string) => void
  /** Called on transport-level error. */
  onError?: (error: string) => void
}

/**
 * Debounced sidecar autosave for the architect workshop's working draft.
 *
 * Watches editState; while in `working` mode, posts the current editDraft
 * content to the backend via pipeline:save-manual-bookbible-edit with
 * isAutoSave=true. Backend writes a .working.json sidecar. Pauses while AI
 * revision is active (so concurrent text mutations don't race with the
 * stream). Cancels in-flight debounce on unmount or pause.
 */
export function useDraftAutoSave(
  bookId: string,
  editState: DraftEditState,
  options: UseDraftAutoSaveOptions,
): void {
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastFlushedRef = useRef<string | null>(null)
  const localSaveSeqRef = useRef<number>(0)
  const optionsRef = useRef(options)
  optionsRef.current = options

  useEffect(() => {
    return () => {
      if (timeoutRef.current !== null) {
        clearTimeout(timeoutRef.current)
        timeoutRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (options.paused) {
      if (timeoutRef.current !== null) {
        clearTimeout(timeoutRef.current)
        timeoutRef.current = null
      }
      return
    }
    if (editState.mode !== 'working') return
    // Capture the content snapshot so a later edit doesn't shift what we send.
    const content = editState.editDraft
    const baseRevision = editState.baseRevision
    const draftIndex = editState.draftIndex
    const reducerSeq = editState.saveSeq
    const startingFromSeq = Math.max(localSaveSeqRef.current, reducerSeq)
    // Dedupe: skip when nothing changed since last flushed content.
    const snapshotKey = JSON.stringify({ draftIndex, baseRevision, content })
    if (lastFlushedRef.current === snapshotKey) return

    if (timeoutRef.current !== null) clearTimeout(timeoutRef.current)
    timeoutRef.current = setTimeout(async () => {
      timeoutRef.current = null
      const nextSeq = startingFromSeq + 1
      try {
        await window.muses?.pipeline.saveManualBookBibleEdit({
          bookId,
          draftIndex,
          baseRevision,
          edited: content,
          isAutoSave: true,
          clientSessionId: clientSessionId(),
          saveSeq: nextSeq,
        })
        lastFlushedRef.current = snapshotKey
        localSaveSeqRef.current = nextSeq
        optionsRef.current.onWriteOk?.(nextSeq)
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        // Backend rejects stale writes with messages containing 'stale' or
        // 'baseRevision' / 'saveSeq' — surface those as non-fatal.
        if (/stale|baseRevision|saveSeq/i.test(msg)) {
          optionsRef.current.onStale?.(msg)
        } else {
          optionsRef.current.onError?.(msg)
        }
      }
    }, debounceMs)

    return () => {
      if (timeoutRef.current !== null) {
        clearTimeout(timeoutRef.current)
        timeoutRef.current = null
      }
    }
  }, [
    bookId,
    editState,
    options.paused,
    debounceMs,
  ])
}
