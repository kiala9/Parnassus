import { join } from 'node:path'
import type { BookSummary } from '../../shared/ipc-contract'
import {
  parseBookJsonLight,
  scanBookshelfStats,
  type BookshelfStore,
} from './bookshelf-store'

export function recordOpenedBook(
  summary: BookSummary,
  store: BookshelfStore | null | undefined,
  bookRoot: string,
): void {
  if (!store) return
  const parsed = parseBookJsonLight(join(bookRoot, '.swarm', 'book.json'))
  if (!parsed.ok) return
  const result = store.upsert({
    bookId: summary.bookId,
    path: bookRoot,
    metadata: {
      title: summary.bookTitle,
      genre: summary.genre,
      platform: summary.platform,
      targetChapters: summary.targetChapters,
      chapterWordCount: summary.chapterWordCount,
      createdAt: parsed.metadata.createdAt,
      ...(parsed.metadata.synopsis !== undefined ? { synopsis: parsed.metadata.synopsis } : {}),
      ...(parsed.metadata.legacyBrief !== undefined ? { legacyBrief: parsed.metadata.legacyBrief } : {}),
    },
    cachedStats: scanBookshelfStats(bookRoot),
    lastOpenedAt: summary.lastOpenedAt,
  })
  store.markOpened(result.entryId)
}
