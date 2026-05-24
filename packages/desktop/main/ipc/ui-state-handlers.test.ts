import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UiStateStore } from '../sessions/ui-state-store'
import { UiStateHandlers } from './ui-state-handlers'

describe('UiStateHandlers', () => {
  let tmp: string
  let store: UiStateStore
  let bookManager: { getCurrent: () => { summary: { path: string; bookId: string } } | null }
  let handlers: UiStateHandlers

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-ui-handlers-test-'))
    store = new UiStateStore({ scratchPath: join(tmp, 'scratch-ui-state.json') })
    bookManager = { getCurrent: () => null }
    handlers = new UiStateHandlers({ store, bookManager: bookManager as never })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('read scratch returns empty when no file', async () => {
    const state = await handlers.read({ scope: { kind: 'scratch' } })
    expect(state).toEqual({ openTabs: [], activeTabId: null })
  })

  it('read book errors if no active book', async () => {
    await expect(
      handlers.read({ scope: { kind: 'book', bookId: 'b1' } }),
    ).rejects.toThrow(/no active book/i)
  })

  it('write + read round-trips scratch', async () => {
    await handlers.write({
      scope: { kind: 'scratch' },
      state: { openTabs: ['s1', 's2'], activeTabId: 's1' },
    })
    const state = await handlers.read({ scope: { kind: 'scratch' } })
    expect(state).toEqual({ openTabs: ['s1', 's2'], activeTabId: 's1' })
  })

  it('write + read round-trips book', async () => {
    const bookRoot = join(tmp, 'b')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    bookManager.getCurrent = () => ({ summary: { path: bookRoot, bookId: 'b1' } })
    await handlers.write({
      scope: { kind: 'book', bookId: 'b1' },
      state: { openTabs: ['s9'], activeTabId: 's9' },
    })
    const state = await handlers.read({ scope: { kind: 'book', bookId: 'b1' } })
    expect(state).toEqual({ openTabs: ['s9'], activeTabId: 's9' })
  })
})
