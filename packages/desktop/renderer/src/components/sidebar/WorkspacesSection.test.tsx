// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { WorkspacesSection } from './WorkspacesSection'

vi.mock('../../hooks/use-book', () => ({
  useBook: () => ({
    current: null,
    recent: [
      {
        bookId: 'book-1',
        bookTitle: '无职转生同人',
        path: 'E:\\books\\mushoku',
      },
    ],
  }),
}))

vi.mock('./WorkspaceFolder', () => ({
  WorkspaceFolder: ({ name }: { name: string }) => <div>{name}</div>,
}))

afterEach(cleanup)

describe('WorkspacesSection', () => {
  it('merges the bookshelf entry into the book section heading', () => {
    const onOpenBookshelf = vi.fn()
    const onNewBook = vi.fn()
    render(
      <WorkspacesSection
        activeTabId={null}
        onOpenSession={vi.fn()}
        onNewBook={onNewBook}
        onOpenBookshelf={onOpenBookshelf}
        onRename={vi.fn()}
        onDelete={vi.fn()}
        onTogglePin={vi.fn()}
      />,
    )

    expect(screen.getByText('无职转生同人')).toBeTruthy()
    expect(screen.getByText('书籍')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '书籍' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '进入书架' }))
    expect(onOpenBookshelf).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: /新建书籍/ }))
    expect(onNewBook).toHaveBeenCalledTimes(1)
  })
})
