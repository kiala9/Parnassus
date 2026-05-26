import { describe, expect, it, vi, beforeEach } from 'vitest'

const showSaveDialogMock = vi.fn()
const writeFileMock = vi.fn(async () => undefined)
const getFocusedWindowMock = vi.fn(() => ({ id: 1 }))

const ipcHandlers = new Map<string, (...args: any[]) => any>()

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: any[]) => any) => {
      ipcHandlers.set(channel, fn)
    },
  },
  dialog: {
    showSaveDialog: showSaveDialogMock,
    showOpenDialog: vi.fn(),
  },
  BrowserWindow: {
    getFocusedWindow: getFocusedWindowMock,
  },
}))

vi.mock('node:fs', async () => {
  return { promises: { writeFile: writeFileMock } }
})

vi.mock('node:fs/promises', () => ({
  writeFile: writeFileMock,
}))

beforeEach(() => {
  ipcHandlers.clear()
  showSaveDialogMock.mockReset()
  writeFileMock.mockReset()
  getFocusedWindowMock.mockReturnValue({ id: 1 } as any)
  vi.resetModules()
})

async function wire() {
  const mod = await import('./dialog-handlers')
  mod.wireDialogHandlers()
  return ipcHandlers
}

describe('dialog:save-text-file (P4-2 T2)', () => {
  it('writes file when user picks a path', async () => {
    showSaveDialogMock.mockResolvedValue({ canceled: false, filePath: '/tmp/out.txt' })
    const handlers = await wire()
    const handler = handlers.get('dialog:save-text-file')!
    const result = await handler({}, { content: 'hello', defaultName: 'out.txt' })
    expect(result).toEqual({ path: '/tmp/out.txt' })
    expect(writeFileMock).toHaveBeenCalledWith('/tmp/out.txt', 'hello', 'utf-8')
  })

  it('returns null on cancel and does not write', async () => {
    showSaveDialogMock.mockResolvedValue({ canceled: true, filePath: undefined })
    const handlers = await wire()
    const handler = handlers.get('dialog:save-text-file')!
    const result = await handler({}, { content: 'hello' })
    expect(result).toEqual({ path: null })
    expect(writeFileMock).not.toHaveBeenCalled()
  })

  it('returns null when no focused window', async () => {
    getFocusedWindowMock.mockReturnValue(null as any)
    const handlers = await wire()
    const handler = handlers.get('dialog:save-text-file')!
    const result = await handler({}, { content: 'x' })
    expect(result).toEqual({ path: null })
    expect(showSaveDialogMock).not.toHaveBeenCalled()
  })

  it('uses provided filters when given, defaults to txt otherwise', async () => {
    showSaveDialogMock.mockResolvedValue({ canceled: false, filePath: '/tmp/a.json' })
    const handlers = await wire()
    const handler = handlers.get('dialog:save-text-file')!
    await handler({}, { content: 'x', filters: [{ name: 'JSON', extensions: ['json'] }] })
    expect(showSaveDialogMock.mock.calls[0]![1].filters).toEqual([
      { name: 'JSON', extensions: ['json'] },
    ])

    showSaveDialogMock.mockReset()
    showSaveDialogMock.mockResolvedValue({ canceled: false, filePath: '/tmp/b.txt' })
    await handler({}, { content: 'x' })
    expect(showSaveDialogMock.mock.calls[0]![1].filters).toEqual([
      { name: 'Text', extensions: ['txt'] },
      { name: 'All', extensions: ['*'] },
    ])
  })
})
