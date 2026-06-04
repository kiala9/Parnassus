import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UiStateStore } from './ui-state-store'
import { EMPTY_UI_STATE, UiState } from '../../shared/session'

describe('UiStateStore', () => {
  let tmp: string
  let store: UiStateStore

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-uistate-test-'))
    store = new UiStateStore({ scratchPath: join(tmp, 'scratch-ui-state.json') })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('read of nonexistent scratch file returns EMPTY_UI_STATE', () => {
    expect(store.read({ kind: 'scratch' })).toEqual(EMPTY_UI_STATE)
  })

  it('read of nonexistent book file returns EMPTY_UI_STATE', () => {
    const bookRoot = join(tmp, 'bookA')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    expect(store.read({ kind: 'book', bookRoot })).toEqual(EMPTY_UI_STATE)
  })

  it('write + read round-trips scratch ui-state', () => {
    const state = { openTabs: ['session-a', 'session-b'], activeTabId: 'session-b' }
    store.write({ kind: 'scratch' }, state)
    expect(store.read({ kind: 'scratch' })).toEqual(state)
  })

  it('persists editorTabs slice round-trip', () => {
    const path = join(tmp, 'scratch-ui-state.json')
    const store = new UiStateStore({ scratchPath: path })
    const state: UiState = {
      openTabs: ['s1'],
      activeTabId: 's1',
      editorTabs: {
        openFiles: [
          { id: 'tab_abc', relPath: '.swarm/chapters/0001/text.md', title: '第 0001 章 · 腰牌与晨雾' },
          { id: 'tab_def', relPath: '.swarm/chapters/0001/truth.json' },
        ],
        activeFileId: 'tab_abc',
      },
    }
    store.write({ kind: 'scratch' }, state)
    const got = store.read({ kind: 'scratch' })
    expect(got.editorTabs).toEqual(state.editorTabs)
  })

  it('loads legacy ui-state.json without editorTabs as undefined', () => {
    const path = join(tmp, 'scratch-ui-state.json')
    writeFileSync(path, JSON.stringify({ openTabs: ['s1'], activeTabId: 's1' }), 'utf8')
    const store = new UiStateStore({ scratchPath: path })
    const got = store.read({ kind: 'scratch' })
    expect(got.openTabs).toEqual(['s1'])
    expect(got.activeTabId).toBe('s1')
    expect(got.editorTabs).toBeUndefined()
  })

  it('write + read round-trips book ui-state under <bookRoot>/.swarm/ui-state.json', () => {
    const bookRoot = join(tmp, 'bookB')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    const state = { openTabs: ['session-x'], activeTabId: 'session-x' }
    store.write({ kind: 'book', bookRoot }, state)
    expect(store.read({ kind: 'book', bookRoot })).toEqual(state)
    expect(existsSync(join(bookRoot, '.swarm', 'ui-state.json'))).toBe(true)
  })

  it('write to one scope does not affect the other', () => {
    const bookRoot = join(tmp, 'bookC')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    store.write({ kind: 'scratch' }, { openTabs: ['s1'], activeTabId: 's1' })
    store.write({ kind: 'book', bookRoot }, { openTabs: ['s2'], activeTabId: 's2' })
    expect(store.read({ kind: 'scratch' }).openTabs).toEqual(['s1'])
    expect(store.read({ kind: 'book', bookRoot }).openTabs).toEqual(['s2'])
  })

  it('returns EMPTY_UI_STATE for corrupted file (does not throw)', () => {
    const bookRoot = join(tmp, 'bookD')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    const path = join(bookRoot, '.swarm', 'ui-state.json')
    writeFileSync(path, '{not valid json')
    expect(store.read({ kind: 'book', bookRoot })).toEqual(EMPTY_UI_STATE)
  })

  it('write with partial patch preserves untouched slices', () => {
    const path = join(tmp, 'scratch-ui-state.json')
    const store = new UiStateStore({ scratchPath: path })
    store.write({ kind: 'scratch' }, {
      openTabs: ['s1'],
      activeTabId: 's1',
      editorTabs: { openFiles: [{ id: 't1', relPath: 'a.md' }], activeFileId: 't1' },
    })
    // Caller updates only editorTabs
    store.write({ kind: 'scratch' }, {
      editorTabs: { openFiles: [{ id: 't2', relPath: 'b.md' }], activeFileId: 't2' },
    })
    const got = store.read({ kind: 'scratch' })
    expect(got.openTabs).toEqual(['s1'])
    expect(got.activeTabId).toBe('s1')
    expect(got.editorTabs?.openFiles).toEqual([{ id: 't2', relPath: 'b.md' }])
  })

  it('write with partial patch preserves editorTabs when caller only writes openTabs (the B2 bug fix)', () => {
    const path = join(tmp, 'scratch-ui-state.json')
    const store = new UiStateStore({ scratchPath: path })
    store.write({ kind: 'scratch' }, {
      openTabs: ['s1'],
      activeTabId: 's1',
      editorTabs: { openFiles: [{ id: 't1', relPath: 'a.md' }], activeFileId: 't1' },
    })
    // Simulates useTabs writing - no editorTabs
    store.write({ kind: 'scratch' }, { openTabs: ['s1', 's2'], activeTabId: 's2' })
    const got = store.read({ kind: 'scratch' })
    expect(got.openTabs).toEqual(['s1', 's2'])
    expect(got.activeTabId).toBe('s2')
    expect(got.editorTabs?.openFiles).toEqual([{ id: 't1', relPath: 'a.md' }])
  })
})
