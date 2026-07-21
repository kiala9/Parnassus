import type {
  BookBibleRevisionOperation,
  BookBibleRevisionPhase,
  MarkerIssue,
  MarkerIssueStates,
  MarkerResult,
  SectionRevisionChange,
  EditableField,
} from '../../../../../shared/ipc-contract'
import type { WorkshopSectionId } from '../../../../../shared/bookbible-draft-content'

export type { EditableField } from '../../../../../shared/ipc-contract'
export type { WorkshopSectionId } from '../../../../../shared/bookbible-draft-content'

/**
 * Batch revise is V1 five-axis only — never includes `codexEntries`.
 * Single-issue AI revise sessions use WorkshopSectionId (incl. Codex).
 */
export type BatchRevisionSectionId = EditableField

export interface RevisionSessionState {
  issueId: string
  section: WorkshopSectionId
  sessionId: string
  baselineRevision: string
  startedAt: number
  status: BookBibleRevisionPhase
  edits: readonly BookBibleRevisionOperation[]
  changes: readonly SectionRevisionChange[]
  lastOpIndex: number
  reason?: string
}

export interface BatchSectionProgress {
  section: BatchRevisionSectionId
  status: 'pending' | 'in-flight' | 'complete' | 'error' | 'aborted'
  completedIssueIds: readonly string[]
}

export interface BatchState {
  batchId: string
  issueIds: readonly string[]
  sections: readonly BatchSectionProgress[]
  currentIssueId: string | null
  startedAt: number
}

export interface CheckedIssues {
  ids: readonly string[]
}

export type RevisionSessionsBySection = Partial<Record<WorkshopSectionId, RevisionSessionState>>

type PendingRevisionEvent =
  | {
      type: 'AI_REVISE_OPERATION'
      sessionId: string
      opIndex: number
      operation: BookBibleRevisionOperation
      changes: readonly SectionRevisionChange[]
    }
  | {
      type: 'AI_REVISE_DONE'
      sessionId: string
      status: Exclude<BookBibleRevisionPhase, 'running'>
      reason?: string
    }

export type MarkerRevisionState =
  | { mode: 'idle' }
  | {
      mode: 'loaded'
      draftIndex: number
      revision: number
      markerResult: MarkerResult
      issueStates: MarkerIssueStates
      checked: CheckedIssues
      revisions: RevisionSessionsBySection
      batch: BatchState | null
      selectedIssueId: string | null
      scrollRequest: { issueId: string; nonce: number } | null
      /** Events that beat the start IPC response; replayed once its snapshot arrives. */
      pendingRevisionEvents?: Partial<Record<string, readonly PendingRevisionEvent[]>>
    }
  | {
      mode: 'failed'
      draftIndex: number
      revision: number
      error: string
    }

export type MarkerRevisionAction =
  | {
      type: 'MARKERS_LOADED'
      draftIndex: number
      revision: number
      markerResult: MarkerResult
      issueStates: MarkerIssueStates
    }
  | { type: 'MARKER_FAILED'; draftIndex: number; revision: number; error: string }
  | { type: 'CLEAR' }
  | {
      type: 'UPDATE_ISSUE_STATE'
      issueId: string
      status: 'open' | 'accepted' | 'dismissed'
    }
  | { type: 'TOGGLE_CHECKED'; issueId: string }
  | { type: 'SET_CHECKED'; ids: readonly string[] }
  | { type: 'CLEAR_CHECKED' }
  | {
      type: 'START_AI_REVISE'
      issueId: string
      section: WorkshopSectionId
      sessionId: string
      baselineRevision: string
      status?: BookBibleRevisionPhase
      changes?: readonly SectionRevisionChange[]
      lastOpIndex?: number
      reason?: string
    }
  | PendingRevisionEvent
  | {
      type: 'AI_REVISE_FAILED'
      issueId: string
      section: WorkshopSectionId
      sessionId: string
      baselineRevision: string
      reason: string
    }
  | { type: 'AI_REVISE_ACCEPT'; issueId: string; sessionId: string }
  | { type: 'AI_REVISE_REJECT'; issueId: string; sessionId: string }
  | { type: 'AI_REVISE_RETRY'; issueId: string; sessionId: string }
  | {
      type: 'START_BATCH'
      batchId: string
      issueIds: readonly string[]
      /** V1-only; Codex is single-issue revise, not batch. */
      sections: readonly BatchRevisionSectionId[]
    }
  | {
      type: 'BATCH_PROGRESS'
      batchId: string
      section: BatchRevisionSectionId
      issueId: string
      delta?: string
    }
  | {
      type: 'BATCH_SECTION_DONE'
      batchId: string
      section: BatchRevisionSectionId
      status: 'complete' | 'error' | 'aborted'
    }
  | { type: 'BATCH_DONE'; batchId: string; status: 'complete' | 'aborted' | 'error' }
  | { type: 'BATCH_ABORT'; batchId: string }
  | { type: 'SCROLL_TO_ISSUE'; issueId: string }
  | { type: 'CLEAR_SELECTION' }

