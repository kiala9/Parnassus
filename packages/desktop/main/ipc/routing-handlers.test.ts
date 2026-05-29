import { describe, expect, it, vi, beforeEach } from 'vitest'
import { ipcMain, BrowserWindow } from 'electron'
import { providerStore } from '../providers/provider-store'
import { registerRoutingHandlers } from './routing-handlers'

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn(),
  },
  BrowserWindow: {
    getAllWindows: vi.fn(() => []),
  },
}))

vi.mock('electron-store', () => {
  class MockStore {
    private data = new Map()
    get(key: string) { return this.data.get(key) }
    set(key: string, val: any) { this.data.set(key, val) }
    get store() { return Object.fromEntries(this.data.entries()) }
    set store(val) {
      this.data.clear()
      for (const [k, v] of Object.entries(val)) {
        this.data.set(k, v)
      }
    }
  }
  return { default: MockStore }
})

describe('routing IPC handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    registerRoutingHandlers()
  })

  it('routing:get returns providerStore.getRoutingConfig()', async () => {
    const handleFn = vi.mocked(ipcMain.handle)
    const getHandler = handleFn.mock.calls.find((c) => c[0] === 'routing:get')?.[1]
    expect(getHandler).toBeDefined()
    const result = await getHandler!({} as never)
    expect(result).toEqual(providerStore.getRoutingConfig())
  })

  it('routing:set persists and broadcasts routing:updated', async () => {
    const sendSpy = vi.fn()
    vi.mocked(BrowserWindow.getAllWindows).mockReturnValueOnce([
      { webContents: { send: sendSpy } } as never,
    ])
    const handleFn = vi.mocked(ipcMain.handle)
    const setHandler = handleFn.mock.calls.find((c) => c[0] === 'routing:set')?.[1]
    expect(setHandler).toBeDefined()
    const payload = {
      schemaVersion: 2,
      defaults: { provider: 'anthropic', model: 'claude-sonnet-4', temperature: 0.7 },
      agents: {},
      allowStyleClassMixing: false,
    }
    await setHandler!({} as never, payload)
    expect(providerStore.getRoutingConfig().defaults.model).toBe('claude-sonnet-4')
    expect(sendSpy).toHaveBeenCalledWith('event:routing-updated', expect.anything())
  })
})
