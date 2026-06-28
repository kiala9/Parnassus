import { describe, expect, it } from 'vitest'
import {
  workshopReducer,
  INITIAL_STATE,
  type WorkshopState,
} from './workshop-reducer.js'
import type { Beat } from '@muses/writing-contracts'

function makeBeat(id: string, text: string): Beat {
  return {
    id,
    kind: 'custom',
    text,
    codexLinkIds: [],
    provenance: { source: 'human' },
  } as Beat
}

function withDirty(state: WorkshopState, ...nodeIds: string[]): WorkshopState {
  return nodeIds.reduce(
    (acc, nodeId) => workshopReducer(acc, { type: 'MARK_DIRTY', nodeId }),
    state,
  )
}

function withBuffer(
  state: WorkshopState,
  nodeId: string,
  beats: readonly Beat[],
): WorkshopState {
  return workshopReducer(state, { type: 'SET_EDIT_BUFFER', nodeId, beats })
}

describe('workshopReducer — reducer-owned edit buffers', () => {
  it('SET_EDIT_BUFFER stores beats and implicitly marks the node dirty', () => {
    const beats = [makeBeat('b1', 'one')]
    const next = withBuffer(INITIAL_STATE, 'ch-1', beats)
    expect(next.editBuffers.get('ch-1')).toEqual(beats)
    expect(next.dirtyNodeIds.has('ch-1')).toBe(true)
  })

  it('CLEAR_DIRTY drops dirty AND the matching edit buffer atomically', () => {
    const seeded = withBuffer(INITIAL_STATE, 'ch-1', [makeBeat('b1', 'edited')])
    const cleared = workshopReducer(seeded, { type: 'CLEAR_DIRTY', nodeId: 'ch-1' })
    expect(cleared.dirtyNodeIds.has('ch-1')).toBe(false)
    expect(cleared.editBuffers.has('ch-1')).toBe(false)
  })

  it('CLEAR_ALL_DIRTY wipes every buffer + dirty marker in one shot', () => {
    let s = withBuffer(INITIAL_STATE, 'ch-1', [makeBeat('a', 'A')])
    s = withBuffer(s, 'ch-2', [makeBeat('b', 'B')])
    s = withDirty(s, 'ch-3')
    expect(s.dirtyNodeIds.size).toBe(3)
    expect(s.editBuffers.size).toBe(2)
    const cleared = workshopReducer(s, { type: 'CLEAR_ALL_DIRTY' })
    expect(cleared.dirtyNodeIds.size).toBe(0)
    expect(cleared.editBuffers.size).toBe(0)
  })

  it('CLEAR_DIRTY for one node does not touch another node’s buffer', () => {
    let s = withBuffer(INITIAL_STATE, 'ch-1', [makeBeat('a', 'A')])
    s = withBuffer(s, 'ch-2', [makeBeat('b', 'B')])
    const cleared = workshopReducer(s, { type: 'CLEAR_DIRTY', nodeId: 'ch-1' })
    expect(cleared.editBuffers.has('ch-1')).toBe(false)
    expect(cleared.editBuffers.has('ch-2')).toBe(true)
    expect(cleared.dirtyNodeIds.has('ch-2')).toBe(true)
  })

  it('MARK_DIRTY without a buffer keeps the buffer map empty', () => {
    // Backwards-compatible path used by tests that only want to seed
    // the dirty marker; should not synthesise a phantom buffer.
    const next = workshopReducer(INITIAL_STATE, { type: 'MARK_DIRTY', nodeId: 'ch-1' })
    expect(next.dirtyNodeIds.has('ch-1')).toBe(true)
    expect(next.editBuffers.has('ch-1')).toBe(false)
  })
})

describe('workshopReducer — per-node generate-plan state (keep-alive)', () => {
  const stale = { outcome: 'stale-base' as const, plan: {} as never, currentVersion: 9 }

  it('GEN_START marks the node busy with cleared error/staleBase', () => {
    const next = workshopReducer(INITIAL_STATE, { type: 'GEN_START', nodeId: 'ch-1' })
    expect(next.genByNode.get('ch-1')).toEqual({ busy: true, error: null, staleBase: null })
  })

  it('GEN_RESULT clears busy and records the error', () => {
    let s = workshopReducer(INITIAL_STATE, { type: 'GEN_START', nodeId: 'ch-1' })
    s = workshopReducer(s, { type: 'GEN_RESULT', nodeId: 'ch-1', error: '生成失败' })
    expect(s.genByNode.get('ch-1')).toEqual({ busy: false, error: '生成失败', staleBase: null })
  })

  it('GEN_RESULT records staleBase and leaves a sibling node untouched', () => {
    let s = workshopReducer(INITIAL_STATE, { type: 'GEN_START', nodeId: 'ch-1' })
    s = workshopReducer(s, { type: 'GEN_START', nodeId: 'ch-2' })
    s = workshopReducer(s, { type: 'GEN_RESULT', nodeId: 'ch-1', staleBase: stale })
    expect(s.genByNode.get('ch-1')).toEqual({ busy: false, error: null, staleBase: stale })
    expect(s.genByNode.get('ch-2')?.busy).toBe(true)
  })

  it('GEN_CLEAR removes the node entry', () => {
    let s = workshopReducer(INITIAL_STATE, { type: 'GEN_START', nodeId: 'ch-1' })
    s = workshopReducer(s, { type: 'GEN_CLEAR', nodeId: 'ch-1' })
    expect(s.genByNode.has('ch-1')).toBe(false)
  })
})
