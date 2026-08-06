import type {
  BookBibleDraftEditableContent,
  EditableField as LegacyEditableField,
  WorkingSidecar,
} from '../../../../../shared/ipc-contract'
import type {
  SynopsisCandidateId,
  SynopsisCandidateSetRead,
} from '@muses/writing-contracts'
import {
  assertSameFoundationVersion,
  editableWorkshopFieldsFor,
  readWorkshopSection,
  replaceArchitectCodexEntries,
  replaceWorkshopTextSection,
  type WorkshopSectionId,
  type WorkshopTextSectionId,
} from '../../../../../shared/bookbible-draft-content'

/** Legacy text-section alias retained for existing V1 form/rewrite consumers. */
export type EditableField = LegacyEditableField
export type DraftEditableField = WorkshopSectionId

export type SaveKind = 'commit' | 'fork'

export type EditLaneSaveStatus = 'idle' | 'saving' | 'saved' | 'failed'

export interface SynopsisEditLaneState {
  checkpointText: string
  checkpointVersion: number
  workingText: string
  generationOriginText: string | null
  candidateSet: SynopsisCandidateSetRead | null
  selectedCandidateId: SynopsisCandidateId
  saveStatus: EditLaneSaveStatus
  saveError: string | null
}

function createSynopsisLane(input?: {
  text: string
  version: number
}): SynopsisEditLaneState {
  return {
    checkpointText: input?.text ?? '',
    checkpointVersion: input?.version ?? 0,
    workingText: input?.text ?? '',
    generationOriginText: null,
    candidateSet: null,
    selectedCandidateId: 'A',
    saveStatus: 'idle',
    saveError: null,
  }
}

export type DraftEditState =
  | { mode: 'idle' }
  | {
      mode: 'viewing'
      draftIndex: number
      activeRevision: number
      /** Content of the currently viewed revision. Drives SectionPanel.value. */
      original: BookBibleDraftEditableContent
      error: string | null
    }
  | {
      mode: 'working'
      draftIndex: number
      baseRevision: number
      editDraft: BookBibleDraftEditableContent
      original: BookBibleDraftEditableContent
      editingFields: readonly DraftEditableField[]
      saveSeq: number
      restoredFromSidecar: boolean
      synopsis: SynopsisEditLaneState
      bookBibleSaveStatus: EditLaneSaveStatus
      bookBibleSaveError: string | null
      error: string | null
    }
  | {
      mode: 'saving'
      draftIndex: number
      baseRevision: number
      kind: SaveKind
      label: string
      editDraft: BookBibleDraftEditableContent
      original: BookBibleDraftEditableContent
      editingFields: readonly DraftEditableField[]
      saveSeq: number
      synopsis: SynopsisEditLaneState
      bookBibleSaveStatus: EditLaneSaveStatus
      bookBibleSaveError: string | null
    }

export type DraftEditAction =
  | {
      type: 'INIT'
      draftIndex: number
      activeRevision: number
      original: BookBibleDraftEditableContent
    }
  | { type: 'CLEAR' }
  | {
      type: 'START_EDIT'
      field: DraftEditableField
      original: BookBibleDraftEditableContent
      synopsisCheckpoint?: { text: string; version: number }
    }
  | { type: 'TOGGLE_FIELD'; field: DraftEditableField }
  | { type: 'UPDATE_FIELD'; field: WorkshopTextSectionId; value: string }
  | { type: 'UPDATE_CODEX_ENTRIES'; entries: unknown }
  | { type: 'UPDATE_SYNOPSIS'; value: string }
  | { type: 'HYDRATE_SYNOPSIS_CHECKPOINT'; text: string; version: number }
  | { type: 'REBASE_SYNOPSIS_CHECKPOINT'; text: string; version: number }
  | { type: 'START_SYNOPSIS_GENERATION' }
  | { type: 'SET_SYNOPSIS_REVIEW'; candidateSet: SynopsisCandidateSetRead }
  | { type: 'SELECT_SYNOPSIS_CANDIDATE'; candidateId: SynopsisCandidateId }
  | { type: 'DISCARD_SYNOPSIS_REVIEW' }
  | { type: 'SET_SYNOPSIS_CHECKPOINT'; text: string; version: number }
  | {
      type: 'SET_LANE_SAVE_STATUS'
      lane: 'synopsis' | 'bookBible'
      status: EditLaneSaveStatus
      error?: string
    }
  | { type: 'RESERVE_SAVE_SEQ'; saveSeq: number }
  | { type: 'APPLY_AI_REVISION'; field: WorkshopTextSectionId; value: string; saveSeq: number }
  /** Semantic reviser accept for V2 codexEntries — never via APPLY_AI_REVISION. */
  | { type: 'APPLY_AI_CODEX_REVISION'; entries: unknown; saveSeq: number }
  | { type: 'CANCEL_EDIT' }
  | { type: 'START_COMMIT'; label?: string }
  | { type: 'START_FORK'; label: string }
  | { type: 'SAVE_OK'; newActiveRevision: number; newOriginal: BookBibleDraftEditableContent }
  | {
      type: 'SAVE_BOOK_BIBLE_OK_KEEP_WORKING'
      newActiveRevision: number
      newOriginal: BookBibleDraftEditableContent
      saveSeq?: number
    }
  | { type: 'SAVE_FAIL'; error: string }
  | {
      type: 'SAVE_PARTIAL'
      newActiveRevision: number
      newOriginal: BookBibleDraftEditableContent
      error: string
    }
  | {
      type: 'SIDECAR_RESTORED'
      sidecar: WorkingSidecar
      original: BookBibleDraftEditableContent
      draftIndex: number
    }
  | {
      type: 'SWITCH_REVISION'
      activeRevision: number
      original: BookBibleDraftEditableContent
    }
  | { type: 'CLEAR_ERROR' }

