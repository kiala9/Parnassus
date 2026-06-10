import { describe, it, expect } from 'vitest'
import { shouldClearGateDraftOnRunEnd, shouldResetOnDismiss } from './dismiss-policy'

describe('shouldResetOnDismiss', () => {
  it('preserves a still-parked / in-flight run (no reset)', () => {
    expect(shouldResetOnDismiss('awaiting-revise-decision')).toBe(false)
    expect(shouldResetOnDismiss('running')).toBe(false)
    expect(shouldResetOnDismiss('aborting')).toBe(false)
  })

  it('clears a terminal / idle run (reset, so notifications can show)', () => {
    expect(shouldResetOnDismiss('completed')).toBe(true)
    expect(shouldResetOnDismiss('aborted')).toBe(true)
    expect(shouldResetOnDismiss('errored')).toBe(true)
    expect(shouldResetOnDismiss('staged')).toBe(true)
    expect(shouldResetOnDismiss('idle')).toBe(true)
  })
})

describe('shouldClearGateDraftOnRunEnd', () => {
  it('clears for terminal ends (completed / aborted / errored)', () => {
    expect(shouldClearGateDraftOnRunEnd('completed')).toBe(true)
    expect(shouldClearGateDraftOnRunEnd('aborted')).toBe(true)
    expect(shouldClearGateDraftOnRunEnd('errored')).toBe(true)
  })

  it('keeps the draft for staged runs (recoverable via takeover)', () => {
    expect(shouldClearGateDraftOnRunEnd('staged')).toBe(false)
  })
})
