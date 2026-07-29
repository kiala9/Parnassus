// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { BookshelfGrid } from './BookshelfGrid'
import type { BookshelfEntry } from '@muses/writing-contracts'

const entry = (id: string, title: string, overrides: Partial<BookshelfEntry> = {}): BookshelfEntry => ({
  entryId: id,
  bookId: `book-${id}`,
  path: `/tmp/${id}`,
  title,
  genre: '玄幻',
  platform: '起点',
  targetChapters: 300,
  chapterWordCount: 2000,
  createdAt: '2026-01-01T00:00:00Z',
  favorite: false,
  tags: [],
  lastOpenedAt: '2026-06-01T00:00:00Z',
  lastModifiedAt: '2026-06-01T00:00:00Z',
  totalChapters: 10,
  totalWords: 20000,
  hasBookBible: false,
  hasCodex: false,
  currentChapter: 10,
  status: 'available',
  ...overrides,
})

const entries = [
  entry('a', '剑来', { genre: '玄幻', platform: '起点' }),
  entry('b', '遮天', {
    genre: '科幻',
    platform: '纵横',
    synopsis: '九龙拉棺驶向星空深处',
  }),
  entry('c', '凡人修仙传', { favorite: true }),
]

afterEach(() => {
  cleanup()
})

describe('BookshelfGrid', () => {
  it('renders all entries in grid', () => {
    render(
      <BookshelfGrid
        entries={entries}
        onOpenBook={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()} onUpdateSynopsis={vi.fn()}
      />,
    )
    expect(screen.getByText('剑来')).toBeTruthy()
    expect(screen.getByText('遮天')).toBeTruthy()
    expect(screen.getByText('凡人修仙传')).toBeTruthy()
  })

  it('filters by search query matching title', () => {
    render(
      <BookshelfGrid
        entries={entries}
        onOpenBook={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()} onUpdateSynopsis={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '剑来' } })
    expect(screen.getByText('剑来')).toBeTruthy()
    expect(screen.queryByText('遮天')).toBeNull()
  })

  it('filters by genre via search query', () => {
    render(
      <BookshelfGrid
        entries={entries}
        onOpenBook={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()} onUpdateSynopsis={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '科幻' } })
    expect(screen.getByText('遮天')).toBeTruthy()
    expect(screen.queryByText('剑来')).toBeNull()
  })

  it('filters by synopsis text', () => {
    render(
      <BookshelfGrid
        entries={entries}
        onOpenBook={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()}
        onUpdateSynopsis={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '九龙拉棺' } })
    expect(screen.getByText('遮天')).toBeTruthy()
    expect(screen.queryByText('剑来')).toBeNull()
  })

  it('filters to favorites only when star filter is pressed', () => {
    render(
      <BookshelfGrid
        entries={entries}
        onOpenBook={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()} onUpdateSynopsis={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '仅显示收藏' }))
    expect(screen.getByText('凡人修仙传')).toBeTruthy()
    expect(screen.queryByText('剑来')).toBeNull()
  })

  it('shows empty state message when no matches', () => {
    render(
      <BookshelfGrid
        entries={entries}
        onOpenBook={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()} onUpdateSynopsis={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'xyznotfound' } })
    expect(screen.getByText('没有匹配的书籍')).toBeTruthy()
  })

  it('shows empty state when entries list is empty', () => {
    render(
      <BookshelfGrid
        entries={[]}
        onOpenBook={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()} onUpdateSynopsis={vi.fn()}
      />,
    )
    expect(screen.getByText('书架还是空的，新建一本或扫描导入现有书籍')).toBeTruthy()
  })

  it('shows stats count', () => {
    render(
      <BookshelfGrid
        entries={entries}
        onOpenBook={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()} onUpdateSynopsis={vi.fn()}
      />,
    )
    expect(screen.getByText(/3 本/)).toBeTruthy()
  })
})
