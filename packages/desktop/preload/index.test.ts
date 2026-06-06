import { describe, it, expect, vi, beforeAll } from 'vitest'

// Capture the object handed to contextBridge.exposeInMainWorld so we can assert
// the *runtime* bridge surface — not the hand-maintained renderer type, which
// has drifted before (window.muses.editorPrompt and window.muses.fs.writeFile
// were both declared in global.d.ts long before the bridge actually exposed
// them, so typecheck stayed green while the call threw at runtime).
const { exposed, invoke } = vi.hoisted(() => ({
  exposed: {} as Record<string, any>,
  invoke: vi.fn(() => Promise.resolve()),
}))

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, api: unknown) => {
      exposed[key] = api
    },
  },
  ipcRenderer: {
    invoke,
    send: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
  },
}))

beforeAll(async () => {
  await import('./index')
})

describe('preload muses.fs bridge surface', () => {
  it('exposes fs.writeFile as a function', () => {
    expect(typeof exposed.muses.fs.writeFile).toBe('function')
  })

  it('fs.writeFile invokes the fs:write-file channel with {bookId, relPath, content}', async () => {
    invoke.mockClear()
    await exposed.muses.fs.writeFile('book-1', '.swarm/chapters/0001/text.md', 'hello')
    expect(invoke).toHaveBeenCalledWith('fs:write-file', {
      bookId: 'book-1',
      relPath: '.swarm/chapters/0001/text.md',
      content: 'hello',
    })
  })
})

describe('preload continuity audit bridge surface', () => {
  it('exposes interval suggestion state helpers', () => {
    expect(typeof exposed.muses.continuityAudit.getState).toBe('function')
    expect(typeof exposed.muses.continuityAudit.resolveIntervalSuggestion).toBe('function')
  })

  it('invokes continuity state channels with typed payloads', async () => {
    invoke.mockClear()
    await exposed.muses.continuityAudit.getState()
    expect(invoke).toHaveBeenCalledWith('continuity:get-state')

    invoke.mockClear()
    await exposed.muses.continuityAudit.resolveIntervalSuggestion({
      suggestionId: 'cis-1',
      action: 'accept',
    })
    expect(invoke).toHaveBeenCalledWith('continuity:resolve-interval-suggestion', {
      suggestionId: 'cis-1',
      action: 'accept',
    })
  })
})
