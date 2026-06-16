export type WorkshopView = 'timeline' | 'kanban'
export type WorkshopMode = 'browse' | 'edit'

export interface WorkshopState {
  readonly view: WorkshopView
  readonly mode: WorkshopMode
  readonly pinnedNodeId: string | null
  readonly editingNodeId: string | null
  readonly dirtyNodeIds: ReadonlySet<string>
  readonly error: { readonly type: 'load' | 'conflict' | 'save'; readonly message: string } | null
}

export type WorkshopAction =
  | { type: 'SET_VIEW'; view: WorkshopView }
  | { type: 'SET_MODE'; mode: WorkshopMode }
  | { type: 'PIN_NODE'; nodeId: string }
  | { type: 'UNPIN' }
  | { type: 'SET_EDITING'; nodeId: string | null }
  | { type: 'MARK_DIRTY'; nodeId: string }
  | { type: 'CLEAR_DIRTY'; nodeId: string }
  | { type: 'SET_ERROR'; error: WorkshopState['error'] }
  | { type: 'CLEAR_ERROR' }

export const INITIAL_STATE: WorkshopState = {
  view: 'timeline',
  mode: 'browse',
  pinnedNodeId: null,
  editingNodeId: null,
  dirtyNodeIds: new Set(),
  error: null,
}

export function workshopReducer(state: WorkshopState, action: WorkshopAction): WorkshopState {
  switch (action.type) {
    case 'SET_VIEW':
      return { ...state, view: action.view }
    case 'SET_MODE':
      return { ...state, mode: action.mode }
    case 'PIN_NODE':
      return { ...state, pinnedNodeId: action.nodeId }
    case 'UNPIN':
      return { ...state, pinnedNodeId: null, editingNodeId: null }
    case 'SET_EDITING':
      return { ...state, editingNodeId: action.nodeId }
    case 'MARK_DIRTY': {
      const next = new Set(state.dirtyNodeIds)
      next.add(action.nodeId)
      return { ...state, dirtyNodeIds: next }
    }
    case 'CLEAR_DIRTY': {
      const next = new Set(state.dirtyNodeIds)
      next.delete(action.nodeId)
      return { ...state, dirtyNodeIds: next }
    }
    case 'SET_ERROR':
      return { ...state, error: action.error }
    case 'CLEAR_ERROR':
      return { ...state, error: null }
    default:
      return state
  }
}
