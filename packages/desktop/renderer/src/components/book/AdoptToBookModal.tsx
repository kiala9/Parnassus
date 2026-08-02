import { useState } from 'react'
import { NewBookWizard } from './NewBookWizard'
import { runWorkshopDirtyGuard } from '../canvas/outline-workshop/workshop-dirty-registry'
import type { Session } from '../../../../shared/session'
import { renderFoundationBriefMarkdown } from '../../../../shared/foundation-brief-markdown'
import type { BookSummary, IpcRequest } from '../../../../shared/ipc-contract'

export interface AdoptToBookModalProps {
  session: Session
  onClose: () => void
  /**
   * MUST be App.tsx's `useBook().refresh` — not a fresh `useBook()` instance.
   * Each `useBook()` call has independent local state; refreshing a modal-owned
   * instance does not propagate to App's sidebar / scope-derivation state.
   * See P2-6 hotfix.
   */
  onBookRefresh: () => Promise<void>
}

function activeFoundationBrief(session: Session) {
  const lifecycle = session.foundationInterview?.briefLifecycle
  const confirmation = lifecycle?.view.activeConfirmation
  const artifact = confirmation
    ? lifecycle?.artifacts.find((candidate) =>
        candidate.ref.briefId === confirmation.briefRef.briefId
        && candidate.ref.revision === confirmation.briefRef.revision
        && candidate.ref.contentHash === confirmation.briefRef.contentHash)
    : undefined
  return lifecycle && confirmation && artifact
    ? { lifecycle, confirmation, artifact }
    : undefined
}

export function deriveBrief(session: Session): string {
  const brief = activeFoundationBrief(session)?.artifact.brief
    ?? session.foundationInterview?.confirmedBrief
  if (brief) return renderFoundationBriefMarkdown(brief)
  const concat = session.messages
    .map((m) => `[${m.role}] ${m.content}`)
    .join('\n\n')
  return concat.length > 1500 ? concat.slice(0, 1500) + '...' : concat
}

async function preWriteBookUiState(
  book: BookSummary,
  sessionId: string,
): Promise<void> {
  await window.muses?.uiState.write(
    { kind: 'book', bookId: book.bookId },
    { openTabs: [sessionId], activeTabId: sessionId },
  )
}

export function AdoptToBookModal({
  session,
  onClose,
  onBookRefresh,
}: AdoptToBookModalProps) {
  const [foundationConflict, setFoundationConflict] = useState(false)
  const handleAdopt = async (input: IpcRequest['book:create']): Promise<boolean> => {
    // P8-1 guardrail #21: adoptToBook fires a main-side book create +
    // current-book swap that ultimately remounts WorkshopProvider via
    // event:book-changed → useBook.refresh → setCurrent. Without this
    // guard, dirty editBuffers are dropped silently. Returning false
    // keeps the NewBookWizard modal open so the user can save their
    // edits and try again.
    if (!(await runWorkshopDirtyGuard())) return false
    const foundation = activeFoundationBrief(session)
    let result
    try {
      result = await window.muses?.session.adoptToBook(
        session.id,
        input,
        foundation
          ? {
              expectedBriefId: foundation.artifact.ref.briefId,
              basisFingerprint: foundation.lifecycle.liveBasis.fingerprint,
              expectedBasisRevision: foundation.lifecycle.liveBasis.revision,
              expectedConfirmationId: foundation.confirmation.confirmationId,
              idempotencyKey: globalThis.crypto?.randomUUID?.()
                ?? `adopt-${session.id}-${Date.now()}`,
            }
          : undefined,
      )
    } catch (error) {
      if (error instanceof Error && error.message.includes('Foundation Brief')) {
        setFoundationConflict(true)
      }
      throw error
    }
    if (!result) throw new Error('adopt-to-book IPC returned no result')
    // Pre-write target book's ui-state so useTabs(newScope) finds the adopted
    // session already active when it reads from disk after scope re-derives.
    try {
      await preWriteBookUiState(result.book, result.sessionId)
    } catch (err) {
      // best-effort; sidebar still surfaces the adopted session
      console.warn('[adopt] preWriteBookUiState failed:', err)
    }
    await onBookRefresh()
    return true
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="adopt-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="adopt-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="adopt-modal-header">
          <h2 id="adopt-modal-title" className="adopt-modal-title">转为新书</h2>
          <p className="adopt-modal-hint">
            将草稿「{session.title}」升级为正式书籍
          </p>
        </div>
        {foundationConflict && (
          <div className="adopt-foundation-conflict" role="alert">
            <span>Foundation Brief 状态已经变化，请先返回对话复核旧稿或更新 Brief。</span>
            <button type="button" onClick={onClose}>关闭并复核 Brief</button>
          </div>
        )}
        <NewBookWizard
          onCreated={onClose}
          onCreate={handleAdopt}
          initialBookTitle={session.title === 'untitled' ? '' : session.title}
          initialBrief={deriveBrief(session)}
          submitLabel="升级为书籍"
        />
      </div>
    </div>
  )
}
