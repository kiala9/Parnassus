import { describe, it, expect } from 'vitest'
import { shouldResetOnDismiss } from './dismiss-policy'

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
