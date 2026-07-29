import { useCallback } from 'react'
import { IconLibrary, IconPlus } from '../icons'
import type { BookshelfEntry } from '@muses/writing-contracts'
import { useBookshelf } from '../../hooks/use-bookshelf'
import { useBook } from '../../hooks/use-book'
import { BookshelfGrid } from './BookshelfGrid'
import { DiscoverImportFlow } from './DiscoverImportFlow'
import './bookshelf.css'

/**
 * THESIS: The bookshelf is the blank workspace's useful default, not a detached utility page.
 * OWN-WORLD: Reuse Parnassus' quiet stone surfaces, compact controls, and existing book cards.
 * STORY: Pick up a known book, create the next one, or scan existing work from one place.
 * FIRST VIEWPORT: A restrained shelf header leads directly into search, filters, and real books.
 * FORM: Local extension of the existing bookshelf grid; embedded and standalone modes share one source.
 */
export interface BookshelfPageProps {
  onClose?: () => void
  onCreateBook?: () => void
  embedded?: boolean
}

export function BookshelfPage({ onClose, onCreateBook, embedded = false }: BookshelfPageProps) {
  const { entries, loading, error, refresh, updateMeta, updateSynopsis, remove, discover, importPaths } = useBookshelf()
  const { open: openBook, pickFolder } = useBook()

  const handleOpenBook = useCallback(
    async (entry: BookshelfEntry) => {
      // Only close Bookshelf when the book actually opened — useBook.open
      // returns null when the Workshop dirty guard is declined, in which
      // case we must stay on the Bookshelf so the user isn't bounced back
      // to a Workshop they just refused to leave. (bela review #1)
      const summary = await openBook(entry.path)
      if (summary) onClose?.()
    },
    [openBook, onClose],
  )

  const handleToggleFavorite = useCallback(
    async (entryId: string, current: boolean) => {
      await updateMeta(entryId, { favorite: !current })
    },
    [updateMeta],
  )

  const handleRemove = useCallback(
    async (entryId: string) => {
      await remove(entryId)
      await refresh()
    },
    [remove, refresh],
  )

  const handleUpdateSynopsis = useCallback(
    async (
      entryId: string,
      synopsis: string,
      intent?: 'author-save' | 'migration',
    ) => {
      await updateSynopsis(entryId, synopsis, intent)
    },
    [updateSynopsis],
  )

  return (
    <div
      className={`bsp-root${embedded ? ' bsp-root-embedded' : ''}`}
      data-testid="bookshelf-page"
      data-mode={embedded ? 'embedded' : 'standalone'}
    >
      {/* Page header */}
      <div className="bsp-header">
        <div className="bsp-header-leading">
          {!embedded && onClose ? (
            <button
              type="button"
              className="bsp-back-btn"
              onClick={onClose}
              aria-label="返回"
              title="返回工作台"
            >
              ←
            </button>
          ) : null}
          <IconLibrary size={16} className="bsp-header-icon" aria-hidden="true" />
          <div className="bsp-header-copy">
            <h1 className="bsp-title">书架</h1>
            {embedded ? <p className="bsp-subtitle">选择一本继续写作，或从这里开始下一本</p> : null}
          </div>
        </div>
        <div className="bsp-header-trailing">
          {onCreateBook ? (
            <button type="button" className="bsp-action-btn bsp-new-book-btn" onClick={onCreateBook}>
              <IconPlus size={13} />
              新建书籍
            </button>
          ) : null}
          <DiscoverImportFlow
            compact
            onPickFolder={pickFolder}
            onDiscover={discover}
            onImport={importPaths}
            onDone={() => void refresh()}
          />
        </div>
      </div>

      {/* Body */}
      <div className="bsp-body">
        {loading && (
          <div className="bsp-loading" role="status" aria-live="polite">
            加载中…
          </div>
        )}
        {error && (
          <div className="bsp-error" role="alert">
            {error}
          </div>
        )}
        {!loading && !error && (
          <BookshelfGrid
            entries={entries}
            onOpenBook={handleOpenBook}
            onToggleFavorite={handleToggleFavorite}
            onRemove={handleRemove}
            onUpdateSynopsis={handleUpdateSynopsis}
          />
        )}
      </div>
    </div>
  )
}
