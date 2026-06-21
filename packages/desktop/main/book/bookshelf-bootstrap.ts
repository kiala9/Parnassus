import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { BookSummary, RendererEvents } from '../../shared/ipc-contract'
import { recordOpenedBook } from './book-open-recorder'
import {
  parseBookJsonLight,
  scanBookshelfStats,
  type BookshelfStore,
} from './bookshelf-store'

export interface BookStoreLike {
  listRecent(): BookSummary[]
  getActivePath(): string | null
  setActivePath(path: string | null): void
}

type BroadcastFn = <K extends keyof RendererEvents>(
  channel: K,
  payload: RendererEvents[K],
) => void

export interface RestoreActiveBookOptions {
  bookStore: BookStoreLike
  bookshelfStore: BookshelfStore | null
  bookManagerOpen: (path: string) => Promise<BookSummary>
  attachWatcher: (summary: BookSummary, broadcast: BroadcastFn) => void
  broadcast: BroadcastFn
  warn?: (message: string, err: unknown) => void
}

export function migrateRecentsToBookshelf(
  bookStore: Pick<BookStoreLike, 'listRecent'>,
  bookshelfStore: BookshelfStore | null,
): void {
  if (!bookshelfStore) return
  for (const recent of bookStore.listRecent()) {
    if (bookshelfStore.findByPath(recent.path)) continue
    const bookJsonPath = join(recent.path, '.swarm', 'book.json')
    if (existsSync(bookJsonPath)) {
      const parsed = parseBookJsonLight(bookJsonPath)
      if (!parsed.ok) continue
      bookshelfStore.upsert({
        bookId: parsed.metadata.bookId,
        path: recent.path,
        metadata: {
          title: parsed.metadata.title,
          genre: parsed.metadata.genre,
          platform: parsed.metadata.platform,
          targetChapters: parsed.metadata.targetChapters,
          chapterWordCount: parsed.metadata.chapterWordCount,
          createdAt: parsed.metadata.createdAt,
          ...(parsed.metadata.synopsis !== undefined ? { synopsis: parsed.metadata.synopsis } : {}),
          ...(parsed.metadata.legacyBrief !== undefined ? { legacyBrief: parsed.metadata.legacyBrief } : {}),
        },
        cachedStats: scanBookshelfStats(recent.path),
        lastOpenedAt: recent.lastOpenedAt,
      })
    } else {
      bookshelfStore.upsertMissing({
        bookId: recent.bookId,
        path: recent.path,
        lastOpenedAt: recent.lastOpenedAt,
        bookTitle: recent.bookTitle,
        genre: recent.genre,
        platform: recent.platform,
        targetChapters: recent.targetChapters,
        chapterWordCount: recent.chapterWordCount,
        ...(recent.brief !== undefined ? { brief: recent.brief } : {}),
      })
    }
  }
}

export async function maybeRestoreActiveBook(
  opts: RestoreActiveBookOptions,
): Promise<void> {
  const activePath = opts.bookStore.getActivePath()
  if (!activePath) return
  const bookJsonPath = join(activePath, '.swarm', 'book.json')
  if (!existsSync(bookJsonPath)) {
    opts.bookStore.setActivePath(null)
    return
  }
  try {
    const summary = await opts.bookManagerOpen(activePath)
    recordOpenedBook(summary, opts.bookshelfStore, activePath)
    opts.attachWatcher(summary, opts.broadcast)
  } catch (err) {
    opts.warn?.('[boot] failed to restore last active book:', err)
  }
}
