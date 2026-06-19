// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BookBindingTab } from './BookBindingTab'
import type { BookshelfEntry } from '@muses/writing-contracts'
import type { BindingRow } from '../../hooks/use-template-manager'

const book = (entryId: string, bookId: string, title: string): BookshelfEntry => ({
  entryId, bookId, path: `/tmp/${bookId}`, title,
  genre: '玄幻', platform: '起点', targetChapters: 300, chapterWordCount: 2000,
  createdAt: '2026-01-01T00:00:00Z', favorite: false, tags: [],
  lastOpenedAt: '2026-06-01T00:00:00Z', lastModifiedAt: '2026-06-01T00:00:00Z',
  totalChapters: 10, totalWords: 20000, hasBookBible: false, hasCodex: false,
  currentChapter: 10, status: 'available',
})

const bind = (entryId: string, bookId: string, enabledPromptIds: string[]): BindingRow => ({
  entryId, bookId, enabledPromptIds, updatedAt: '2026-06-01T00:00:00Z',
})

afterEach(() => { cleanup() })

describe('BookBindingTab', () => {
  it('renders a row per book with checkbox state', () => {
    render(
      <BookBindingTab
        promptId="p1"
        books={[book('e1', 'b1', '书甲'), book('e2', 'b2', '书乙')]}
        bindings={[bind('e1', 'b1', ['p1', 'p2'])]}
        onSetBinding={vi.fn()}
        onRemoveBinding={vi.fn()}
      />,
    )
    expect(screen.getByText('书甲')).toBeTruthy()
    expect(screen.getByText('书乙')).toBeTruthy()
    // book1 has 'p1' in enabledPromptIds → checked
    const checks = screen.getAllByRole('checkbox')
    expect((checks[0] as HTMLInputElement).checked).toBe(true)
    expect((checks[1] as HTMLInputElement).checked).toBe(false)
  })

  it('calls onSetBinding with p1 removed when unchecking', async () => {
    const onSetBinding = vi.fn().mockResolvedValue(undefined)
    render(
      <BookBindingTab
        promptId="p1"
        books={[book('e1', 'b1', '书甲')]}
        bindings={[bind('e1', 'b1', ['p1', 'p2'])]}
        onSetBinding={onSetBinding}
        onRemoveBinding={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(onSetBinding).toHaveBeenCalledWith('e1', 'b1', ['p2']))
  })

  it('calls onSetBinding with p1 added when checking', async () => {
    const onSetBinding = vi.fn().mockResolvedValue(undefined)
    render(
      <BookBindingTab
        promptId="p1"
        books={[book('e2', 'b2', '书乙')]}
        bindings={[]}
        onSetBinding={onSetBinding}
        onRemoveBinding={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(onSetBinding).toHaveBeenCalledWith('e2', 'b2', ['p1']))
  })

  it('calls onSetBinding with empty array when last prompt unchecked', async () => {
    const onSetBinding = vi.fn().mockResolvedValue(undefined)
    render(
      <BookBindingTab
        promptId="p1"
        books={[book('e1', 'b1', '书甲')]}
        bindings={[bind('e1', 'b1', ['p1'])]}
        onSetBinding={onSetBinding}
        onRemoveBinding={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(onSetBinding).toHaveBeenCalledWith('e1', 'b1', []))
  })

  it('re-enables checkbox and shows error when onSetBinding rejects (bela #2)', async () => {
    const onSetBinding = vi.fn().mockRejectedValue(new Error('bind failed'))
    render(
      <BookBindingTab
        promptId="p1"
        books={[book('e1', 'b1', '书甲')]}
        bindings={[bind('e1', 'b1', ['p1'])]}
        onSetBinding={onSetBinding}
        onRemoveBinding={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(screen.getByText(/bind failed/)).toBeTruthy())
    // Checkbox is re-enabled (not disabled)
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(false)
  })

  it('shows empty state when no books', () => {
    render(
      <BookBindingTab
        promptId="p1"
        books={[]}
        bindings={[]}
        onSetBinding={vi.fn()}
        onRemoveBinding={vi.fn()}
      />,
    )
    expect(screen.getByText(/无书架书籍/)).toBeTruthy()
  })

  it('disables checkbox during saving', async () => {
    let resolveSave: () => void
    const onSetBinding = vi.fn().mockImplementation(() => new Promise<void>((r) => { resolveSave = r }))
    render(
      <BookBindingTab
        promptId="p1"
        books={[book('e1', 'b1', '书甲')]}
        bindings={[]}
        onSetBinding={onSetBinding}
        onRemoveBinding={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(onSetBinding).toHaveBeenCalled())
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true)
    resolveSave!()
  })
})
