import type { Beat } from '@muses/writing-contracts'
import type { IpcResponse } from '../../../../../shared/ipc-contract.js'

export type WorkshopView = 'timeline' | 'kanban'

/** The `stale-base` branch of the generate-plan response, carried in the
 * panel's per-node generate state so the "用这份 / 重抽" conflict UI
 * survives a panel close + reopen. */
export type GeneratePlanStaleBase = Extract<
  IpcResponse['outline:generate-plan'],
  { outcome: 'stale-base' }
>

/** Per-node generate-plan lifecycle, lifted out of ChapterPanel.useState
 * so an in-flight generation (busy spinner) and its result/conflict are
 * not lost when the chapter panel unmounts (unpin) and remounts. */
export interface GenNodeState {
  readonly busy: boolean
  readonly error: string | null
  readonly staleBase: GeneratePlanStaleBase | null
}

export interface WorkshopState {
  readonly view: WorkshopView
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
  /**
   * Per-node generate-plan state (busy / error / stale-base conflict).
   * Keyed by nodeId and owned by the reducer — same rationale as
   * editBuffers — so closing the chapter panel mid-generation and
   * reopening it shows the live spinner / result instead of a reset.
   */
  readonly genByNode: ReadonlyMap<string, GenNodeState>
  readonly error: { readonly type: 'load' | 'conflict' | 'save'; readonly message: string } | null
}

export type WorkshopAction =
  | { type: 'SET_VIEW'; view: WorkshopView }
  | { type: 'PIN_NODE'; nodeId: string }
  | { type: 'UNPIN' }
  | { type: 'SET_EDITING'; nodeId: string | null }
  | { type: 'MARK_DIRTY'; nodeId: string }
  | { type: 'CLEAR_DIRTY'; nodeId: string }
  | { type: 'CLEAR_ALL_DIRTY' }
  | { type: 'SET_EDIT_BUFFER'; nodeId: string; beats: readonly Beat[] }
  | { type: 'SET_ERROR'; error: WorkshopState['error'] }
  | { type: 'CLEAR_ERROR' }
  | { type: 'GEN_START'; nodeId: string }
  | { type: 'GEN_RESULT'; nodeId: string; error?: string | null; staleBase?: GeneratePlanStaleBase | null }
  | { type: 'GEN_CLEAR'; nodeId: string }

export const INITIAL_STATE: WorkshopState = {
  view: 'timeline',
  pinnedNodeId: null,
  editingNodeId: null,
  dirtyNodeIds: new Set(),
  editBuffers: new Map(),
  genByNode: new Map(),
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
    case 'GEN_START': {
      const next = new Map(state.genByNode)
      next.set(action.nodeId, { busy: true, error: null, staleBase: null })
      return { ...state, genByNode: next }
    }
    case 'GEN_RESULT': {
      const next = new Map(state.genByNode)
      next.set(action.nodeId, {
        busy: false,
        error: action.error ?? null,
        staleBase: action.staleBase ?? null,
      })
      return { ...state, genByNode: next }
    }
    case 'GEN_CLEAR': {
      const next = new Map(state.genByNode)
      next.delete(action.nodeId)
      return { ...state, genByNode: next }
    }
    default:
      return state
  }
}
