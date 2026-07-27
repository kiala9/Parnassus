import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AuditAnchor } from '@muses/writing-contracts'
import type {
  MarkerIssue,
  SectionRevisionChange,
} from '../../../../../shared/ipc-contract'
import type {
  RxTrace,
  RxView,
} from '../../right-sidebar/transcript/boards/redaction-lifecycle'
import { useOptionalMarkerRevision } from './MarkerRevisionContext'
import type { WorkshopSectionId } from '../../../../../shared/bookbible-draft-content'
import { describeAcceptFormatFailure } from './format-report-ui'
import type { BookBibleFormatReport } from '@muses/writing-formats'
import { isStructuredSemanticIssue } from './semantic-marker-target'

export interface SectionRewriteSlot {
  issueId: string
  sessionId: string
  /** Compatibility identity for the shared Rx presentation. */
  streamId: string
  section: WorkshopSectionId
  phase: 'streaming' | 'done' | 'error'
  terminalStatus: 'complete' | 'error' | 'aborted' | null
  changes: readonly SectionRevisionChange[]
  view: RxView
  charCount: number
  /** Localised display fragments; never a full-section candidate store. */
  candidate: string
  originalText: string
  anchor: AuditAnchor
  anchorResolved: true
  error?: string
  /** Typed format-gate block: Accept stays visible but disabled. */
  acceptDisabled?: boolean
  /**
   * The reviser ended without writing anything — an explicit "nothing to fix"
   * or a claimed fix it never applied. Present only on that terminal: the slot
   * still renders (so the reason is visible and retry stays reachable) but
   * there is nothing to accept.
   */
  declined?: { reason: string }
}

