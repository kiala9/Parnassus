import type {
  BookBibleDraftEditableContent,
  MarkerIssue,
} from '../../../../../shared/ipc-contract'
import { MarkerIssueCard, type IssueStatus } from './MarkerIssueCard'
import { useOptionalMarkerRevision } from './MarkerRevisionContext'

type EditableField = keyof BookBibleDraftEditableContent

export interface SectionIssueCardProps {
  issue: MarkerIssue
  status: IssueStatus
  variant: 'inline' | 'floating' | 'rail'
  field: EditableField
  disabled?: boolean
  bookId?: string
  onManualEdit: () => void
  onEnsureInline?: () => void
  /** Explicit floating-panel trigger for the Rail entry only. */
  onLocatePresentation?: () => void
}

export function SectionIssueCard({
  issue,
  status,
  variant,
  field: _field,
  disabled,
  bookId,
  onManualEdit,
  onEnsureInline,
  onLocatePresentation,
}: SectionIssueCardProps) {
  const markerCtx = useOptionalMarkerRevision()
  const dispatch = markerCtx?.dispatch
  const markerState = markerCtx?.state

  // aiActive for all four streaming statuses while the slot targets this issue.
  const aiActive =
    markerState?.mode === 'loaded' &&
    markerState.streaming?.issueId === issue.id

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

  const startStream = async (prompt: string) => {
    if (!canDriveStream || !bookId || draftIndex === null || baseRevision === null) return
    if (anyRevisionSlotLive) return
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

  const handleManualEdit = () => {
    selectAndLocate()
    onManualEdit()
  }

  const optionalProps: Partial<{
    disabled: boolean
    selected: boolean
    aiActive: boolean
    onSelect: () => void
    onManualEdit: () => void
    onDismiss: () => void
    onReopen: () => void
    onAIRevise: (prompt: string) => void
  }> = {}

  if (disabled !== undefined) optionalProps.disabled = disabled
  if (selected) optionalProps.selected = true
  if (aiActive) optionalProps.aiActive = true

  if (dispatch) {
    optionalProps.onSelect = () => {
      selectAndLocate()
      if (variant === 'rail') onLocatePresentation?.()
    }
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
  // batch) is live. Target-slot retry owns re-initiation after terminal.
  if (canDriveStream && !anyRevisionSlotLive) {
    optionalProps.onAIRevise = (prompt) => { void startStream(prompt) }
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
