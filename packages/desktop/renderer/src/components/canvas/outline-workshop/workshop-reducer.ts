import type { Beat } from '@muses/writing-contracts'

export type WorkshopView = 'timeline' | 'kanban'
export type WorkshopMode = 'browse' | 'edit'

export interface WorkshopState {
  readonly view: WorkshopView
  readonly mode: WorkshopMode
  readonly pinnedNodeId: string | null
  readonly editingNodeId: string | null
  readonly dirtyNodeIds: ReadonlySet<string>
  /**
   * Per-node beat buffers for nodes currently being edited. Co-owned
   * with dirtyNodeIds so a single CLEAR_DIRTY / CLEAR_ALL_DIRTY action
   * drops both atomically — previously the buffer lived in
   * ChapterPanel.useState and the dirty set lived here, which let the
   * close, backdrop, and accepted-discard paths leave the two halves
   * inconsistent (orphaned dirty, orphaned buffer, stale prompt).
   */
  readonly editBuffers: ReadonlyMap<string, readonly Beat[]>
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
  | { type: 'CLEAR_ALL_DIRTY' }
  | { type: 'SET_EDIT_BUFFER'; nodeId: string; beats: readonly Beat[] }
  | { type: 'SET_ERROR'; error: WorkshopState['error'] }
  | { type: 'CLEAR_ERROR' }

export const INITIAL_STATE: WorkshopState = {
  view: 'timeline',
  mode: 'browse',
  pinnedNodeId: null,
  editingNodeId: null,
  dirtyNodeIds: new Set(),
  editBuffers: new Map(),
  error: null,
}

function removeBufferAndDirty(
  state: WorkshopState,
  nodeId: string,
): WorkshopState {
  const nextDirty = new Set(state.dirtyNodeIds)
  nextDirty.delete(nodeId)
  const nextBuffers = new Map(state.editBuffers)
  nextBuffers.delete(nodeId)
  return { ...state, dirtyNodeIds: nextDirty, editBuffers: nextBuffers }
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
    case 'CLEAR_DIRTY':
      // Drops the matching edit buffer too, so callers don't have to
      // remember to fire two actions and risk orphaning one half.
      return removeBufferAndDirty(state, action.nodeId)
    case 'CLEAR_ALL_DIRTY':
      return { ...state, dirtyNodeIds: new Set(), editBuffers: new Map() }
    case 'SET_EDIT_BUFFER': {
      const nextDirty = new Set(state.dirtyNodeIds)
      nextDirty.add(action.nodeId)
      const nextBuffers = new Map(state.editBuffers)
      nextBuffers.set(action.nodeId, action.beats)
      return { ...state, dirtyNodeIds: nextDirty, editBuffers: nextBuffers }
    }
    case 'SET_ERROR':
      return { ...state, error: action.error }
    case 'CLEAR_ERROR':
      return { ...state, error: null }
    default:
      return state
  }
}
