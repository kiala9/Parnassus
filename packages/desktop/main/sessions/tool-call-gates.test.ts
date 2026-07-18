import { describe, expect, it, beforeEach } from 'vitest'
import {
  __resetToolCallGatesForTests,
  hasToolCallGate,
  registerToolCallGate,
  resolveToolCallGate,
  waitForToolCallConsent,
} from './tool-call-gates'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

describe('tool-call-gates', () => {
  beforeEach(() => {
    __resetToolCallGatesForTests()
  })

  it('register before resolve supports synchronous approve', () => {
    let decided: string | undefined
    registerToolCallGate('tc-sync', (d) => {
      decided = d.decision
    })
    expect(hasToolCallGate('tc-sync')).toBe(true)
    // Synchronous approve immediately after register (before any await).
    expect(resolveToolCallGate('tc-sync', { decision: 'approve' })).toBe(true)
    expect(decided).toBe('approve')
    expect(hasToolCallGate('tc-sync')).toBe(false)
  })

  it('unknown/stale toolCallId resolution fails', () => {
    expect(resolveToolCallGate('never-registered', { decision: 'approve' })).toBe(false)
    registerToolCallGate('once', () => {})
    expect(resolveToolCallGate('once', { decision: 'decline' })).toBe(true)
    // second resolve is stale
    expect(resolveToolCallGate('once', { decision: 'approve' })).toBe(false)
  })

  it('waitForToolCallConsent must be awaited — Promise has no .decision (#98735)', async () => {
    const p = waitForToolCallConsent('tc-await')
    // Bug shape: reading .decision on the Promise is always undefined
    expect((p as unknown as { decision?: string }).decision).toBeUndefined()
    resolveToolCallGate('tc-await', { decision: 'approve' })
    const decision = await p
    expect(decision.decision).toBe('approve')
  })

  it('oracle-handlers production source awaits consent gate', () => {
    const src = readFileSync(join(process.cwd(), 'main/ipc/oracle-handlers.ts'), 'utf-8')
    expect(src).toMatch(/await decisionPromise|await waitForToolCallConsent/)
    // Forbidden bug shape: bare Promise then decision.decision without await
    expect(src).not.toMatch(/const decision = new Promise[\s\S]{0,200}?if \(decision\.decision/)
  })
})
