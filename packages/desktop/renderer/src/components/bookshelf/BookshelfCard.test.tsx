// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { BookshelfCard } from './BookshelfCard'
import type { BookshelfEntry } from '@muses/writing-contracts'

const baseEntry = (overrides: Partial<BookshelfEntry> = {}): BookshelfEntry => ({
  entryId: 'e1',
  bookId: 'b1',
  path: '/tmp/book1',
  title: '剑来',
  genre: '玄幻',
  platform: '起点',
  targetChapters: 300,
  chapterWordCount: 2000,
  createdAt: '2026-01-01T00:00:00Z',
  favorite: false,
  tags: [],
  lastOpenedAt: '2026-06-01T00:00:00Z',
  lastModifiedAt: '2026-06-01T00:00:00Z',
  totalChapters: 30,
  totalWords: 60000,
  hasBookBible: false,
  hasCodex: false,
  currentChapter: 30,
  status: 'available',
  ...overrides,
})

afterEach(() => {
  cleanup()
})

describe('BookshelfCard', () => {
  it('renders title, genre and platform chips', () => {
    render(
      <BookshelfCard
        entry={baseEntry()}
        onOpen={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()} onUpdateSynopsis={vi.fn()}
      />,
    )
    expect(screen.getByText('剑来')).toBeTruthy()
    expect(screen.getByText('玄幻')).toBeTruthy()
    expect(screen.getByText('起点')).toBeTruthy()
  })

  it('calls onOpen when clicking body of available book', () => {
    const onOpen = vi.fn()
    render(
      <BookshelfCard
        entry={baseEntry()}
        onOpen={onOpen}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()} onUpdateSynopsis={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByText('打开'))
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ entryId: 'e1' }))
  })

  it('shows missing banner and remove button when status=missing', () => {
    render(
      <BookshelfCard
        entry={baseEntry({ status: 'missing' })}
        onOpen={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()} onUpdateSynopsis={vi.fn()}
      />,
    )
    expect(screen.getByText('文件夹不存在')).toBeTruthy()
    expect(screen.getByRole('button', { name: /移除/ })).toBeTruthy()
    expect(screen.queryByText('打开')).toBeNull()
  })

  it('calls onRemove when remove button clicked for missing book', () => {
    const onRemove = vi.fn()
    render(
      <BookshelfCard
        entry={baseEntry({ status: 'missing' })}
        onOpen={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={onRemove}
        onUpdateSynopsis={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /移除/ }))
    expect(onRemove).toHaveBeenCalledWith('e1')
  })

  it('shows favorite star pressed state when entry.favorite=true', () => {
    render(
      <BookshelfCard
        entry={baseEntry({ favorite: true })}
        onOpen={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()} onUpdateSynopsis={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: '取消收藏' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('shows hasBookBible badge', () => {
    render(
      <BookshelfCard
        entry={baseEntry({ hasBookBible: true })}
        onOpen={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()} onUpdateSynopsis={vi.fn()}
      />,
    )
    expect(screen.getByTitle('设定稿已完成')).toHaveClass('card-badge', 'card-badge--success')
  })

  it('shows hasCodex badge', () => {
    render(
      <BookshelfCard
        entry={baseEntry({ hasCodex: true })}
        onOpen={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()} onUpdateSynopsis={vi.fn()}
      />,
    )
    expect(screen.getByTitle('Codex 已建立')).toHaveClass('card-badge', 'card-badge--success')
  })

  it('shows progress label', () => {
    render(
      <BookshelfCard
        entry={baseEntry({ totalChapters: 30, targetChapters: 300 })}
        onOpen={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRemove={vi.fn()} onUpdateSynopsis={vi.fn()}
      />,
    )
    expect(screen.getByText('CH·30/300')).toBeTruthy()
  })
})
