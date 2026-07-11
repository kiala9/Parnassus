import { useMemo } from 'react'
import { computeStructuredSectionAnchor } from '@muses/writing-contracts'
import type {
  BookBibleDraftEditableContent,
  MarkerIssue,
} from '../../../../../shared/ipc-contract'
import { MarkerIssueCard, type IssueStatus } from './MarkerIssueCard'
import { useOptionalMarkerRevision } from './MarkerRevisionContext'

type EditableField = keyof BookBibleDraftEditableContent

export function mergeAcceptedStreamCandidate(args: {
  readonly field: EditableField
  readonly sectionText: string
  readonly issue: MarkerIssue
  readonly candidate: string
}): string | null {
  const anchor = args.field === 'roles' || args.field === 'bookRules'
    ? computeStructuredSectionAnchor(
        args.issue.evidence,
        args.sectionText,
        args.field,
        args.issue.anchor,
      )
    : args.issue.anchor
  const { charStart, charEnd } = anchor
  if (
    typeof charStart !== 'number' ||
    typeof charEnd !== 'number' ||
    charStart < 0 ||
    charEnd < charStart ||
    charEnd > args.sectionText.length
  ) {
    return null
  }
  return (
    args.sectionText.slice(0, charStart) +
    args.candidate +
    args.sectionText.slice(charEnd)
  )
}

export interface SectionIssueCardProps {
  issue: MarkerIssue
  status: IssueStatus
  variant: 'inline' | 'rail'
  field: EditableField
  disabled?: boolean
  bookId?: string
  sectionText?: string
  onManualEdit: () => void
  onEnsureInline?: () => void
  onContentAccepted?: (mergedContent: string) => void
}

