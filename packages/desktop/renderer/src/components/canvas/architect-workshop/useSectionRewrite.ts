import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  computeStructuredSectionAnchor,
  type AuditAnchor,
} from '@muses/writing-contracts'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import type {
  RxTrace,
  RxView,
} from '../../right-sidebar/transcript/boards/redaction-lifecycle'
import { useOptionalMarkerRevision } from './MarkerRevisionContext'
import type { EditableField, StreamingState } from './marker-revision-reducer'
import { mergeAcceptedStreamCandidate } from './section-rewrite-merge'

export interface SectionRewriteSlot {
  issueId: string
  streamId: string
  section: EditableField
  phase: 'streaming' | 'done' | 'error'
  terminalStatus: 'complete' | 'error' | 'aborted' | null
  candidate: string
  error?: string
  view: RxView
  anchor: AuditAnchor
  originalText: string
  anchorResolved: boolean
}

export interface UseSectionRewriteReturn {
  slot: SectionRewriteSlot | null
  toggleView: () => void
  accept: () => Promise<void>
  restore: () => Promise<void>
  retry: (prompt: string) => Promise<void>
  stop: () => void
}

export interface SectionRewriteTarget {
  slot: SectionRewriteSlot
  onToggleView: () => void
  onAccept: () => void
  onRestore: () => void
  onStop: () => void
  onRetry: () => void
}

interface SectionRewriteOperationToken {
  readonly streamId: string
}

function resolveAnchor(
  field: EditableField,
  issue: MarkerIssue,
  sectionText: string,
): AuditAnchor {
  if (field === 'roles' || field === 'bookRules') {
    return computeStructuredSectionAnchor(
      issue.evidence,
      sectionText,
      field,
      issue.anchor,
    )
  }
  return issue.anchor
}

function isResolvedAnchor(anchor: AuditAnchor, sectionText: string): boolean {
  const { charStart, charEnd } = anchor
  return (
    anchor.matchQuality !== 'none' &&
    typeof charStart === 'number' &&
    typeof charEnd === 'number' &&
    Number.isFinite(charStart) &&
    Number.isFinite(charEnd) &&
    charStart >= 0 &&
    charEnd >= charStart &&
    charEnd <= sectionText.length
  )
}

function scopedStream(
  streaming: StreamingState | null,
  field: EditableField,
  issue: MarkerIssue | undefined,
): StreamingState | null {
  if (!streaming || streaming.section !== field) return null
  if (!issue || issue.section !== field) return null
  return streaming
}

