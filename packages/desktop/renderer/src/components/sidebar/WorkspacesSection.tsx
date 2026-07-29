import { IconPlus } from '../icons'
import { useBook } from '../../hooks/use-book'
import { SidebarSection } from './SidebarSection'
import { WorkspaceFolder } from './WorkspaceFolder'
import type { SessionRef } from '../../../../shared/session'

export interface WorkspacesSectionProps {
  activeTabId: string | null
  onOpenSession: (ref: SessionRef) => void
  onNewBook: () => void
  onOpenBookshelf?: () => void
  onRename: (id: string, newTitle: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onTogglePin: (id: string) => Promise<void> | void
}

export function WorkspacesSection({
  activeTabId,
  onOpenSession,
  onNewBook,
  onOpenBookshelf,
  onRename,
  onDelete,
  onTogglePin,
}: WorkspacesSectionProps) {
  const { recent, current } = useBook()
  return (
    <SidebarSection
      title="书架"
      titleActionLabel="打开书架"
      {...(onOpenBookshelf !== undefined ? { onTitleClick: onOpenBookshelf } : {})}
      action={
        <>
          <IconPlus size={11} /> 新建书籍
        </>
      }
      onAction={onNewBook}
    >
      {recent.map((book) => (
        <WorkspaceFolder
          key={book.bookId}
          bookId={book.bookId}
          bookPath={book.path}
          name={book.bookTitle}
          isActiveBook={current?.bookId === book.bookId}
          activeTabId={activeTabId}
          onOpenSession={onOpenSession}
          onRename={onRename}
          onDelete={onDelete}
          onTogglePin={onTogglePin}
        />
      ))}
    </SidebarSection>
  )
}
