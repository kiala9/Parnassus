import { IconPlus } from '../icons'
import { useBook } from '../../hooks/use-book'
import { SidebarSection } from './SidebarSection'
import { WorkspaceFolder } from './WorkspaceFolder'
import type { SessionRef } from '../../../../shared/session'

export interface WorkspacesSectionProps {
  onOpenSession: (ref: SessionRef) => void
  onNewBook: () => void
}

export function WorkspacesSection({ onOpenSession, onNewBook }: WorkspacesSectionProps) {
  const { recent, current } = useBook()
  return (
    <SidebarSection
      title="书籍"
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
          onOpenSession={onOpenSession}
        />
      ))}
    </SidebarSection>
  )
}