export const initialMarkerRevisionState: MarkerRevisionState = { mode: 'idle' }

export function isLocked(state: MarkerRevisionState): boolean {
  if (state.mode !== 'loaded') return false
  return state.batch !== null || Object.values(state.revisions).some(
    (session) => session?.status === 'running' || session?.status === 'reviewing',
  )
}

export function isLockedForSection(
  state: MarkerRevisionState,
  section: WorkshopSectionId,
): boolean {
  if (state.mode !== 'loaded') return false
  const status = state.revisions[section]?.status
  if (status === 'running' || status === 'reviewing') return true
  // Batch lock is V1-only; codexEntries never appears in batch.sections.
  return state.batch?.sections.some((sec) => sec.section === section) ?? false
}

export function revisionSessionForIssue(
  state: MarkerRevisionState | undefined,
  issueId: string,
): RevisionSessionState | null {
  if (state?.mode !== 'loaded') return null
  return Object.values(state.revisions).find((session) => session?.issueId === issueId) ?? null
}

export function mergeIssueStates(
  prev: MarkerIssueStates,
  next: readonly MarkerIssue[],
): MarkerIssueStates {
  const merged: MarkerIssueStates = {}
  for (const issue of next) merged[issue.id] = prev[issue.id] ?? 'open'
  return merged
}

export function openIssues(state: MarkerRevisionState): readonly MarkerIssue[] {
  if (state.mode !== 'loaded') return []
  return state.markerResult.issues.filter(
    (issue) => (state.issueStates[issue.id] ?? 'open') === 'open',
  )
}

