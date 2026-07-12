import type {
  MarkerIssue,
  MarkerIssueStates,
  MarkerResult,
  BookBibleDraftEditableContent,
} from '../../../../../shared/ipc-contract'

export type EditableField = keyof BookBibleDraftEditableContent

export interface StreamingState {
  issueId: string
  section: EditableField
  streamId: string
  batchId?: string
  candidate: string
  startedAt: number
  status: 'streaming' | 'complete' | 'error' | 'aborted'
  error?: string
}

export interface BatchSectionProgress {
  section: EditableField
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

export type MarkerRevisionState =
  | { mode: 'idle' }
  | {
      mode: 'loaded'
      draftIndex: number
      revision: number
      markerResult: MarkerResult
      issueStates: MarkerIssueStates
      checked: CheckedIssues
      streaming: StreamingState | null
      batch: BatchState | null
      selectedIssueId: string | null
      scrollRequest: { issueId: string; nonce: number } | null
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
      section: EditableField
      streamId: string
      batchId?: string
    }
  | {
      type: 'AI_REVISE_DELTA'
      streamId: string
      delta: string
    }
  | {
      type: 'AI_REVISE_DONE'
      streamId: string
      status: 'complete' | 'error' | 'aborted'
      error?: string
    }
  | { type: 'AI_REVISE_ACCEPT'; issueId: string }
  | { type: 'AI_REVISE_REJECT'; issueId: string }
  | { type: 'AI_REVISE_RETRY'; issueId: string }
  | {
      type: 'START_BATCH'
      batchId: string
      issueIds: readonly string[]
      sections: readonly EditableField[]
    }
  | {
      type: 'BATCH_PROGRESS'
      batchId: string
      section: EditableField
      issueId: string
      delta?: string
    }
  | {
      type: 'BATCH_SECTION_DONE'
      batchId: string
      section: EditableField
      status: 'complete' | 'error' | 'aborted'
    }
  | { type: 'BATCH_DONE'; batchId: string; status: 'complete' | 'aborted' | 'error' }
  | { type: 'BATCH_ABORT'; batchId: string }
  | { type: 'SCROLL_TO_ISSUE'; issueId: string }
  | { type: 'CLEAR_SELECTION' }

export const initialMarkerRevisionState: MarkerRevisionState = { mode: 'idle' }

export function isLocked(state: MarkerRevisionState): boolean {
  if (state.mode !== 'loaded') return false
  return state.batch !== null || state.streaming?.status === 'streaming'
}

export function isLockedForSection(
  state: MarkerRevisionState,
  section: EditableField,
): boolean {
  if (state.mode !== 'loaded') return false
  if (state.streaming?.status === 'streaming' && state.streaming.section === section) {
    return true
  }
  return state.batch?.sections.some((sec) => sec.section === section) ?? false
}

export function mergeIssueStates(
  prev: MarkerIssueStates,
  next: readonly MarkerIssue[],
): MarkerIssueStates {
  const merged: MarkerIssueStates = {}
  for (const issue of next) {
    merged[issue.id] = prev[issue.id] ?? 'open'
  }
  return merged
}

export function openIssues(
  state: MarkerRevisionState,
): readonly MarkerIssue[] {
  if (state.mode !== 'loaded') return []
  return state.markerResult.issues.filter(
    (i) => (state.issueStates[i.id] ?? 'open') === 'open',
  )
}

export function markerRevisionReducer(
  state: MarkerRevisionState,
  action: MarkerRevisionAction,
): MarkerRevisionState {
  switch (action.type) {
    case 'MARKERS_LOADED':
      return {
        mode: 'loaded',
        draftIndex: action.draftIndex,
        revision: action.revision,
        markerResult: action.markerResult,
        issueStates: action.issueStates,
        checked: { ids: [] },
        streaming: null,
        batch: null,
        selectedIssueId: null,
        scrollRequest: null,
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
      const clearsSelection =
        action.status !== 'open' && state.selectedIssueId === action.issueId
      return {
        ...state,
        issueStates: { ...state.issueStates, [action.issueId]: action.status },
        selectedIssueId: clearsSelection ? null : state.selectedIssueId,
      }
    }

    case 'TOGGLE_CHECKED': {
      if (state.mode !== 'loaded') return state
      const has = state.checked.ids.includes(action.issueId)
      const next = has
        ? state.checked.ids.filter((id) => id !== action.issueId)
        : [...state.checked.ids, action.issueId]
      return { ...state, checked: { ids: next } }
    }

    case 'SET_CHECKED': {
      if (state.mode !== 'loaded') return state
      return { ...state, checked: { ids: action.ids } }
    }

    case 'CLEAR_CHECKED': {
      if (state.mode !== 'loaded') return state
      return { ...state, checked: { ids: [] } }
    }

    case 'START_AI_REVISE': {
      if (state.mode !== 'loaded') return state
      if (state.streaming !== null || state.batch !== null) return state
      const streaming: StreamingState = {
        issueId: action.issueId,
        section: action.section,
        streamId: action.streamId,
        candidate: '',
        startedAt: 0,
        status: 'streaming',
      }
      if (action.batchId !== undefined) streaming.batchId = action.batchId
      return { ...state, streaming }
    }

    case 'AI_REVISE_DELTA': {
      if (state.mode !== 'loaded' || !state.streaming) return state
      if (state.streaming.streamId !== action.streamId) return state
      return {
        ...state,
        streaming: {
          ...state.streaming,
          candidate: state.streaming.candidate + action.delta,
        },
      }
    }

    case 'AI_REVISE_DONE': {
      if (state.mode !== 'loaded' || !state.streaming) return state
      if (state.streaming.streamId !== action.streamId) return state
      const next: StreamingState = {
        ...state.streaming,
        status: action.status,
      }
      if (action.error !== undefined) next.error = action.error
      return { ...state, streaming: next }
    }

    case 'AI_REVISE_ACCEPT': {
      if (state.mode !== 'loaded' || !state.streaming) return state
      if (state.streaming.issueId !== action.issueId) return state
      return {
        ...state,
        streaming: null,
        issueStates: {
          ...state.issueStates,
          [action.issueId]: 'accepted',
        },
        selectedIssueId:
          state.selectedIssueId === action.issueId ? null : state.selectedIssueId,
      }
    }

    case 'AI_REVISE_REJECT': {
      if (state.mode !== 'loaded' || !state.streaming) return state
      if (state.streaming.issueId !== action.issueId) return state
      return { ...state, streaming: null }
    }

    case 'AI_REVISE_RETRY': {
      if (state.mode !== 'loaded' || !state.streaming) return state
      if (state.streaming.issueId !== action.issueId) return state
      return { ...state, streaming: null }
    }

    case 'START_BATCH': {
      if (state.mode !== 'loaded') return state
      if (state.batch !== null || state.streaming !== null) return state
      const sections: BatchSectionProgress[] = action.sections.map((section) => ({
        section,
        status: 'pending',
        completedIssueIds: [],
      }))
      return {
        ...state,
        batch: {
          batchId: action.batchId,
          issueIds: action.issueIds,
          sections,
          currentIssueId: null,
          startedAt: 0,
        },
      }
    }

    case 'BATCH_PROGRESS': {
      if (state.mode !== 'loaded' || !state.batch) return state
      if (state.batch.batchId !== action.batchId) return state
      const sections = state.batch.sections.map((sec) => {
        if (sec.section !== action.section) return sec
        return {
          ...sec,
          status: 'in-flight' as const,
        }
      })
      return {
        ...state,
        batch: {
          ...state.batch,
          sections,
          currentIssueId: action.issueId,
        },
      }
    }

    case 'BATCH_SECTION_DONE': {
      if (state.mode !== 'loaded' || !state.batch) return state
      if (state.batch.batchId !== action.batchId) return state
      const sections = state.batch.sections.map((sec) => {
        if (sec.section !== action.section) return sec
        return { ...sec, status: action.status }
      })
      // B4: when every section is in a terminal state (complete / error /
      // aborted), release the batch lock so the UI can return to idle.
      const allDone = sections.every(
        (sec) =>
          sec.status === 'complete' ||
          sec.status === 'error' ||
          sec.status === 'aborted',
      )
      if (allDone) {
        return {
          ...state,
          batch: null,
          checked: { ids: [] },
        }
      }
      return {
        ...state,
        batch: { ...state.batch, sections },
      }
    }

    case 'BATCH_DONE': {
      if (state.mode !== 'loaded' || !state.batch) return state
      if (state.batch.batchId !== action.batchId) return state
      return { ...state, batch: null, checked: { ids: [] } }
    }

    case 'BATCH_ABORT': {
      if (state.mode !== 'loaded' || !state.batch) return state
      if (state.batch.batchId !== action.batchId) return state
      // B5: abort releases the lock immediately. Sections that were
      // mid-flight are conceptually rolled back upstream; the reducer
      // doesn't need to keep them around. checked is also cleared so
      // the BatchControls bar disappears.
      return {
        ...state,
        batch: null,
        checked: { ids: [] },
      }
    }

    case 'SCROLL_TO_ISSUE': {
      if (state.mode !== 'loaded') return state
      const exists = state.markerResult.issues.some(
        (issue) => issue.id === action.issueId,
      )
      if (!exists) return state
      const prev = state.scrollRequest?.nonce ?? 0
      return {
        ...state,
        selectedIssueId: action.issueId,
        scrollRequest: { issueId: action.issueId, nonce: prev + 1 },
      }
    }

    case 'CLEAR_SELECTION': {
      if (
        state.mode !== 'loaded' ||
        (state.selectedIssueId === null && state.scrollRequest === null)
      ) {
        return state
      }
      return {
        ...state,
        selectedIssueId: null,
        scrollRequest: null,
      }
    }

    default:
      return state
  }
}