export function useSectionRewrite(args: {
  field: EditableField
  issues: readonly MarkerIssue[]
  bookId?: string
  sectionText: string
  onContentAccepted?: (merged: string) => void
}): UseSectionRewriteReturn {
  const markerCtx = useOptionalMarkerRevision()
  const [view, setView] = useState<RxView>('new')
  const markerState = markerCtx?.state
  const markerStateRef = useRef(markerState)
  const operationRef = useRef<SectionRewriteOperationToken | null>(null)
  markerStateRef.current = markerState
  const streaming = markerState?.mode === 'loaded' ? markerState.streaming : null
  const issue = useMemo(
    () => args.issues.find((candidate) => candidate.id === streaming?.issueId),
    [args.issues, streaming?.issueId],
  )
  const current = scopedStream(streaming, args.field, issue)
  const streamId = current?.streamId ?? null

  useEffect(() => {
    setView('new')
  }, [streamId])

  const anchor = useMemo(
    () => issue && current
      ? resolveAnchor(args.field, issue, args.sectionText)
      : null,
    [args.field, args.sectionText, current, issue],
  )
  const anchorResolved = anchor !== null && isResolvedAnchor(anchor, args.sectionText)
  const originalText = anchorResolved && anchor
    ? args.sectionText.slice(anchor.charStart, anchor.charEnd)
    : ''

  const slot = useMemo<SectionRewriteSlot | null>(() => {
    if (!current || !issue || !anchor) return null
    const phase = current.status === 'streaming'
      ? 'streaming'
      : current.status === 'complete'
        ? 'done'
        : 'error'
    const terminalStatus = current.status === 'streaming' ? null : current.status
    const next: SectionRewriteSlot = {
      issueId: current.issueId,
      streamId: current.streamId,
      section: current.section,
      phase,
      terminalStatus,
      candidate: current.candidate,
      view,
      anchor,
      originalText,
      anchorResolved,
    }
    if (current.status === 'aborted') next.error = '改写已取消'
    if (current.status === 'error') next.error = current.error ?? '改写失败'
    return next
  }, [anchor, anchorResolved, current, issue, originalText, view])

  const toggleView = useCallback(() => {
    setView((currentView) => currentView === 'new' ? 'old' : 'new')
  }, [])

  const acquireOperation = useCallback(
    (streamIdToOwn: string): SectionRewriteOperationToken | null => {
      const latest = markerStateRef.current
      if (
        latest?.mode !== 'loaded' ||
        latest.streaming?.streamId !== streamIdToOwn
      ) {
        return null
      }
      if (operationRef.current?.streamId === streamIdToOwn) return null
      const token: SectionRewriteOperationToken = { streamId: streamIdToOwn }
      operationRef.current = token
      return token
    },
    [],
  )

  const ownsOperation = useCallback(
    (token: SectionRewriteOperationToken): boolean => operationRef.current === token,
    [],
  )

  const releaseOperation = useCallback((token: SectionRewriteOperationToken): void => {
    if (operationRef.current === token) operationRef.current = null
  }, [])

  const isCurrentStream = useCallback((streamIdToCheck: string): boolean => {
    const latest = markerStateRef.current
    return (
      latest?.mode === 'loaded' &&
      latest.streaming?.streamId === streamIdToCheck
    )
  }, [])

  const retrySlotIsAvailable = useCallback((previousStreamId: string): boolean => {
    const latest = markerStateRef.current
    if (latest?.mode !== 'loaded') return false
    return (
      latest.streaming === null ||
      latest.streaming.streamId === previousStreamId
    )
  }, [])

  const accept = useCallback(async (): Promise<void> => {
    if (
      !markerCtx ||
      markerCtx.state.mode !== 'loaded' ||
      !current ||
      !issue ||
      current.status !== 'complete' ||
      !args.bookId
    ) {
      return
    }
    const pipeline = window.muses?.pipeline
    if (!pipeline) return

    const resolvedMerge = anchorResolved
      ? mergeAcceptedStreamCandidate({
          field: args.field,
          sectionText: args.sectionText,
          issue,
          candidate: current.candidate,
        })
      : null
    if (anchorResolved && resolvedMerge === null) {
      console.warn('Section rewrite merge invariant failed for resolved anchor')
      return
    }

    const operation = acquireOperation(current.streamId)
    if (!operation) return

    try {
      try {
        await pipeline.acceptBookBibleRevision({
          bookId: args.bookId,
          draftIndex: markerCtx.state.draftIndex,
          streamId: current.streamId,
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.warn('acceptBookBibleRevision failed:', message)
        return
      }
      if (!ownsOperation(operation) || !isCurrentStream(operation.streamId)) return

      if (anchorResolved) {
        if (resolvedMerge !== null) args.onContentAccepted?.(resolvedMerge)
      } else {
        let sidecar
        try {
          sidecar = await pipeline.readWorkingSidecar(
            args.bookId,
            markerCtx.state.draftIndex,
          )
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          console.warn('readWorkingSidecar failed after rewrite accept:', message)
          return
        }
        if (!ownsOperation(operation) || !isCurrentStream(operation.streamId)) return
        const projected = sidecar?.content?.[args.field]
        if (typeof projected !== 'string') {
          console.warn(`Section rewrite sidecar invariant failed for field ${args.field}`)
          return
        }
        args.onContentAccepted?.(projected)
      }

      if (!ownsOperation(operation) || !isCurrentStream(operation.streamId)) return
      markerCtx.dispatch({ type: 'AI_REVISE_ACCEPT', issueId: issue.id })
    } finally {
      releaseOperation(operation)
    }
  }, [
    acquireOperation,
    anchorResolved,
    args.bookId,
    args.field,
    args.onContentAccepted,
    args.sectionText,
    current,
    isCurrentStream,
    issue,
    markerCtx,
    ownsOperation,
    releaseOperation,
  ])

  const restore = useCallback(async (): Promise<void> => {
    if (!markerCtx || markerCtx.state.mode !== 'loaded' || !current) return
    const operation = acquireOperation(current.streamId)
    if (!operation) return
    try {
      let stopPromise: Promise<void> | null = null
      if (
        args.bookId &&
        !current.streamId.startsWith('start-fail:') &&
        window.muses?.pipeline
      ) {
        try {
          stopPromise = window.muses.pipeline.stopBookBibleRevisionStream({
            bookId: args.bookId,
            streamId: current.streamId,
          })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          console.warn('stopBookBibleRevisionStream failed:', message)
        }
      }
      markerCtx.dispatch({ type: 'AI_REVISE_REJECT', issueId: current.issueId })
      if (stopPromise) {
        try {
          await stopPromise
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          console.warn('stopBookBibleRevisionStream failed:', message)
        }
      }
    } finally {
      releaseOperation(operation)
    }
  }, [acquireOperation, args.bookId, current, markerCtx, releaseOperation])

  const retry = useCallback(async (prompt: string): Promise<void> => {
    if (
      !markerCtx ||
      markerCtx.state.mode !== 'loaded' ||
      !current ||
      current.status === 'streaming' ||
      !issue ||
      !args.bookId
    ) {
      return
    }
    const bookId = args.bookId
    const pipeline = window.muses?.pipeline
    if (!pipeline) return
    const stopStaleRetryResult = (streamId: string): void => {
      try {
        void pipeline.stopBookBibleRevisionStream({
          bookId,
          streamId,
        }).catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error)
          console.warn('stopBookBibleRevisionStream failed for stale retry:', message)
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.warn('stopBookBibleRevisionStream failed for stale retry:', message)
      }
    }
    const operation = acquireOperation(current.streamId)
    if (!operation) return
    const { draftIndex, revision: baseRevision } = markerCtx.state
    markerCtx.dispatch({ type: 'AI_REVISE_RETRY', issueId: current.issueId })

    try {
      try {
        const result = await pipeline.startBookBibleRevisionStream({
          bookId,
          draftIndex,
          baseRevision,
          section: issue.section,
          issueId: issue.id,
          prompt,
        })
        if (!ownsOperation(operation)) {
          if (result) stopStaleRetryResult(result.streamId)
          return
        }
        if (!retrySlotIsAvailable(operation.streamId)) {
          if (result) stopStaleRetryResult(result.streamId)
          return
        }
        if (result) {
          markerCtx.dispatch({
            type: 'START_AI_REVISE',
            issueId: issue.id,
            section: issue.section,
            streamId: result.streamId,
          })
          return
        }
        const localStreamId = `start-fail:${issue.id}`
        markerCtx.dispatch({
          type: 'START_AI_REVISE',
          issueId: issue.id,
          section: issue.section,
          streamId: localStreamId,
        })
        markerCtx.dispatch({
          type: 'AI_REVISE_DONE',
          streamId: localStreamId,
          status: 'error',
          error: '改写未能启动',
        })
      } catch (error) {
        if (!ownsOperation(operation) || !retrySlotIsAvailable(operation.streamId)) return
        const message = error instanceof Error ? error.message : String(error)
        const localStreamId = `start-fail:${issue.id}`
        markerCtx.dispatch({
          type: 'START_AI_REVISE',
          issueId: issue.id,
          section: issue.section,
          streamId: localStreamId,
        })
        markerCtx.dispatch({
          type: 'AI_REVISE_DONE',
          streamId: localStreamId,
          status: 'error',
          error: message,
        })
      }
    } finally {
      releaseOperation(operation)
    }
  }, [
    acquireOperation,
    args.bookId,
    current,
    issue,
    markerCtx,
    ownsOperation,
    releaseOperation,
    retrySlotIsAvailable,
  ])

  const stop = useCallback(() => {
    if (current?.status !== 'streaming') return
    void restore()
  }, [current?.status, restore])

  return { slot, toggleView, accept, restore, retry, stop }
}

export function createSectionRewriteTrace(args: {
  streamId: string
  candidateLength: number
  complete: boolean
  reducedMotion: boolean
  view: RxView
}): RxTrace {
  const targetChars = Math.max(0, args.candidateLength)
  const settled = args.complete || args.reducedMotion
  return {
    opId: `workshop:${args.streamId}`,
    phase: settled ? 'settled' : 'covering',
    view: args.view,
    kind: 'replace',
    revealedChars: settled ? targetChars : 0,
    targetChars,
  }
}

export function syncSectionRewriteTrace(
  trace: RxTrace,
  args: {
    candidateLength: number
    complete: boolean
    reducedMotion: boolean
    view: RxView
  },
): RxTrace {
  const targetChars = Math.max(trace.targetChars, Math.max(0, args.candidateLength))
  if (args.complete || args.reducedMotion) {
    return {
      ...trace,
      phase: 'settled',
      view: args.view,
      revealedChars: targetChars,
      targetChars,
    }
  }
  return { ...trace, view: args.view, targetChars }
}
