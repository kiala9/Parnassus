/**
 * Behavioral cancel-identity tests for the side-effect-free run registry.
 * Also keeps renderer runId cancel regression (OracleCard).
 */
import { describe, expect, it, beforeEach } from 'vitest'
import {
  abortOracleRun,
  activeOracleRunCount,
  registerOracleRun,
  unregisterOracleRun,
  __resetOracleRunRegistryForTests,
} from './oracle-run-registry'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

describe('Oracle cancel identity (#98946 A / #99756)', () => {
  beforeEach(() => {
    __resetOracleRunRegistryForTests()
  })

  it('abort one registered run without touching another', () => {
    const a = new AbortController()
    const b = new AbortController()
    registerOracleRun('run-a', a)
    registerOracleRun('run-b', b)
    expect(activeOracleRunCount()).toBe(2)

    expect(abortOracleRun('run-a')).toBe(true)
    expect(a.signal.aborted).toBe(true)
    expect(b.signal.aborted).toBe(false)

    expect(abortOracleRun('unknown')).toBe(false)
    expect(b.signal.aborted).toBe(false)

    unregisterOracleRun('run-a')
    unregisterOracleRun('run-b')
    expect(activeOracleRunCount()).toBe(0)
    expect(abortOracleRun('run-a')).toBe(false)
  })

  it('oracle-service re-exports registry (no duplicate Map)', () => {
    const service = readFileSync(join(process.cwd(), 'main/oracle/oracle-service.ts'), 'utf-8')
    expect(service).toMatch(/from '\.\/oracle-run-registry'/)
    expect(service).toMatch(/export \{[\s\S]*abortOracleRun/)
    expect(service).not.toMatch(/activeRuns = new Map/)
  })

  it('running segment publish includes runId before await in run-in-session', () => {
    const h = readFileSync(join(process.cwd(), 'main/ipc/oracle-handlers.ts'), 'utf-8')
    const start = h.indexOf("oracle:run-in-session")
    expect(start).toBeGreaterThan(0)
    const section = h.slice(start, start + 8000)
    expect(section).toMatch(/runId/)
    expect(section).toMatch(/state: 'running'/)
    const idxRun = section.indexOf("state: 'running'")
    const idxAwait = section.indexOf('await getSharedOracleRunner().run')
    expect(idxRun).toBeGreaterThan(0)
    expect(idxAwait).toBeGreaterThan(idxRun)
  })
})
