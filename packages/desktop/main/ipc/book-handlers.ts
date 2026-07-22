import { ipcMain, BrowserWindow } from 'electron'
import { bookManager } from '../book/book-manager'
import { bookStore } from '../book/book-store'
import type { BookshelfStore } from '../book/bookshelf-store'
export { recordOpenedBook } from '../book/book-open-recorder'
import { recordOpenedBook } from '../book/book-open-recorder'
import type {
  BookSummary,
  IpcRequest,
  IpcResponse,
  RendererEvents,
} from '../../shared/ipc-contract'

type SendFn = <K extends keyof RendererEvents>(
  channel: K,
  payload: RendererEvents[K],
) => void

interface BookWatcherLike {
  attach(bookId: string, bookRoot: string, send: SendFn): void
  detach(): Promise<void>
}

interface WireOptions {
  bookWatcher: BookWatcherLike
  bookshelfStore?: BookshelfStore | null
}

/**
 * Fire event:book-changed to all renderer windows after every mutation.
 * useBook subscribes so all hook instances (App / sidebar / wizard / modals /
 * canvas utility bar) stay in sync without each owner manually invoking refresh.
 */
function broadcastBookChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('event:book-changed', null)
  }
}

function broadcastBookshelfChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('event:bookshelf-updated', undefined)
  }
}

function broadcaster(): SendFn {
  return (channel, payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(channel, payload)
    }
  }
}

export function wireBookHandlers(opts: WireOptions): void {
  const { bookWatcher, bookshelfStore = null } = opts

  ipcMain.handle(
    'book:list-recent',
    async (): Promise<BookSummary[]> => bookStore.listRecent(),
  )

  ipcMain.handle(
    'book:open',
    async (_e, input: IpcRequest['book:open']): Promise<BookSummary> => {
      const summary = await bookManager.open(input.path)
      bookStore.upsertRecent(summary)
      bookStore.setActivePath(summary.path)
      recordOpenedBook(summary, bookshelfStore, summary.path)
      bookWatcher.attach(summary.bookId, summary.path, broadcaster())
      broadcastBookChanged()
      broadcastBookshelfChanged()
      return summary
    },
  )

  ipcMain.handle(
    'book:create',
    async (_e, input: IpcRequest['book:create']): Promise<BookSummary> => {
      const summary = await bookManager.create(input)
      bookStore.upsertRecent(summary)
      bookStore.setActivePath(summary.path)
      recordOpenedBook(summary, bookshelfStore, summary.path)
      bookWatcher.attach(summary.bookId, summary.path, broadcaster())
      broadcastBookChanged()
      broadcastBookshelfChanged()
      return summary
    },
  )

  ipcMain.handle(
    'book:get-current',
    async (): Promise<BookSummary | null> => {
      const current = bookManager.getCurrent()
      return current?.summary ?? null
    },
  )

  ipcMain.handle('book:close', async (): Promise<void> => {
    // SP-K T2: close() first — it throws RunInFlightError while a run is
    // executing. Detaching the watcher before that throw would leak a
    // still-active book with no watcher.
    bookManager.close()
    await bookWatcher.detach()
    bookStore.setActivePath(null)
    broadcastBookChanged()
  })

  ipcMain.handle(
    'book:upgrade-foundation-v2',
    async (_e, input: IpcRequest['book:upgrade-foundation-v2']): Promise<
      IpcResponse['book:upgrade-foundation-v2']
    > => {
      const result = await bookManager.upgradeFoundationToV2(input)
      bookStore.upsertRecent(result.summary)
      bookStore.setActivePath(result.summary.path)
      broadcastBookChanged()
      broadcaster()('event:bookbible-draft-created', {
        bookId: input.bookId,
        index: result.draftIndex,
      })
      return result
    },
  )
}