export function SectionIssueCard({
  issue,
  status,
  variant,
  field,
  disabled,
  bookId,
  sectionText,
  onManualEdit,
  onEnsureInline,
  onContentAccepted,
}: SectionIssueCardProps) {
  const markerCtx = useOptionalMarkerRevision()
  const dispatch = markerCtx?.dispatch
  const markerState = markerCtx?.state

  const streaming = useMemo(() => {
    if (markerState?.mode !== 'loaded') return undefined
    const s = markerState.streaming
    if (!s || s.issueId !== issue.id) return undefined
    const ret: {
      candidate: string
      status: 'streaming' | 'complete' | 'error' | 'aborted'
      error?: string
    } = {
      candidate: s.candidate,
      status: s.status,
    }
    if (s.error !== undefined) ret.error = s.error
    return ret
  }, [markerState, issue.id])

  const selected =
    markerState?.mode === 'loaded' && markerState.selectedIssueId === issue.id

  const draftIndex = markerState?.mode === 'loaded' ? markerState.draftIndex : null
  const baseRevision = markerState?.mode === 'loaded' ? markerState.revision : null

  const canDriveStream =
    bookId !== undefined &&
    draftIndex !== null &&
    baseRevision !== null &&
    dispatch !== undefined

  const selectAndLocate = () => {
    onEnsureInline?.()
    dispatch?.({ type: 'SCROLL_TO_ISSUE', issueId: issue.id })
  }

  // Global revision-slot occupancy: reducer rejects START_AI_REVISE when either
  // streaming or batch is non-null. Gate new-start AI the same way so we never
  // fire an untracked backend stream from a section outside the batch.
  const anyRevisionSlotLive =
    markerState?.mode === 'loaded' &&
    (markerState.streaming !== null || markerState.batch !== null)

  // `allowWhileSlotClearing` is only for inline Retry: AI_REVISE_RETRY has
  // already been dispatched (or is about to clear the slot) so the render-
  // closure guard on streaming must not block the replacement IPC.
  // Batch cannot coexist with streaming under reducer invariants, so retry
  // only needs to bypass the streaming half of the slot check.
  const startStream = async (
    prompt: string,
    opts?: { allowWhileSlotClearing?: boolean },
  ) => {
    if (!canDriveStream || !bookId || draftIndex === null || baseRevision === null) return
    if (!opts?.allowWhileSlotClearing && anyRevisionSlotLive) return
    selectAndLocate()
    try {
      const r = await window.muses?.pipeline.startBookBibleRevisionStream({
        bookId,
        draftIndex,
        baseRevision,
        section: issue.section,
        issueId: issue.id,
        prompt,
      })
      if (r) {
        dispatch?.({
          type: 'START_AI_REVISE',
          issueId: issue.id,
          section: issue.section,
          streamId: r.streamId,
        })
      } else {
        const localStreamId = `start-fail:${issue.id}`
        dispatch?.({
          type: 'START_AI_REVISE',
          issueId: issue.id,
          section: issue.section,
          streamId: localStreamId,
        })
        dispatch?.({
          type: 'AI_REVISE_DONE',
          streamId: localStreamId,
          status: 'error',
          error: '改写未能启动',
        })
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const localStreamId = `start-fail:${issue.id}`
      dispatch?.({
        type: 'START_AI_REVISE',
        issueId: issue.id,
        section: issue.section,
        streamId: localStreamId,
      })
      dispatch?.({
        type: 'AI_REVISE_DONE',
        streamId: localStreamId,
        status: 'error',
        error: msg,
      })
    }
  }

  const acceptStream = async () => {
    if (!canDriveStream || !bookId || draftIndex === null || !streaming) return
    const streamId = markerState?.mode === 'loaded' ? markerState.streaming?.streamId : null
    if (!streamId) return
    try {
      await window.muses?.pipeline.acceptBookBibleRevision({
        bookId,
        draftIndex,
        streamId,
      })
      if (sectionText !== undefined && onContentAccepted) {
        const merged = mergeAcceptedStreamCandidate({
          field,
          sectionText,
          issue,
          candidate: streaming.candidate,
        })
        if (merged !== null) {
          onContentAccepted(merged)
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      console.warn('acceptBookBibleRevision failed:', msg)
    } finally {
      dispatch?.({ type: 'AI_REVISE_ACCEPT', issueId: issue.id })
    }
  }

  const rejectStream = async () => {
    if (!dispatch) return
    const streamId = markerState?.mode === 'loaded' ? markerState.streaming?.streamId : null
    if (streamId && bookId) {
      void window.muses?.pipeline.stopBookBibleRevisionStream({ bookId, streamId })
    }
    dispatch({ type: 'AI_REVISE_REJECT', issueId: issue.id })
  }

  const retryStream = async (prompt: string) => {
    if (!dispatch) return
    // Clear the terminal slot first; startStream bypasses the stale-closure
    // anyStreamLive guard so the replacement IPC can fire.
    dispatch({ type: 'AI_REVISE_RETRY', issueId: issue.id })
    await startStream(prompt, { allowWhileSlotClearing: true })
  }

  const handleManualEdit = () => {
    selectAndLocate()
    onManualEdit()
  }

  const optionalProps: Partial<{
    disabled: boolean
    selected: boolean
    onSelect: () => void
    onManualEdit: () => void
    onDismiss: () => void
    onReopen: () => void
    onAIRevise: (prompt: string) => void
    streaming: {
      candidate: string
      status: 'streaming' | 'complete' | 'error' | 'aborted'
      error?: string
    }
    onAcceptStream: () => void
    onRejectStream: () => void
    onRetryStream: (prompt: string) => void
  }> = {}

  if (disabled !== undefined) optionalProps.disabled = disabled
  if (selected) optionalProps.selected = true

  if (dispatch) {
    optionalProps.onSelect = () => selectAndLocate()
    optionalProps.onDismiss = () =>
      dispatch({ type: 'UPDATE_ISSUE_STATE', issueId: issue.id, status: 'dismissed' })
    optionalProps.onReopen = () =>
      dispatch({ type: 'UPDATE_ISSUE_STATE', issueId: issue.id, status: 'open' })
    optionalProps.onManualEdit = handleManualEdit
  } else {
    // No marker context: disable select / stateful controls rather than dead-click.
    optionalProps.disabled = true
  }

  // New-start AI is globally unavailable while any revision slot (stream or
  // batch) is live. Inline Retry uses onRetryStream and is unaffected.
  if (canDriveStream && !anyRevisionSlotLive) {
    optionalProps.onAIRevise = (prompt) => { void startStream(prompt) }
  }

  if (streaming) {
    optionalProps.streaming = streaming
    optionalProps.onAcceptStream = () => { void acceptStream() }
    optionalProps.onRejectStream = () => { void rejectStream() }
    optionalProps.onRetryStream = (prompt) => { void retryStream(prompt) }
  }

  return (
    <MarkerIssueCard
      issue={issue}
      status={status}
      variant={variant}
      {...optionalProps}
    />
  )
}
