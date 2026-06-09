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
})
