import { describe, it, expect } from 'vitest'
import { capsuleState } from './capsule-state'

describe('capsuleState', () => {
  const base = { live: true, isLastStage: true, settled: false, running: true, hasText: false, activity: 'online' as const }

  it('is thinking+online for a live tail stage streaming reasoning with no text yet', () => {
    expect(capsuleState({ ...base })).toEqual({ kind: 'thinking', activity: 'online' })
  })

  it('is thinking+idle when the reasoning stream has stalled', () => {
    expect(capsuleState({ ...base, activity: 'idle' })).toEqual({ kind: 'thinking', activity: 'idle' })
  })

  it('is outputting+online once text starts streaming', () => {
    expect(capsuleState({ ...base, hasText: true })).toEqual({ kind: 'outputting', activity: 'online' })
  })

  it('is outputting+idle when the text stream pauses', () => {
    expect(capsuleState({ ...base, hasText: true, activity: 'idle' })).toEqual({
      kind: 'outputting',
      activity: 'idle',
    })
  })

  it('is done when the stage is settled (e.g. audit report landed) even while still the tail', () => {
    expect(capsuleState({ ...base, settled: true, hasText: true })).toEqual({ kind: 'done' })
  })

  it('is done when the stage has exited (running=false) — e.g. continuity audit returned', () => {
    expect(capsuleState({ ...base, running: false })).toEqual({ kind: 'done' })
  })

  it('is done when a later stage has started (not the last stage)', () => {
    expect(capsuleState({ ...base, isLastStage: false })).toEqual({ kind: 'done' })
  })

  it('is done in replay (not live), regardless of activity', () => {
    expect(capsuleState({ ...base, live: false })).toEqual({ kind: 'done' })
  })

  // The common auditor streams concurrently with the continuity sidecar, which
  // becomes the visual tail (a later stage in the array). A self-settling stage
  // must stay active until its OWN report lands — losing the tail to a
  // concurrent sibling is NOT "done", or the auditor flips to 已完成 while its
  // own 思考 count is still climbing.
  it('keeps a self-settling stage active while unsettled, even after a concurrent sidecar took the tail', () => {
    expect(capsuleState({ ...base, isLastStage: false, awaitsSettle: true })).toEqual({
      kind: 'thinking',
      activity: 'online',
    })
  })

  it('is outputting for a self-settling stage that lost the tail but is streaming text', () => {
    expect(
      capsuleState({ ...base, isLastStage: false, awaitsSettle: true, hasText: true }),
    ).toEqual({ kind: 'outputting', activity: 'online' })
  })

  it('marks a self-settling stage done once its report lands (settled), tail or not', () => {
    expect(
      capsuleState({ ...base, isLastStage: false, awaitsSettle: true, settled: true }),
    ).toEqual({ kind: 'done' })
  })
})
