import type {
  BookBibleDraftEditableContent,
  EditableField as LegacyEditableField,
  WorkingSidecar,
} from '../../../../../shared/ipc-contract'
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
    }
  | { type: 'TOGGLE_FIELD'; field: DraftEditableField }
  | { type: 'UPDATE_FIELD'; field: WorkshopTextSectionId; value: string }
  | { type: 'UPDATE_CODEX_ENTRIES'; entries: unknown }
  | { type: 'RESERVE_SAVE_SEQ'; saveSeq: number }
  | { type: 'APPLY_AI_REVISION'; field: WorkshopTextSectionId; value: string; saveSeq: number }
  /** Semantic reviser accept for V2 codexEntries — never via APPLY_AI_REVISION. */
  | { type: 'APPLY_AI_CODEX_REVISION'; entries: unknown; saveSeq: number }
  | { type: 'CANCEL_EDIT' }
  | { type: 'START_COMMIT'; label?: string }
  | { type: 'START_FORK'; label: string }
  | { type: 'SAVE_OK'; newActiveRevision: number; newOriginal: BookBibleDraftEditableContent }
  | { type: 'SAVE_FAIL'; error: string }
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
        computeDirtyFields(state.editDraft, state.original).length === 0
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

    case 'RESERVE_SAVE_SEQ': {
      if (state.mode !== 'working') return state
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