export const initialDraftEditState: DraftEditState = { mode: 'idle' }

function computeDirtyFields(
  editDraft: BookBibleDraftEditableContent,
  original: BookBibleDraftEditableContent,
): DraftEditableField[] {
  assertSameFoundationVersion(editDraft, original)
  return editableWorkshopFieldsFor(editDraft).filter(
    (field) => readWorkshopSection(editDraft, field) !== readWorkshopSection(original, field),
  )
}

export function hasDirtyFields(state: DraftEditState): boolean {
  if (state.mode !== 'working' && state.mode !== 'saving') return false
  return computeDirtyFields(state.editDraft, state.original).length > 0
}

function addEditingField(
  fields: readonly DraftEditableField[],
  field: DraftEditableField,
): readonly DraftEditableField[] {
  return fields.includes(field) ? fields : [...fields, field]
}

export function draftEditReducer(
  state: DraftEditState,
  action: DraftEditAction,
): DraftEditState {
  switch (action.type) {
    case 'INIT': {
      return {
        mode: 'viewing',
        draftIndex: action.draftIndex,
        activeRevision: action.activeRevision,
        original: action.original,
        error: null,
      }
    }

    case 'CLEAR':
      return { mode: 'idle' }

    case 'START_EDIT': {
      if (state.mode !== 'viewing') return state
      return {
        mode: 'working',
        draftIndex: state.draftIndex,
        baseRevision: state.activeRevision,
        editDraft: { ...action.original },
        original: { ...action.original },
        editingFields: [action.field],
        saveSeq: 0,
        restoredFromSidecar: false,
        synopsis: createSynopsisLane(action.synopsisCheckpoint),
        bookBibleSaveStatus: 'idle',
        bookBibleSaveError: null,
        error: null,
      }
    }

    case 'TOGGLE_FIELD': {
      if (state.mode !== 'working') return state
      const has = state.editingFields.includes(action.field)
      const next = has
        ? state.editingFields.filter((f) => f !== action.field)
        : [...state.editingFields, action.field]
      if (
        next.length === 0 &&
        computeDirtyFields(state.editDraft, state.original).length === 0 &&
        state.synopsis.workingText === state.synopsis.checkpointText
      ) {
        return {
          mode: 'viewing',
          draftIndex: state.draftIndex,
          activeRevision: state.baseRevision,
          original: state.original,
          error: null,
        }
      }
      return { ...state, editingFields: next }
    }

    case 'UPDATE_FIELD': {
      if (state.mode !== 'working') return state
      return {
        ...state,
        editDraft: replaceWorkshopTextSection(
          state.editDraft,
          action.field,
          action.value,
        ),
      }
    }

    case 'UPDATE_CODEX_ENTRIES': {
      if (state.mode !== 'working') return state
      return {
        ...state,
        editDraft: replaceArchitectCodexEntries(
          state.editDraft,
          action.entries,
        ),
        editingFields: addEditingField(state.editingFields, 'codexEntries'),
      }
    }

    case 'UPDATE_SYNOPSIS': {
      if (state.mode !== 'working') return state
      return {
        ...state,
        synopsis: {
          ...state.synopsis,
          workingText: action.value,
          saveStatus: 'idle',
          saveError: null,
        },
      }
    }

    case 'HYDRATE_SYNOPSIS_CHECKPOINT': {
      if (
        state.mode !== 'working'
        || state.synopsis.workingText !== state.synopsis.checkpointText
        || state.synopsis.candidateSet !== null
      ) return state
      return {
        ...state,
        synopsis: createSynopsisLane({ text: action.text, version: action.version }),
      }
    }

    case 'REBASE_SYNOPSIS_CHECKPOINT': {
      if (state.mode !== 'working') return state
      return {
        ...state,
        synopsis: {
          ...state.synopsis,
          checkpointText: action.text,
          checkpointVersion: action.version,
        },
      }
    }

    case 'START_SYNOPSIS_GENERATION': {
      if (state.mode !== 'working') return state
      return {
        ...state,
        synopsis: {
          ...state.synopsis,
          generationOriginText: state.synopsis.workingText,
          candidateSet: null,
          selectedCandidateId: 'A',
        },
      }
    }

    case 'SET_SYNOPSIS_REVIEW': {
      if (state.mode !== 'working') return state
      return {
        ...state,
        synopsis: {
          ...state.synopsis,
          candidateSet: action.candidateSet,
          selectedCandidateId: 'A',
        },
      }
    }

    case 'SELECT_SYNOPSIS_CANDIDATE': {
      if (state.mode !== 'working' || !state.synopsis.candidateSet) return state
      return {
        ...state,
        synopsis: { ...state.synopsis, selectedCandidateId: action.candidateId },
      }
    }

    case 'DISCARD_SYNOPSIS_REVIEW': {
      if (state.mode !== 'working') return state
      return {
        ...state,
        synopsis: {
          ...state.synopsis,
          workingText: state.synopsis.generationOriginText ?? state.synopsis.workingText,
          generationOriginText: null,
          candidateSet: null,
          selectedCandidateId: 'A',
        },
      }
    }

    case 'SET_SYNOPSIS_CHECKPOINT': {
      if (state.mode !== 'working' && state.mode !== 'saving') return state
      return {
        ...state,
        synopsis: {
          ...state.synopsis,
          checkpointText: action.text,
          checkpointVersion: action.version,
          workingText: action.text,
          generationOriginText: null,
          candidateSet: null,
          selectedCandidateId: 'A',
          saveStatus: 'saved',
          saveError: null,
        },
      }
    }

    case 'SET_LANE_SAVE_STATUS': {
      if (state.mode !== 'working' && state.mode !== 'saving') return state
      if (action.lane === 'synopsis') {
        return {
          ...state,
          synopsis: {
            ...state.synopsis,
            saveStatus: action.status,
            saveError: action.error ?? null,
          },
        }
      }
      return {
        ...state,
        bookBibleSaveStatus: action.status,
        bookBibleSaveError: action.error ?? null,
      }
    }

    case 'RESERVE_SAVE_SEQ': {
      if (state.mode !== 'working' && state.mode !== 'saving') return state
      return {
        ...state,
        saveSeq: Math.max(state.saveSeq, action.saveSeq),
      }
    }

    case 'APPLY_AI_REVISION': {
      if (state.mode === 'viewing') {
        return {
          mode: 'working',
          draftIndex: state.draftIndex,
          baseRevision: state.activeRevision,
          editDraft: replaceWorkshopTextSection(
            state.original,
            action.field,
            action.value,
          ),
          original: state.original,
          editingFields: [action.field],
          saveSeq: action.saveSeq,
          restoredFromSidecar: false,
          synopsis: createSynopsisLane(),
          bookBibleSaveStatus: 'idle',
          bookBibleSaveError: null,
          error: null,
        }
      }
      if (state.mode === 'working') {
        return {
          ...state,
          editDraft: replaceWorkshopTextSection(
            state.editDraft,
            action.field,
            action.value,
          ),
          editingFields: addEditingField(state.editingFields, action.field),
          saveSeq: action.saveSeq,
        }
      }
      return state
    }

    case 'APPLY_AI_CODEX_REVISION': {
      if (state.mode === 'viewing') {
        return {
          mode: 'working',
          draftIndex: state.draftIndex,
          baseRevision: state.activeRevision,
          editDraft: replaceArchitectCodexEntries(
            state.original,
            action.entries,
          ),
          original: state.original,
          editingFields: ['codexEntries'],
          saveSeq: action.saveSeq,
          restoredFromSidecar: false,
          synopsis: createSynopsisLane(),
          bookBibleSaveStatus: 'idle',
          bookBibleSaveError: null,
          error: null,
        }
      }
      if (state.mode === 'working') {
        return {
          ...state,
          editDraft: replaceArchitectCodexEntries(
            state.editDraft,
            action.entries,
          ),
          editingFields: addEditingField(state.editingFields, 'codexEntries'),
          saveSeq: action.saveSeq,
        }
      }
      return state
    }

    case 'CANCEL_EDIT': {
      if (state.mode !== 'working') return state
      return {
        mode: 'viewing',
        draftIndex: state.draftIndex,
        activeRevision: state.baseRevision,
        original: state.original,
        error: null,
      }
    }

    case 'START_COMMIT': {
      if (state.mode !== 'working') return state
      return {
        mode: 'saving',
        draftIndex: state.draftIndex,
        baseRevision: state.baseRevision,
        kind: 'commit',
        label: action.label ?? '修改版',
        editDraft: state.editDraft,
        original: state.original,
        editingFields: state.editingFields,
        saveSeq: state.saveSeq,
        synopsis: state.synopsis,
        bookBibleSaveStatus: computeDirtyFields(state.editDraft, state.original).length > 0
          ? 'saving'
          : state.bookBibleSaveStatus,
        bookBibleSaveError: null,
      }
    }

    case 'START_FORK': {
      if (state.mode !== 'working') return state
      return {
        mode: 'saving',
        draftIndex: state.draftIndex,
        baseRevision: state.baseRevision,
        kind: 'fork',
        label: action.label,
        editDraft: state.editDraft,
        original: state.original,
        editingFields: state.editingFields,
        saveSeq: state.saveSeq,
        synopsis: state.synopsis,
        bookBibleSaveStatus: computeDirtyFields(state.editDraft, state.original).length > 0
          ? 'saving'
          : state.bookBibleSaveStatus,
        bookBibleSaveError: null,
      }
    }

    case 'SAVE_OK': {
      if (state.mode !== 'saving') return state
      return {
        mode: 'viewing',
        draftIndex: state.draftIndex,
        activeRevision: action.newActiveRevision,
        original: action.newOriginal,
        error: null,
      }
    }

    case 'SAVE_FAIL': {
      if (state.mode !== 'saving') return state
      return {
        mode: 'working',
        draftIndex: state.draftIndex,
        baseRevision: state.baseRevision,
        editDraft: state.editDraft,
        original: state.original,
        editingFields: state.editingFields,
        saveSeq: state.saveSeq,
        restoredFromSidecar: false,
        synopsis: state.synopsis,
        bookBibleSaveStatus: state.bookBibleSaveStatus === 'saving'
          ? 'failed'
          : state.bookBibleSaveStatus,
        bookBibleSaveError: state.bookBibleSaveStatus === 'saving'
          ? action.error
          : state.bookBibleSaveError,
        error: action.error,
      }
    }

    case 'SAVE_BOOK_BIBLE_OK_KEEP_WORKING': {
      if (state.mode !== 'saving') return state
      return {
        mode: 'working',
        draftIndex: state.draftIndex,
        baseRevision: action.newActiveRevision,
        editDraft: action.newOriginal,
        original: action.newOriginal,
        editingFields: state.editingFields,
        saveSeq: Math.max(state.saveSeq, action.saveSeq ?? state.saveSeq),
        restoredFromSidecar: false,
        synopsis: state.synopsis,
        bookBibleSaveStatus: 'saved',
        bookBibleSaveError: null,
        error: null,
      }
    }

    case 'SAVE_PARTIAL': {
      if (state.mode !== 'saving') return state
      return {
        mode: 'working',
        draftIndex: state.draftIndex,
        baseRevision: action.newActiveRevision,
        editDraft: action.newOriginal,
        original: action.newOriginal,
        editingFields: state.editingFields,
        saveSeq: state.saveSeq,
        restoredFromSidecar: false,
        synopsis: state.synopsis,
        bookBibleSaveStatus: 'saved',
        bookBibleSaveError: null,
        error: action.error,
      }
    }

    case 'SIDECAR_RESTORED': {
      return {
        mode: 'working',
        draftIndex: action.draftIndex,
        baseRevision: action.sidecar.baseRevision,
        editDraft: action.sidecar.content,
        original: action.original,
        editingFields: action.sidecar.dirtyFields,
        saveSeq: action.sidecar.saveSeq,
        restoredFromSidecar: true,
        synopsis: action.sidecar.synopsisLane
          ? {
              ...createSynopsisLane({
                text: action.sidecar.synopsisLane.checkpointText,
                version: action.sidecar.synopsisLane.checkpointVersion,
              }),
              workingText: action.sidecar.synopsisLane.workingText,
              generationOriginText: action.sidecar.synopsisLane.generationOriginText ?? null,
            }
          : createSynopsisLane(),
        bookBibleSaveStatus: 'idle',
        bookBibleSaveError: null,
        error: null,
      }
    }

    case 'SWITCH_REVISION': {
      if (state.mode === 'viewing') {
        return {
          ...state,
          activeRevision: action.activeRevision,
          original: action.original,
          error: null,
        }
      }
      return state
    }

    case 'CLEAR_ERROR': {
      if (state.mode === 'viewing') return { ...state, error: null }
      if (state.mode === 'working') return { ...state, error: null }
      return state
    }

    default:
      return state
  }
}
