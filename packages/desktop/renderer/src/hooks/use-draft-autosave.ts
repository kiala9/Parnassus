import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { DraftEditState } from '../components/canvas/architect-workshop/draft-edit-reducer'
import type { WorkingSynopsisLane } from '../../../shared/ipc-contract'

const DEFAULT_DEBOUNCE_MS = 2500
const MAX_TRANSPORT_RETRIES = 1

let _clientSessionId: string | null = null

export function getBookBibleClientSessionId(): string {
  if (_clientSessionId !== null) return _clientSessionId
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    _clientSessionId = crypto.randomUUID()
  } else {
    _clientSessionId = `cs-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  }
  return _clientSessionId
}

function clientSessionId(): string {
  return getBookBibleClientSessionId()
}

export interface UseDraftAutoSaveOptions {
  /** True when AI revision or other lock is in effect; pauses writes. */
  paused: boolean
  /** Debounce window. Default 2.5s. */
  debounceMs?: number
  /** Called on successful write — wired to bump local saveSeq. */
  onWriteOk?: (saveSeq: number) => void
  /** Called synchronously before a write so explicit saves cannot reuse its sequence. */
  onSaveSeqReserved?: (saveSeq: number) => void
  /** Server-known sequence floor (for example draft.committedSeq). */
  saveSeqFloor?: number
  /** Optional allocator shared with explicit saves in the same renderer session. */
  reserveSaveSeq?: (floor: number) => number
  /** Called on rejected write (stale baseRevision / saveSeq). */
  onStale?: (reason: string) => void
  /** Called on transport-level error. */
  onError?: (error: string) => void
  /** Independent SynopsisStore lane that shares this Section Edit sidecar. */
  synopsisLane?: WorkingSynopsisLane
}

export interface DraftAutoSaveController {
  /** Cancel a queued write and wait until every already-started write settles. */
  cancelPendingAndWait: () => Promise<void>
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
): DraftAutoSaveController {
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inFlightRef = useRef(new Set<Promise<void>>())
  const cancellationEpochRef = useRef(0)
  const lastFlushedRef = useRef<string | null>(null)
  const localSaveSeqRef = useRef<number>(0)
  const reducerSaveSeqRef = useRef<number>(0)
  const optionsRef = useRef(options)
  optionsRef.current = options
  if (editState.mode === 'working') {
    reducerSaveSeqRef.current = Math.max(reducerSaveSeqRef.current, editState.saveSeq)
  }

  const cancelPendingAndWait = useCallback(async (): Promise<void> => {
    cancellationEpochRef.current += 1
    if (timeoutRef.current !== null) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
    while (inFlightRef.current.size > 0) {
      await Promise.allSettled([...inFlightRef.current])
    }
  }, [])

  useEffect(() => {
    return () => {
      cancellationEpochRef.current += 1
      if (timeoutRef.current !== null) {
        clearTimeout(timeoutRef.current)
        timeoutRef.current = null
      }
    }
  }, [])

  const mode = editState.mode
  const draftIndex = mode === 'working' ? editState.draftIndex : null
  const baseRevision = mode === 'working' ? editState.baseRevision : null
  const content = mode === 'working' ? editState.editDraft : null
  const synopsisLane = options.synopsisLane

  useEffect(() => {
    if (options.paused) {
      if (timeoutRef.current !== null) {
        clearTimeout(timeoutRef.current)
        timeoutRef.current = null
      }
      return
    }
    if (mode !== 'working' || draftIndex === null || baseRevision === null || content === null) return
    // Dedupe: skip when nothing changed since last flushed content.
    const snapshotKey = JSON.stringify({ draftIndex, baseRevision, content, synopsisLane })
    if (lastFlushedRef.current === snapshotKey) return

    let cancelled = false
    let retryCount = 0
    const cancellationEpoch = cancellationEpochRef.current
    const isCancelled = (): boolean =>
      cancelled || cancellationEpoch !== cancellationEpochRef.current

    const flush = async (): Promise<void> => {
      if (isCancelled()) return
      timeoutRef.current = null
      const currentOptions = optionsRef.current
      const floor = Math.max(
        localSaveSeqRef.current,
        reducerSaveSeqRef.current,
        currentOptions.saveSeqFloor ?? 0,
      )
      const nextSeq = currentOptions.reserveSaveSeq?.(floor) ?? floor + 1
      if (!Number.isInteger(nextSeq) || nextSeq <= floor) {
        currentOptions.onError?.('保存序列分配失败')
        return
      }
      localSaveSeqRef.current = nextSeq
      currentOptions.onSaveSeqReserved?.(nextSeq)
      try {
        const pipeline = window.muses?.pipeline
        if (!pipeline) throw new Error('保存通道不可用：preload bridge missing')
        await pipeline.saveManualBookBibleEdit({
          bookId,
          draftIndex,
          baseRevision,
          edited: content,
          isAutoSave: true,
          clientSessionId: clientSessionId(),
          saveSeq: nextSeq,
          ...(synopsisLane ? { synopsisLane } : {}),
        })
        if (isCancelled()) return
        lastFlushedRef.current = snapshotKey
        currentOptions.onWriteOk?.(nextSeq)
      } catch (e) {
        if (isCancelled()) return
        const msg = e instanceof Error ? e.message : String(e)
        if (/stale|baseRevision|saveSeq/i.test(msg)) {
          currentOptions.onStale?.(msg)
          return
        }
        if (retryCount < MAX_TRANSPORT_RETRIES) {
          retryCount += 1
          timeoutRef.current = setTimeout(() => {
            startFlush()
          }, debounceMs)
          return
        }
        currentOptions.onError?.(msg)
      }
    }

    const startFlush = (): void => {
      const pending = flush()
      inFlightRef.current.add(pending)
      void pending.finally(() => {
        inFlightRef.current.delete(pending)
      })
    }

    if (timeoutRef.current !== null) clearTimeout(timeoutRef.current)
    timeoutRef.current = setTimeout(() => {
      startFlush()
    }, debounceMs)

    return () => {
      cancelled = true
      if (timeoutRef.current !== null) {
        clearTimeout(timeoutRef.current)
        timeoutRef.current = null
      }
    }
  }, [
    bookId,
    mode,
    draftIndex,
    baseRevision,
    content,
    synopsisLane,
    options.paused,
    options.saveSeqFloor,
    debounceMs,
  ])

  return useMemo(
    () => ({ cancelPendingAndWait }),
    [cancelPendingAndWait],
  )
}