export function markerRevisionReducer(
  state: MarkerRevisionState,
  action: MarkerRevisionAction,
): MarkerRevisionState {
  switch (action.type) {
    case 'MARKERS_LOADED': {
      const preserveSessions =
        state.mode === 'loaded' &&
        state.draftIndex === action.draftIndex &&
        state.revision === action.revision &&
        state.markerResult.runId === action.markerResult.runId
      return {
        mode: 'loaded',
        draftIndex: action.draftIndex,
        revision: action.revision,
        markerResult: action.markerResult,
        issueStates: action.issueStates,
        checked: preserveSessions ? state.checked : { ids: [] },
        revisions: preserveSessions ? state.revisions : {},
        batch: preserveSessions ? state.batch : null,
        selectedIssueId: preserveSessions ? state.selectedIssueId : null,
        scrollRequest: preserveSessions ? state.scrollRequest : null,
        pendingRevisionEvents: preserveSessions ? (state.pendingRevisionEvents ?? {}) : {},
      }
    }
    case 'MARKER_FAILED':
      return {
        mode: 'failed',
        draftIndex: action.draftIndex,
        revision: action.revision,
        error: action.error,
      }
    case 'CLEAR':
      return { mode: 'idle' }
    case 'UPDATE_ISSUE_STATE': {
      if (state.mode !== 'loaded') return state
      const clearsSelection = action.status !== 'open' && state.selectedIssueId === action.issueId
      const clearsScrollRequest =
        action.status !== 'open' && state.scrollRequest?.issueId === action.issueId
      const session = revisionSessionForIssue(state, action.issueId)
      return {
        ...state,
        issueStates: { ...state.issueStates, [action.issueId]: action.status },
        revisions:
          action.status !== 'open' && session
            ? withoutSection(state.revisions, session.section)
            : state.revisions,
        selectedIssueId: clearsSelection ? null : state.selectedIssueId,
        scrollRequest: clearsScrollRequest ? null : state.scrollRequest,
      }
    }
    case 'TOGGLE_CHECKED': {
      if (state.mode !== 'loaded') return state
      const ids = state.checked.ids.includes(action.issueId)
        ? state.checked.ids.filter((id) => id !== action.issueId)
        : [...state.checked.ids, action.issueId]
      return { ...state, checked: { ids } }
    }
    case 'SET_CHECKED':
      return state.mode === 'loaded' ? { ...state, checked: { ids: action.ids } } : state
    case 'CLEAR_CHECKED':
      return state.mode === 'loaded' ? { ...state, checked: { ids: [] } } : state
    case 'START_AI_REVISE': {
      if (state.mode !== 'loaded' || state.batch !== null) return state
      const current = state.revisions[action.section]
      if (current && (current.status === 'running' || current.status === 'reviewing')) return state
      const queued = state.pendingRevisionEvents?.[action.sessionId] ?? []
      let next: MarkerRevisionState = {
        ...state,
        pendingRevisionEvents: withoutPendingRevisionEvents(
          state.pendingRevisionEvents,
          action.sessionId,
        ),
        revisions: {
          ...state.revisions,
          [action.section]: {
            issueId: action.issueId,
            section: action.section,
            sessionId: action.sessionId,
            baselineRevision: action.baselineRevision,
            startedAt: Date.now(),
            status: action.status ?? 'running',
            edits: [],
            changes: action.changes ? [...action.changes] : [],
            lastOpIndex: action.lastOpIndex ?? -1,
            ...(action.reason ? { reason: action.reason } : {}),
          },
        },
      }
      for (const event of queued) {
        next = markerRevisionReducer(next, event)
      }
      return next
    }
    case 'AI_REVISE_OPERATION': {
      if (state.mode !== 'loaded') return state
      const located = locateSession(state.revisions, action.sessionId)
      if (!located) return queuePendingRevisionEvent(state, action)
      if (located.session.status !== 'running') return state
      if (action.opIndex !== located.session.lastOpIndex + 1) return state
      return {
        ...state,
        revisions: {
          ...state.revisions,
          [located.section]: {
            ...located.session,
            edits: [...located.session.edits, action.operation],
            changes: [...action.changes],
            lastOpIndex: action.opIndex,
          },
        },
      }
    }
    case 'AI_REVISE_DONE': {
      if (state.mode !== 'loaded') return state
      const located = locateSession(state.revisions, action.sessionId)
      if (!located) return queuePendingRevisionEvent(state, action)
      const canAcceptDone =
        located.session.status === 'running'
        || (located.session.status === 'reviewing' && action.status === 'conflict')
      if (!canAcceptDone) return state
      const retainPreview = action.status === 'reviewing'
      return {
        ...state,
        revisions: {
          ...state.revisions,
          [located.section]: {
            ...located.session,
            status: action.status,
            edits: retainPreview ? located.session.edits : [],
            changes: retainPreview ? located.session.changes : [],
            ...(action.reason ? { reason: action.reason } : {}),
          },
        },
      }
    }
    case 'AI_REVISE_FAILED': {
      if (state.mode !== 'loaded') return state
      const current = state.revisions[action.section]
      if (current && current.sessionId !== action.sessionId) return state
      return {
        ...state,
        revisions: {
          ...state.revisions,
          [action.section]: {
            issueId: action.issueId,
            section: action.section,
            sessionId: action.sessionId,
            baselineRevision: action.baselineRevision,
            startedAt: current?.startedAt ?? Date.now(),
            status: 'failed',
            edits: [],
            changes: [],
            lastOpIndex: current?.lastOpIndex ?? -1,
            reason: action.reason,
          },
        },
      }
    }
    case 'AI_REVISE_ACCEPT': {
      if (state.mode !== 'loaded') return state
      const located = locateSession(state.revisions, action.sessionId)
      if (!located || located.session.issueId !== action.issueId) return state
      return {
        ...state,
        revisions: withoutSection(state.revisions, located.section),
        issueStates: { ...state.issueStates, [action.issueId]: 'accepted' },
        selectedIssueId: state.selectedIssueId === action.issueId ? null : state.selectedIssueId,
        scrollRequest:
          state.scrollRequest?.issueId === action.issueId ? null : state.scrollRequest,
      }
    }
    case 'AI_REVISE_REJECT':
    case 'AI_REVISE_RETRY': {
      if (state.mode !== 'loaded') return state
      const located = locateSession(state.revisions, action.sessionId)
      if (!located || located.session.issueId !== action.issueId) return state
      return { ...state, revisions: withoutSection(state.revisions, located.section) }
    }
    case 'START_BATCH': {
      if (state.mode !== 'loaded' || state.batch !== null || Object.keys(state.revisions).length > 0) return state
      return {
        ...state,
        batch: {
          batchId: action.batchId,
          issueIds: action.issueIds,
          sections: action.sections.map((section) => ({
            section,
            status: 'pending',
            completedIssueIds: [],
          })),
          currentIssueId: null,
          startedAt: Date.now(),
        },
      }
    }
    case 'BATCH_PROGRESS': {
      if (state.mode !== 'loaded' || state.batch?.batchId !== action.batchId) return state
      return {
        ...state,
        batch: {
          ...state.batch,
          currentIssueId: action.issueId,
          sections: state.batch.sections.map((section) => section.section === action.section
            ? { ...section, status: 'in-flight' }
            : section),
        },
      }
    }
    case 'BATCH_SECTION_DONE': {
      if (state.mode !== 'loaded' || state.batch?.batchId !== action.batchId) return state
      const sections = state.batch.sections.map((section) => section.section === action.section
        ? { ...section, status: action.status }
        : section)
      const allDone = sections.every((section) =>
        section.status === 'complete' || section.status === 'error' || section.status === 'aborted')
      return allDone
        ? { ...state, batch: null, checked: { ids: [] } }
        : { ...state, batch: { ...state.batch, sections } }
    }
    case 'BATCH_DONE':
    case 'BATCH_ABORT':
      return state.mode === 'loaded' && state.batch?.batchId === action.batchId
        ? { ...state, batch: null, checked: { ids: [] } }
        : state
    case 'SCROLL_TO_ISSUE': {
      if (state.mode !== 'loaded') return state
      if (!state.markerResult.issues.some((issue) => issue.id === action.issueId)) return state
      if ((state.issueStates[action.issueId] ?? 'open') !== 'open') return state
      return {
        ...state,
        selectedIssueId: action.issueId,
        scrollRequest: {
          issueId: action.issueId,
          nonce: (state.scrollRequest?.nonce ?? 0) + 1,
        },
      }
    }
    case 'CLEAR_SELECTION':
      return state.mode === 'loaded'
        ? { ...state, selectedIssueId: null, scrollRequest: null }
        : state
    default:
      return state
  }
}

