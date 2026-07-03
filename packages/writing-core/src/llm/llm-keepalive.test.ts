import { describe, expect, it } from 'vitest'
import { Agent } from 'undici'
import {
  currentGlobalDispatcher,
  installLlmKeepAliveDispatcher,
} from './llm-keepalive.js'

describe('installLlmKeepAliveDispatcher', () => {
  it('installs a keep-alive Agent as the global dispatcher on first call', () => {
    const before = currentGlobalDispatcher()
    expect(installLlmKeepAliveDispatcher()).toBe(true)
    const after = currentGlobalDispatcher()
    expect(after).not.toBe(before)
    expect(after).toBeInstanceOf(Agent)
  })

  it('is idempotent: repeat calls do not replace the dispatcher', () => {
    installLlmKeepAliveDispatcher()
    const first = currentGlobalDispatcher()
    expect(installLlmKeepAliveDispatcher()).toBe(false)
    expect(currentGlobalDispatcher()).toBe(first)
  })

  it('also exposes the Agent through the legacy .1 symbol Node built-in fetch reads', () => {
    installLlmKeepAliveDispatcher()
    const legacy = (globalThis as Record<symbol, unknown>)[
      Symbol.for('undici.globalDispatcher.1')
    ]
    expect(legacy).toBeDefined()
    expect(typeof (legacy as { dispatch?: unknown }).dispatch).toBe('function')
  })
})
