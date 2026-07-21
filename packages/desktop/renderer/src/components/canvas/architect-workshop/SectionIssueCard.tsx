import { useRef } from 'react'
import type {
  EditableField,
  MarkerIssue,
} from '../../../../../shared/ipc-contract'
import type { WorkshopSectionId } from '../../../../../shared/bookbible-draft-content'
import { MarkerIssueCard, type IssueStatus } from './MarkerIssueCard'
import { useOptionalMarkerRevision } from './MarkerRevisionContext'
import { revisionSessionForIssue } from './marker-revision-reducer'
import {
  isStructuredSemanticIssue,
  resolveSemanticIssueLocation,
} from './semantic-marker-target'

export interface SectionIssueCardProps {
  issue: MarkerIssue
  status: IssueStatus
  variant: 'inline' | 'floating' | 'rail'
  field: WorkshopSectionId
  disabled?: boolean
  bookId?: string
  /** Live section raw used to resolve V2 Story Frame/Hook/volume/Codex targets. */
  sectionRaw?: string
  /**
   * Marker-time / base-revision section text (SectionPanel `value`).
   * Trusted for list same-index remint when hash matches issue.semanticSourceHash.
   */
  markerSourceText?: string
  onManualEdit: () => void
  onEnsureInline?: () => void
  /** Explicit floating-panel trigger for the Rail entry only. */
  onLocatePresentation?: () => void
}

/**
 * Marker revision reducer still keys sessions by EditableField (no codexEntries).
 * Stream IPC already accepts WorkshopSectionId — cast only at reducer boundaries.
 */
function asRevisionEditable(section: WorkshopSectionId): EditableField {
  return section as EditableField
}

