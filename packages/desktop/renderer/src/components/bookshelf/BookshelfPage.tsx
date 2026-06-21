import { useCallback } from 'react'
import { IconLibrary } from '../icons'
import type { BookshelfEntry } from '@muses/writing-contracts'
import { useBookshelf } from '../../hooks/use-bookshelf'
import { useBook } from '../../hooks/use-book'
import { BookshelfGrid } from './BookshelfGrid'
import { DiscoverImportFlow } from './DiscoverImportFlow'
import './bookshelf.css'

export interface BookshelfPageProps {
  onClose: () => void
}

export function BookshelfPage({ onClose }: BookshelfPageProps) {
  const { entries, loading, error, refresh, updateMeta, updateSynopsis, remove, discover, importPaths } = useBookshelf()
  const { open: openBook, pickFolder } = useBook()

  const handleOpenBook = useCallback(
    async (entry: BookshelfEntry) => {
      // Only close Bookshelf when the book actually opened — useBook.open
      // returns null when the Workshop dirty guard is declined, in which
      // case we must stay on the Bookshelf so the user isn't bounced back
      // to a Workshop they just refused to leave. (bela review #1)
      const summary = await openBook(entry.path)
      if (summary) onClose()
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
    async (entryId: string, synopsis: string) => {
      await updateSynopsis(entryId, synopsis)
    },
    [updateSynopsis],
  )

  return (
    <div className="bsp-root" data-testid="bookshelf-page">
      {/* Page header */}
      <div className="bsp-header">
        <div className="bsp-header-leading">
          <button
            className="bsp-back-btn"
            onClick={onClose}
            aria-label="返回"
            title="返回工作台"
          >
            ←
          </button>
          <IconLibrary size={16} className="bsp-header-icon" aria-hidden="true" />
          <h1 className="bsp-title">书架</h1>
        </div>
        <div className="bsp-header-trailing">
          <DiscoverImportFlow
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
