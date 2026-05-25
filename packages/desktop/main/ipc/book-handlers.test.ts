import { describe, expect, it, beforeEach, vi } from 'vitest'

type Handler = (event: unknown, input: unknown) => unknown | Promise<unknown>

const bookManagerMock = vi.hoisted(() => ({
  open: vi.fn(async (path: string) => ({ path, bookId: 'book-1', bookTitle: 't' })),
  create: vi.fn(),
  getCurrent: vi.fn(() => null),
  close: vi.fn(),
}))

const bookStoreMock = vi.hoisted(() => ({
  listRecent: vi.fn(() => []),
  upsertRecent: vi.fn(),
  setActivePath: vi.fn(),
}))

const watcherMock = vi.hoisted(() => ({
  attach: vi.fn(),
  detach: vi.fn(async () => undefined),
}))

const ipcMainMock = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  handle(channel: string, fn: Handler): void { this.handlers.set(channel, fn) },
  reset(): void { this.handlers.clear() },
  async invoke(channel: string, input?: unknown): Promise<unknown> {
    const fn = this.handlers.get(channel)
    if (!fn) throw new Error('no handler: ' + channel)
    return fn({}, input)
  },
}))

const browserWindowMock = vi.hoisted(() => ({ getAllWindows: () => [] }))

vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, fn: Handler) => ipcMainMock.handle(c, fn) },
  BrowserWindow: browserWindowMock,
}))

vi.mock('../book/book-manager', () => ({ bookManager: bookManagerMock }))
vi.mock('../book/book-store', () => ({ bookStore: bookStoreMock }))

import { wireBookHandlers } from './book-handlers'

beforeEach(() => {
  ipcMainMock.reset()
  for (const m of [bookManagerMock.open, bookManagerMock.close, watcherMock.attach, watcherMock.detach]) {
    m.mockClear()
  }
  wireBookHandlers({ bookWatcher: watcherMock as never })
})

describe('book-handlers watcher lifecycle', () => {
  it('book:open attaches the watcher to the opened book root', async () => {
    const summary = await ipcMainMock.invoke('book:open', { path: '/tmp/some-book' })
    expect(watcherMock.attach).toHaveBeenCalledTimes(1)
    expect(watcherMock.attach).toHaveBeenCalledWith(
      'book-1',
      '/tmp/some-book',
      expect.any(Function),
    )
    expect((summary as { bookId: string }).bookId).toBe('book-1')
  })

  it('book:close detaches the watcher BEFORE closing the book', async () => {
    const calls: string[] = []
    watcherMock.detach.mockImplementationOnce(async () => { calls.push('detach') })
    bookManagerMock.close.mockImplementationOnce(() => { calls.push('close') })
    await ipcMainMock.invoke('book:close')
    expect(calls).toEqual(['detach', 'close'])
  })
})
