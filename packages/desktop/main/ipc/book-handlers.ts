import { ipcMain, BrowserWindow } from 'electron'
import { bookManager } from '../book/book-manager'
import { bookStore } from '../book/book-store'
import type {
  BookSummary,
  IpcRequest,
} from '../../shared/ipc-contract'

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

export function wireBookHandlers(): void {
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
      broadcastBookChanged()
      return summary
    },
  )

  ipcMain.handle(
    'book:create',
    async (_e, input: IpcRequest['book:create']): Promise<BookSummary> => {
      const summary = await bookManager.create(input)
      bookStore.upsertRecent(summary)
      bookStore.setActivePath(summary.path)
      broadcastBookChanged()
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
    bookManager.close()
    bookStore.setActivePath(null)
    broadcastBookChanged()
  })
}
