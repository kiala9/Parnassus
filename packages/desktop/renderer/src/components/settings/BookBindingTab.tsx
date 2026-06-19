import { useState } from 'react'
import { IconBook } from '../icons'
import type { BookshelfEntry } from '@muses/writing-contracts'
import type { BindingRow } from '../../hooks/use-template-manager'

export interface BookBindingTabProps {
  promptId: string
  books: BookshelfEntry[]
  bindings: BindingRow[]
  onSetBinding: (entryId: string, bookId: string, enabledPromptIds: string[]) => Promise<void>
  onRemoveBinding: (entryId: string) => Promise<void>
}

export function BookBindingTab({ promptId, books, bindings, onSetBinding, onRemoveBinding }: BookBindingTabProps) {
  const [savingEntryId, setSavingEntryId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handleToggle = async (book: BookshelfEntry) => {
    setError(null)
    const b = bindings.find((x) => x.entryId === book.entryId)
    const isCurrentlyChecked = b?.enabledPromptIds.includes(promptId) ?? false
    const ids = b ? b.enabledPromptIds.filter((id) => id !== promptId) : []
    if (!isCurrentlyChecked) ids.push(promptId)
    try {
      setSavingEntryId(book.entryId)
      await onSetBinding(book.entryId, book.bookId, ids)
    } catch (e) {
      setError(e instanceof Error ? e.message : '绑定失败')
    } finally {
      setSavingEntryId(null)
    }
  }

  if (books.length === 0) {
    return <div className="tm-bind-empty">无书架书籍，请先在书架导入书籍</div>
  }

  return (
    <div className="tm-bind-root">
      {error && <div className="tm-bind-error" role="alert">{error}</div>}
      <ul className="tm-bind-list" role="list">
        {books.map((book) => {
          const b = bindings.find((x) => x.entryId === book.entryId)
          const checked = b?.enabledPromptIds.includes(promptId) ?? false
          return (
            <li key={book.entryId} className="tm-bind-row">
              <input
                type="checkbox"
                className="tm-bind-check"
                checked={checked}
                disabled={savingEntryId === book.entryId}
                onChange={() => void handleToggle(book)}
                aria-label={`绑定 ${book.title}`}
              />
              <IconBook size={12} className="tm-bind-book-icon" />
              <span className="tm-bind-title">{book.title}</span>
              <span className="tm-bind-path">{book.path}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
