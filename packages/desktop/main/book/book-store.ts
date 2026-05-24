/**
 * BookStore — persists the list of recent books + which book is currently
 * active across app restarts. Backed by electron-store.
 *
 * Recent books are ordered by lastOpenedAt desc, capped at 20.
 * The active path is what gets auto-opened on next launch.
 */

import Store from 'electron-store'
import type { BookSummary } from '../../shared/ipc-contract'

interface BookStoreShape {
  recents: BookSummary[]
  activePath: string | null
}

const MAX_RECENT = 20

const store = new Store<BookStoreShape>({
  name: 'parnassus-books',
  defaults: { recents: [], activePath: null },
})

export const bookStore = {
  listRecent(): BookSummary[] {
    return store.get('recents')
  },

  upsertRecent(summary: BookSummary): void {
    const others = store.get('recents').filter((b) => b.path !== summary.path)
    const next = [summary, ...others].slice(0, MAX_RECENT)
    store.set('recents', next)
  },

  removeRecent(path: string): void {
    const filtered = store.get('recents').filter((b) => b.path !== path)
    store.set('recents', filtered)
  },

  getActivePath(): string | null {
    return store.get('activePath')
  },

  setActivePath(path: string | null): void {
    store.set('activePath', path)
  },
} as const
