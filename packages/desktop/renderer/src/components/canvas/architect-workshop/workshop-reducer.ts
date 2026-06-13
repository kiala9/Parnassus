import type { BookBibleDraftEditableContent } from '../../../../../shared/ipc-contract'

export type EditableField = keyof BookBibleDraftEditableContent

export type WorkshopState =
  | { mode: 'idle'; error: null }
  | { mode: 'idle-error'; error: string }
  | { mode: 'bootstrapping' }
  | { mode: 'viewing'; activeIndex: number; error: string | null }
  | { mode: 'editing'; activeIndex: number;
      editingFields: readonly EditableField[];
      editDraft: BookBibleDraftEditableContent }
  | { mode: 'running';
      submode: 'retry' | 'reaudit' | 'saveEdit' | 'setFinal';
      activeIndex: number;
      label: string;
      editDraft: BookBibleDraftEditableContent | null }
  | { mode: 'resuming'; activeIndex: number }

export type WorkshopAction =
  | { type: 'DRAFTS_LOADED'; finalIndex: number | null; newestIndex: number | null }
  | { type: 'BOOTSTRAP_OK'; draftIndex: number }
  | { type: 'BOOTSTRAP_FAIL'; error: string }
  | { type: 'RETRY_BOOTSTRAP' }
  | { type: 'SELECT_DRAFT'; index: number }
  | { type: 'START_EDIT'; field: EditableField; editDraft: BookBibleDraftEditableContent }
  | { type: 'TOGGLE_FIELD'; field: EditableField }
  | { type: 'UPDATE_EDIT_FIELD'; field: EditableField; value: string }
  | { type: 'CANCEL_EDIT' }
  | { type: 'START_RUN'; submode: 'retry' | 'reaudit' | 'saveEdit' | 'setFinal'; label: string;
      editDraft?: BookBibleDraftEditableContent | null }
  | { type: 'BACKEND_RUN_ENDED' }
  | { type: 'RUN_OK'; newActiveIndex?: number }
  | { type: 'RUN_FAIL'; error: string }
  | { type: 'RUN_CANCELLED' }
  | { type: 'CLEAR_ERROR' }
  | { type: 'RESUME_ARCHITECT'; draftIndex: number }
  | { type: 'SECTION_COMPLETED'; field: EditableField }
  | { type: 'DISCARD_GENERATING' }
  | { type: 'RESUME_OK'; draftIndex: number }
  | { type: 'RESUME_FAIL'; error: string }

export const initialState: WorkshopState = { mode: 'idle', error: null }

export function workshopReducer(state: WorkshopState, action: WorkshopAction): WorkshopState {
  switch (action.type) {
    case 'DRAFTS_LOADED': {
      if (state.mode !== 'idle') return state
      if (action.newestIndex === null) {
        return { mode: 'bootstrapping' }
      }
      return {
        mode: 'viewing',
        activeIndex: action.finalIndex ?? action.newestIndex,
        error: null,
      }
    }

    case 'BOOTSTRAP_OK':
      if (state.mode !== 'bootstrapping') return state
      return { mode: 'viewing', activeIndex: action.draftIndex, error: null }

    case 'BOOTSTRAP_FAIL':
      if (state.mode !== 'bootstrapping') return state
      return { mode: 'idle-error', error: action.error }

    case 'RETRY_BOOTSTRAP':
      if (state.mode !== 'idle-error') return state
      return { mode: 'bootstrapping' }

    case 'SELECT_DRAFT': {
      switch (state.mode) {
        case 'viewing':
          return { ...state, activeIndex: action.index }
        case 'running':
          return { ...state, activeIndex: action.index }
        case 'editing':
          return { mode: 'viewing', activeIndex: action.index, error: null }
        case 'resuming':
          return state
        default:
          return state
      }
    }

    case 'START_EDIT':
      if (state.mode !== 'viewing') return state
      return {
        mode: 'editing',
        activeIndex: state.activeIndex,
        editingFields: [action.field],
        editDraft: action.editDraft,
      }

    case 'TOGGLE_FIELD': {
      if (state.mode !== 'editing') return state
      const has = state.editingFields.includes(action.field)
      const next = has
        ? state.editingFields.filter((f) => f !== action.field)
        : [...state.editingFields, action.field]
      if (next.length === 0) {
        return { mode: 'viewing', activeIndex: state.activeIndex, error: null }
      }
      return { ...state, editingFields: next }
    }

    case 'UPDATE_EDIT_FIELD':
      if (state.mode !== 'editing') return state
      return {
        ...state,
        editDraft: { ...state.editDraft, [action.field]: action.value },
      }

    case 'CANCEL_EDIT':
      if (state.mode !== 'editing') return state
      return { mode: 'viewing', activeIndex: state.activeIndex, error: null }

    case 'START_RUN': {
      if (state.mode === 'viewing') {
        if (action.submode === 'saveEdit') return state
        return {
          mode: 'running',
          submode: action.submode,
          activeIndex: state.activeIndex,
          label: action.label,
          editDraft: null,
        }
      }
      if (state.mode === 'editing') {
        if (action.submode !== 'saveEdit') return state
        return {
          mode: 'running',
          submode: 'saveEdit',
          activeIndex: state.activeIndex,
          label: action.label,
          editDraft: action.editDraft ?? state.editDraft,
        }
      }
      return state
    }

    case 'BACKEND_RUN_ENDED':
      if (state.mode !== 'running') return state
      return { mode: 'viewing', activeIndex: state.activeIndex, error: null }

    case 'RUN_OK':
      if (state.mode === 'running') {
        return {
          mode: 'viewing',
          activeIndex: action.newActiveIndex ?? state.activeIndex,
          error: null,
        }
      }
      if (state.mode === 'viewing' && action.newActiveIndex !== undefined) {
        return { ...state, activeIndex: action.newActiveIndex, error: null }
      }
      return state

    case 'RUN_FAIL':
      if (state.mode === 'running') {
        return { mode: 'viewing', activeIndex: state.activeIndex, error: action.error }
      }
      if (state.mode === 'viewing') {
        return { ...state, error: action.error }
      }
      return state

    case 'RUN_CANCELLED':
      if (state.mode !== 'running') return state
      return {
        mode: 'viewing',
        activeIndex: state.activeIndex,
        error: null,
      }

    case 'CLEAR_ERROR':
      if (state.mode === 'viewing') {
        return { ...state, error: null }
      }
      return state

    case 'RESUME_ARCHITECT':
      if (state.mode !== 'viewing') return state
      return { mode: 'resuming', activeIndex: action.draftIndex }

    case 'RESUME_OK':
      if (state.mode !== 'resuming') return state
      return { mode: 'viewing', activeIndex: action.draftIndex, error: null }

    case 'RESUME_FAIL':
      if (state.mode !== 'resuming') return state
      return { mode: 'viewing', activeIndex: state.activeIndex, error: action.error }

    case 'SECTION_COMPLETED':
      return state  // UI updates via event subscription, not reducer

    case 'DISCARD_GENERATING':
      if (state.mode !== 'viewing') return state
      return state  // draft list refresh happens via event:bookbible-draft-deleted

    default:
      return state
  }
}