function locateSession(
  sessions: RevisionSessionsBySection,
  sessionId: string,
): { section: WorkshopSectionId; session: RevisionSessionState } | null {
  for (const [section, session] of Object.entries(sessions) as Array<[
    WorkshopSectionId,
    RevisionSessionState | undefined,
  ]>) {
    if (session?.sessionId === sessionId) return { section, session }
  }
  return null
}

function withoutSection(
  sessions: RevisionSessionsBySection,
  section: WorkshopSectionId,
): RevisionSessionsBySection {
  const next = { ...sessions }
  delete next[section]
  return next
}

function queuePendingRevisionEvent(
  state: Extract<MarkerRevisionState, { mode: 'loaded' }>,
  event: PendingRevisionEvent,
): MarkerRevisionState {
  const pending = { ...(state.pendingRevisionEvents ?? {}) }
  pending[event.sessionId] = [
    ...(pending[event.sessionId] ?? []),
    event,
  ].slice(-16)
  const sessionIds = Object.keys(pending)
  for (const staleSessionId of sessionIds.slice(0, Math.max(0, sessionIds.length - 16))) {
    delete pending[staleSessionId]
  }
  return { ...state, pendingRevisionEvents: pending }
}

function withoutPendingRevisionEvents(
  pending: Partial<Record<string, readonly PendingRevisionEvent[]>> | undefined,
  sessionId: string,
): Partial<Record<string, readonly PendingRevisionEvent[]>> {
  const next = { ...(pending ?? {}) }
  delete next[sessionId]
  return next
}