export function SectionIssueCard({
  issue,
  status,
  variant,
  field,
  disabled,
  bookId,
  sectionRaw = '',
  markerSourceText,
  onManualEdit,
  onEnsureInline,
  onLocatePresentation,
}: SectionIssueCardProps) {
  const markerCtx = useOptionalMarkerRevision()
  const dispatch = markerCtx?.dispatch
  const markerState = markerCtx?.state
  const markerStateRef = useRef(markerState)
  markerStateRef.current = markerState
  const session = revisionSessionForIssue(markerState, issue.id)
  const aiActive = session?.status === 'running' || session?.status === 'reviewing'
  const selected = markerState?.mode === 'loaded' && markerState.selectedIssueId === issue.id
  const draftIndex = markerState?.mode === 'loaded' ? markerState.draftIndex : null
  const baseRevision = markerState?.mode === 'loaded' ? markerState.revision : null
  const revisionSection: WorkshopSectionId | null =
    issue.section === field ? field : null
  const revisionEditable = revisionSection
    ? asRevisionEditable(revisionSection)
    : null
  const sectionSession = markerState?.mode === 'loaded' && revisionEditable
    ? markerState.revisions[revisionEditable]
    : undefined

  const structuredSemantic = isStructuredSemanticIssue(issue)
  const semanticResolution = structuredSemantic
    ? resolveSemanticIssueLocation(issue, sectionRaw, markerSourceText)
    : null
  const semanticLocationAvailable = semanticResolution?.status === 'available'
  const locationUnavailableReason =
    structuredSemantic && semanticResolution?.status === 'unavailable'
      ? semanticResolution.reason
      : undefined

  // V1 Story Frame keeps range tools; V2 Story Frame / Hook / volume / Codex
  // require a resolvable semantic target before AI revise or range jump.
  const rangeAiSection = field === 'storyFrame' && !structuredSemantic
  const semanticAiSection = structuredSemantic && semanticLocationAvailable
  const adaptationPending = !rangeAiSection && !structuredSemantic
  const canDriveSession =
    (rangeAiSection || semanticAiSection) &&
    revisionSection !== null &&
    revisionEditable !== null &&
    bookId !== undefined &&
    draftIndex !== null &&
    baseRevision !== null &&
    dispatch !== undefined

  const selectAndLocate = (issueId: string = issue.id) => {
    onEnsureInline?.()
    if (locationUnavailableReason) {
      // Fail-closed: never fire a range jump for an unresolved V2 target.
      return
    }
    dispatch?.({ type: 'SCROLL_TO_ISSUE', issueId })
  }

  const discardTerminalSession = async (): Promise<boolean> => {
    if (!session) return true
    if (aiActive) return false
    if (bookId) {
      const pipeline = window.muses?.pipeline
      if (!pipeline) {
        dispatch?.({
          type: 'AI_REVISE_FAILED',
          issueId: issue.id,
          section: session.section,
          sessionId: session.sessionId,
          baselineRevision: session.baselineRevision,
          reason: '停止改写失败：preload bridge missing',
        })
        return false
      }
      try {
        await pipeline.stopBookBibleRevisionStream({
          bookId,
          sessionId: session.sessionId,
        })
      } catch (error: unknown) {
        console.warn('discard BookBible revision session failed:', error)
        dispatch?.({
          type: 'AI_REVISE_FAILED',
          issueId: issue.id,
          section: session.section,
          sessionId: session.sessionId,
          baselineRevision: session.baselineRevision,
          reason: error instanceof Error ? error.message : String(error),
        })
        return false
      }
    }
    dispatch?.({
      type: 'AI_REVISE_REJECT',
      issueId: issue.id,
      sessionId: session.sessionId,
    })
    return true
  }

  const startSession = async (prompt?: string) => {
    if (
      !canDriveSession
      || !revisionSection
      || !revisionEditable
      || !bookId
      || draftIndex === null
      || baseRevision === null
    ) return
    if (markerState?.mode !== 'loaded' || markerState.batch !== null) return
    if (locationUnavailableReason) return
    if (
      sectionSession &&
      (sectionSession.status === 'running' || sectionSession.status === 'reviewing')
    ) {
      selectAndLocate(sectionSession.issueId)
      return
    }
    selectAndLocate()
    try {
      const started = await window.muses?.pipeline.startBookBibleRevisionStream({
        bookId,
        draftIndex,
        baseRevision,
        section: revisionSection,
        issueId: issue.id,
        ...(prompt ? { prompt } : {}),
      })
      if (!started) throw new Error('改写未能启动')
      const latest = markerStateRef.current
      const latestSectionSession = latest?.mode === 'loaded'
        ? latest.revisions[revisionEditable]
        : undefined
      if (
        latestSectionSession &&
        (latestSectionSession.status === 'running' || latestSectionSession.status === 'reviewing')
      ) {
        if (latestSectionSession.sessionId !== started.sessionId) {
          try {
            await window.muses?.pipeline.stopBookBibleRevisionStream({
              bookId,
              sessionId: started.sessionId,
            })
          } catch (error) {
            console.warn('stop superseded BookBible revision session failed:', error)
          }
        }
        if (latest?.mode !== 'loaded' || latest.selectedIssueId !== latestSectionSession.issueId) {
          selectAndLocate(latestSectionSession.issueId)
        }
        return
      }
      const ownerIssue = latest?.mode === 'loaded'
        ? latest.markerResult.issues.find((candidate) => candidate.id === started.issueId)
        : undefined
      const stillOwnsStart =
        latest?.mode === 'loaded' &&
        latest.draftIndex === draftIndex &&
        latest.revision === baseRevision &&
        ownerIssue?.section === revisionSection
      if (!stillOwnsStart) {
        try {
          await window.muses?.pipeline.stopBookBibleRevisionStream({
            bookId,
            sessionId: started.sessionId,
          })
        } catch (error) {
          console.warn('stop stale BookBible revision session failed:', error)
        }
        return
      }
      if (latest.selectedIssueId !== started.issueId) {
      // The initial click already opened the inline presentation. Re-focus
      // the canonical backend owner without firing that presentation hook a
      // second time when the newly created session belongs to this card.
      dispatch({ type: 'SCROLL_TO_ISSUE', issueId: started.issueId })
      }
      dispatch({
        type: 'START_AI_REVISE',
        issueId: started.issueId,
        section: revisionEditable,
        sessionId: started.sessionId,
        baselineRevision: started.baselineRevision,
        status: started.status,
        changes: started.changes,
        lastOpIndex: started.lastOpIndex,
        ...(started.reason ? { reason: started.reason } : {}),
      })
    } catch (error) {
      const sessionId = `start-fail:${issue.id}:${Date.now()}`
      dispatch({
        type: 'START_AI_REVISE',
        issueId: issue.id,
        section: revisionEditable,
        sessionId,
        baselineRevision: '',
      })
      dispatch({
        type: 'AI_REVISE_DONE',
        sessionId,
        status: 'failed',
        reason: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const handleManualEdit = async () => {
    if (!await discardTerminalSession()) return
    if (!locationUnavailableReason) {
      selectAndLocate()
    } else {
      onEnsureInline?.()
    }
    onManualEdit()
  }

  const persistIssueState = async (next: 'open' | 'dismissed'): Promise<boolean> => {
    if (!bookId || draftIndex === null || baseRevision === null) return true
    const persist = window.muses?.pipeline.setBookBibleMarkerIssueState
    // Keep compatibility with an already-running preload during desktop HMR;
    // the next full restart exposes the durable bridge.
    if (!persist) return true
    try {
      await persist({
        bookId,
        draftIndex,
        revision: baseRevision,
        issueId: issue.id,
        state: next,
      })
      return true
    } catch (error: unknown) {
      console.warn(`persist marker issue state ${next} failed:`, error)
      return false
    }
  }

  const optionalProps: Partial<{
    disabled: boolean
    selected: boolean
    aiActive: boolean
    aiUnavailableReason: string
    locationUnavailableReason: string
    revisionStatus: {
      phase: Exclude<NonNullable<typeof session>['status'], 'running' | 'reviewing'>
      reason?: string
    }
    onSelect: () => void
    onManualEdit: () => void
    onDismiss: () => void
    onReopen: () => void
    onAIRevise: (prompt?: string) => void
    onAIRetry: () => void
  }> = {}

  if (disabled !== undefined) optionalProps.disabled = disabled
  if (selected) optionalProps.selected = true
  if (aiActive) optionalProps.aiActive = true
  if (locationUnavailableReason) {
    // Body shows location reason once; AI button title falls back to it in MarkerIssueCard.
    optionalProps.locationUnavailableReason = locationUnavailableReason
  } else if (adaptationPending) {
    optionalProps.aiUnavailableReason = '该板块改写适配中'
  }
  if (session && session.status !== 'running' && session.status !== 'reviewing') {
    optionalProps.revisionStatus = {
      phase: session.status,
      ...(session.reason ? { reason: session.reason } : {}),
    }
  }

  if (dispatch) {
    // Closed history cards must not locate into the editor surface.
    if (status === 'open' && !locationUnavailableReason) {
      optionalProps.onSelect = () => {
        selectAndLocate()
        if (variant === 'rail') onLocatePresentation?.()
      }
    }
    if (status === 'open') {
      optionalProps.onDismiss = () => {
        void discardTerminalSession().then(async (discarded) => {
          if (discarded && await persistIssueState('dismissed')) {
            dispatch({ type: 'UPDATE_ISSUE_STATE', issueId: issue.id, status: 'dismissed' })
          }
        })
      }
      optionalProps.onManualEdit = handleManualEdit
    }
    // Accepted stays read-only; dismissed may reopen into the open queue.
    if (status === 'dismissed') {
      optionalProps.onReopen = () => {
        void persistIssueState('open').then((persisted) => {
          if (persisted) {
            dispatch({ type: 'UPDATE_ISSUE_STATE', issueId: issue.id, status: 'open' })
          }
        })
      }
    }
  } else {
    optionalProps.disabled = true
  }

  if (
    status === 'open'
    && canDriveSession
    && markerState?.mode === 'loaded'
    && markerState.batch === null
  ) {
    optionalProps.onAIRevise = (prompt) => { void startSession(prompt) }
    if (session && !aiActive) {
      optionalProps.onAIRetry = () => {
        void discardTerminalSession().then((discarded) => {
          if (discarded) void startSession()
        })
      }
    }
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