export interface UseSectionRewriteReturn {
  slot: SectionRewriteSlot | null
  toggleView: () => void
  accept: () => Promise<void>
  restore: () => Promise<void>
  retry: (prompt?: string) => Promise<void>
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

type AcceptSurfaceError = {
  readonly sessionId: string
  readonly message: string
  readonly acceptDisabled: boolean
}

export function useSectionRewrite(args: {
  field: WorkshopSectionId
  issues: readonly MarkerIssue[]
  bookId?: string
  onContentAccepted?: (content: string, saveSeq: number) => void
  /** Typed accept format-gate failure — pass the complete report upstream. */
  onAcceptFormatFailure?: (report: BookBibleFormatReport) => void
}): UseSectionRewriteReturn {
  const markerCtx = useOptionalMarkerRevision()
  const markerState = markerCtx?.state
  const markerStateRef = useRef(markerState)
  markerStateRef.current = markerState
  const [view, setView] = useState<RxView>('new')
  const [acceptError, setAcceptError] = useState<AcceptSurfaceError | null>(null)
  const busyRef = useRef<string | null>(null)
  const current = markerState?.mode === 'loaded'
    ? markerState.revisions[args.field] ?? null
    : null
  const issue = useMemo(
    () => args.issues.find((candidate) => candidate.id === current?.issueId),
    [args.issues, current?.issueId],
  )

  useEffect(() => {
    setView('new')
    setAcceptError(null)
  }, [current?.sessionId])

  const slot = useMemo<SectionRewriteSlot | null>(() => {
    if (!current || !issue) return null
    if (
      current.status !== 'running'
      && current.status !== 'reviewing'
      && current.status !== 'no_change'
    ) return null
    // Range-anchored V1 Story Frame keeps requiring projected changes for
    // inline covers. Hook/volume and V2 Story Frame semantic sessions must
    // still expose accept/restore while reviewing even when finish-only.
    const declined = current.status === 'no_change'
    // The empty-change exemption exists because semantic writes (hooks, volumes,
    // V2 Story Frame) move real text without producing a range-projected change
    // list — those sessions must still be acceptable. It is scoped to
    // `reviewing`, which main only reaches when the text actually moved; a
    // decline can no longer borrow it to render an acceptable empty result.
    const structuredSemantic =
      current.status === 'reviewing' && isStructuredSemanticIssue(issue)
    if (!declined && current.changes.length === 0 && !structuredSemantic) return null
    if (current.changes.length === 0 && current.status === 'running') return null
    const first = current.changes[0]
    const sessionError =
      acceptError && acceptError.sessionId === current.sessionId
        ? acceptError
        : null
    return {
      issueId: current.issueId,
      sessionId: current.sessionId,
      streamId: current.sessionId,
      section: current.section,
      // Keeps the shared RedactionToolbar vocabulary ('done'); the decline is
      // carried as data so the review surface can present it differently.
      phase: current.status === 'running' ? 'streaming' : 'done',
      terminalStatus: current.status === 'reviewing' ? 'complete' : null,
      changes: current.changes,
      view,
      charCount: current.changes.reduce(
        (sum, change) => sum + Math.max(change.oldText.length, change.newText.length),
        0,
      ),
      candidate: current.changes.map((change) => change.newText).join(''),
      originalText: current.changes.map((change) => change.oldText).join(''),
      anchor: first
        ? {
            matchQuality: 'exact',
            line: 1,
            charStart: first.from,
            charEnd: first.to,
          }
        : { matchQuality: 'none' },
      anchorResolved: true,
      ...(declined
        ? {
            declined: {
              reason: current.reason?.trim()
                ? current.reason.trim()
                : '模型判断无需修改，但未说明原因',
            },
            acceptDisabled: true,
          }
        : {}),
      ...(sessionError
        ? {
            error: sessionError.message,
            acceptDisabled: sessionError.acceptDisabled,
          }
        : {}),
    }
  }, [acceptError, current, issue, view])

  const toggleView = useCallback(() => {
    setView((currentView) => currentView === 'new' ? 'old' : 'new')
  }, [])

  const stillCurrent = useCallback((sessionId: string): boolean => {
    const latest = markerStateRef.current
    return latest?.mode === 'loaded' && Object.values(latest.revisions).some(
      (session) => session?.sessionId === sessionId,
    )
  }, [])

  const accept = useCallback(async (): Promise<void> => {
    if (
      !markerCtx ||
      markerCtx.state.mode !== 'loaded' ||
      !current ||
      current.status !== 'reviewing' ||
      !args.bookId ||
      busyRef.current === current.sessionId
    ) return
    if (
      acceptError
      && acceptError.sessionId === current.sessionId
      && acceptError.acceptDisabled
    ) {
      return
    }
    const pipeline = window.muses?.pipeline
    if (!pipeline) return
    busyRef.current = current.sessionId
    const sessionId = current.sessionId
    const issueId = current.issueId
    const section = current.section
    try {
      const accepted = await pipeline.acceptBookBibleRevision({
        bookId: args.bookId,
        draftIndex: markerCtx.state.draftIndex,
        sessionId,
      })
      if (!stillCurrent(sessionId)) return
      if (!accepted.ok) {
        setAcceptError({
          sessionId,
          message: describeAcceptFormatFailure(accepted.formatReport, section),
          acceptDisabled: true,
        })
        args.onAcceptFormatFailure?.(accepted.formatReport)
        return
      }
      setAcceptError(null)
      args.onContentAccepted?.(accepted.content, accepted.saveSeq)
      markerCtx.dispatch({
        type: 'AI_REVISE_ACCEPT',
        issueId,
        sessionId,
      })
    } catch (error) {
      console.warn('acceptBookBibleRevision failed:', error)
      if (!stillCurrent(sessionId)) return
      const message = error instanceof Error && error.message.trim().length > 0
        ? error.message
        : '接受改写失败，请重试'
      setAcceptError({
        sessionId,
        message,
        acceptDisabled: false,
      })
    } finally {
      if (busyRef.current === sessionId) busyRef.current = null
    }
  }, [
    acceptError,
    args.bookId,
    args.onAcceptFormatFailure,
    args.onContentAccepted,
    current,
    markerCtx,
    stillCurrent,
  ])

  const restore = useCallback(async (): Promise<void> => {
    if (!markerCtx || markerCtx.state.mode !== 'loaded' || !current || !args.bookId) return
    const pipeline = window.muses?.pipeline
    if (!pipeline || busyRef.current === current.sessionId) return
    busyRef.current = current.sessionId
    const sessionId = current.sessionId
    try {
      await pipeline.stopBookBibleRevisionStream({
        bookId: args.bookId,
        sessionId,
      })
      if (!stillCurrent(sessionId)) return
      setAcceptError(null)
      markerCtx.dispatch({
        type: 'AI_REVISE_REJECT',
        issueId: current.issueId,
        sessionId,
      })
    } catch (error) {
      console.warn('restore BookBible revision failed:', error)
    } finally {
      if (busyRef.current === sessionId) busyRef.current = null
    }
  }, [args.bookId, current, markerCtx, stillCurrent])

  const retry = useCallback(async (prompt?: string): Promise<void> => {
    if (
      !markerCtx ||
      markerCtx.state.mode !== 'loaded' ||
      !current ||
      !issue ||
      !args.bookId ||
      busyRef.current === current.sessionId
    ) return
    const pipeline = window.muses?.pipeline
    if (!pipeline) return
    const previousSessionId = current.sessionId
    busyRef.current = previousSessionId
    try {
      await pipeline.stopBookBibleRevisionStream({
        bookId: args.bookId,
        sessionId: previousSessionId,
      })
      if (!stillCurrent(previousSessionId)) return
      setAcceptError(null)
      markerCtx.dispatch({
        type: 'AI_REVISE_RETRY',
        issueId: issue.id,
        sessionId: previousSessionId,
      })
      const started = await pipeline.startBookBibleRevisionStream({
        bookId: args.bookId,
        draftIndex: markerCtx.state.draftIndex,
        baseRevision: markerCtx.state.revision,
        section: current.section,
        issueId: issue.id,
        ...(prompt ? { prompt } : {}),
      })
      const latest = markerStateRef.current
      const ownerIssue = latest?.mode === 'loaded'
        ? latest.markerResult.issues.find((candidate) => candidate.id === started.issueId)
        : undefined
      const stillOwnsRetry =
        latest?.mode === 'loaded' &&
        latest.draftIndex === markerCtx.state.draftIndex &&
        latest.revision === markerCtx.state.revision &&
        ownerIssue?.section === current.section
      if (!stillOwnsRetry) {
        await pipeline.stopBookBibleRevisionStream({
          bookId: args.bookId,
          sessionId: started.sessionId,
        })
        return
      }
      markerCtx.dispatch({ type: 'SCROLL_TO_ISSUE', issueId: started.issueId })
      markerCtx.dispatch({
        type: 'START_AI_REVISE',
        issueId: started.issueId,
        section: current.section,
        sessionId: started.sessionId,
        baselineRevision: started.baselineRevision,
        status: started.status,
        changes: started.changes,
        lastOpIndex: started.lastOpIndex,
        ...(started.reason ? { reason: started.reason } : {}),
      })
    } catch (error) {
      console.warn('retry BookBible revision failed:', error)
      const latest = markerStateRef.current
      const ownerIssue = latest?.mode === 'loaded'
        ? latest.markerResult.issues.find((candidate) => candidate.id === issue.id)
        : undefined
      const stillOwnsFailure =
        latest?.mode === 'loaded' &&
        latest.draftIndex === markerCtx.state.draftIndex &&
        latest.revision === markerCtx.state.revision &&
        latest.markerResult.runId === markerCtx.state.markerResult.runId &&
        ownerIssue?.section === current.section &&
        (
          latest.revisions[current.section] === undefined ||
          latest.revisions[current.section]?.sessionId === previousSessionId
        )
      if (stillOwnsFailure) {
        const reason = error instanceof Error && error.message.trim().length > 0
          ? error.message
          : '重新改写启动失败'
        markerCtx.dispatch({
          type: 'AI_REVISE_FAILED',
          issueId: issue.id,
          section: current.section,
          sessionId: previousSessionId,
          baselineRevision: current.baselineRevision,
          reason,
        })
      }
    } finally {
      if (busyRef.current === previousSessionId) busyRef.current = null
    }
  }, [args.bookId, current, issue, markerCtx, stillCurrent])

  const stop = useCallback(() => {
    if (!current || current.status !== 'running' || !args.bookId) return
    void window.muses?.pipeline.stopBookBibleRevisionStream({
      bookId: args.bookId,
      sessionId: current.sessionId,
    }).catch((error: unknown) => {
      console.warn('stop BookBible revision failed:', error)
    })
  }, [args.bookId, current])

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
