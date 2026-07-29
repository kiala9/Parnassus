// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SessionRef } from '../../../../shared/session'
import { NoActiveSessionState } from './NoActiveSessionState'

vi.mock('../bookshelf/BookshelfPage', () => ({
  BookshelfPage: ({
    embedded,
    onCreateBook,
  }: {
    embedded?: boolean
    onCreateBook?: () => void
  }) => (
    <div data-testid="embedded-bookshelf" data-embedded={String(embedded)}>
      <button type="button" onClick={onCreateBook}>创建书籍</button>
    </div>
  ),
}))

afterEach(cleanup)

const bookRef: SessionRef = {
  id: 'session-1',
  title: '第一章讨论',
  scope: 'book',
  bookId: 'book-1',
  updatedAt: '2026-07-29T08:00:00.000Z',
  messageCount: 3,
}

describe('NoActiveSessionState', () => {
  it('replaces the scratch blank page with the embedded bookshelf', () => {
    const onCreateBook = vi.fn()
    render(
      <NoActiveSessionState
        scope={{ kind: 'scratch' }}
        refs={[bookRef]}
        onOpenSession={vi.fn()}
        onNewSession={vi.fn()}
        onCreateBook={onCreateBook}
      />,
    )

    expect(screen.getByTestId('embedded-bookshelf').getAttribute('data-embedded')).toBe('true')
    expect(screen.queryByText('草稿区')).toBeNull()
    expect(screen.queryByText('第一章讨论')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '创建书籍' }))
    expect(onCreateBook).toHaveBeenCalledTimes(1)
  })

  it('keeps the current-book conversation empty state', () => {
    const onOpenSession = vi.fn()
    const onNewSession = vi.fn()
    render(
      <NoActiveSessionState
        scope={{ kind: 'book', bookId: 'book-1' }}
        refs={[bookRef]}
        onOpenSession={onOpenSession}
        onNewSession={onNewSession}
      />,
    )

    expect(screen.getByText('当前书籍')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /第一章讨论/ }))
    expect(onOpenSession).toHaveBeenCalledWith(bookRef)
    fireEvent.click(screen.getByRole('button', { name: '+ 新建对话' }))
    expect(onNewSession).toHaveBeenCalledTimes(1)
  })
})
