import { useMemo, useState } from 'react'
import { IconSearch, IconSort, IconStar } from '../icons'
import type { BookshelfEntry } from '@muses/writing-contracts'
import type { BookshelfSortKey } from '../../hooks/use-bookshelf'
import { BookshelfCard } from './BookshelfCard'

export interface BookshelfGridProps {
  entries: BookshelfEntry[]
  onOpenBook: (entry: BookshelfEntry) => void
  onToggleFavorite: (entryId: string, current: boolean) => void
  onRemove: (entryId: string) => void
  onUpdateSynopsis: (
    entryId: string,
    synopsis: string,
    intent?: 'author-save' | 'migration',
  ) => Promise<void>
}

const SORT_LABELS: Record<BookshelfSortKey, string> = {
  lastOpenedAt: '最近打开',
  title: '标题',
  createdAt: '创建时间',
}

function sortEntries(entries: BookshelfEntry[], key: BookshelfSortKey): BookshelfEntry[] {
  return [...entries].sort((a, b) => {
    if (key === 'title') return a.title.localeCompare(b.title, 'zh-CN')
    if (key === 'createdAt') return b.createdAt.localeCompare(a.createdAt)
    // lastOpenedAt
    return b.lastOpenedAt.localeCompare(a.lastOpenedAt)
  })
}

function filterEntries(entries: BookshelfEntry[], query: string, favOnly: boolean): BookshelfEntry[] {
  let result = entries
  if (favOnly) result = result.filter((e) => e.favorite)
  if (!query.trim()) return result
  const q = query.trim().toLowerCase()
  return result.filter(
    (e) =>
      e.title.toLowerCase().includes(q) ||
      (e.synopsis ?? '').toLowerCase().includes(q) ||
      e.genre.toLowerCase().includes(q) ||
      e.platform.toLowerCase().includes(q) ||
      e.tags.some((t) => t.toLowerCase().includes(q)),
  )
}

export function BookshelfGrid({ entries, onOpenBook, onToggleFavorite, onRemove, onUpdateSynopsis }: BookshelfGridProps) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<BookshelfSortKey>('lastOpenedAt')
  const [favOnly, setFavOnly] = useState(false)

  const displayed = useMemo(
    () => sortEntries(filterEntries(entries, query, favOnly), sort),
    [entries, query, sort, favOnly],
  )

  return (
    <div className="bsg-root">
      {/* Toolbar */}
      <div className="bsg-toolbar" role="toolbar" aria-label="书架工具栏">
        <div className="bsg-search-wrap">
          <IconSearch size={14} className="bsg-search-icon" aria-hidden="true" />
          <input
            className="bsg-search"
            type="search"
            placeholder="搜索书名、简介、类型、标签…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="搜索书架"
          />
        </div>

        <button
          className={`bsg-filter-btn${favOnly ? ' bsg-filter-btn-active' : ''}`}
          onClick={() => setFavOnly((v) => !v)}
          aria-pressed={favOnly}
          aria-label="仅显示收藏"
          title="仅显示收藏"
        >
          <IconStar size={13} filled={favOnly} />
        </button>

        <div className="bsg-sort-wrap">
          <IconSort size={13} aria-hidden="true" />
          <select
            className="bsg-sort-select"
            value={sort}
            onChange={(e) => setSort(e.target.value as BookshelfSortKey)}
            aria-label="排序方式"
          >
            {(Object.keys(SORT_LABELS) as BookshelfSortKey[]).map((k) => (
              <option key={k} value={k}>
                {SORT_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Stats line */}
      <div className="bsg-stats" aria-live="polite">
        {displayed.length} 本{entries.length !== displayed.length ? ` (共 ${entries.length})` : ''}
      </div>

      {/* Grid */}
      {displayed.length === 0 ? (
        <div className="bsg-empty" role="status">
          {query || favOnly ? '没有匹配的书籍' : '书架还是空的，新建一本或扫描导入现有书籍'}
        </div>
      ) : (
        <div className="bsg-grid" role="list" aria-label="书架">
          {displayed.map((e) => (
            <div key={e.entryId} role="listitem">
              <BookshelfCard
                entry={e}
                onOpen={onOpenBook}
                onToggleFavorite={onToggleFavorite}
                onRemove={onRemove}
                onUpdateSynopsis={onUpdateSynopsis}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
