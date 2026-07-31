import { NewBookWizard } from './NewBookWizard'
import { runWorkshopDirtyGuard } from '../canvas/outline-workshop/workshop-dirty-registry'
import type { FoundationBriefAnchor, Session } from '../../../../shared/session'
import { FOUNDATION_FUSION_STRATEGIES } from '../../../../shared/session'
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

function briefAnchorMarkdown(anchor: FoundationBriefAnchor): string {
  const fusion = anchor.fusion
  const fusionLines = fusion
    ? [
        `融合来源：${fusion.sourceOptions.map((source, index) => {
          const order = String.fromCharCode(65 + index)
          const detail = [
            source.description,
            source.consequence ? `代价：${source.consequence}` : '',
          ].filter(Boolean).join('；')
          return `${order}「${source.label}」${detail ? `（${detail}）` : ''}`
        }).join(' → ')}`,
        `融合关系：${FOUNDATION_FUSION_STRATEGIES[fusion.strategy].label}`,
        ...(fusion.instruction ? [`融合说明：${fusion.instruction}`] : []),
      ]
    : []
  return [
    `### ${anchor.label}`,
    anchor.value,
    ...fusionLines,
    ...(anchor.reason ? [`选择理由：${anchor.reason}`] : []),
  ].join('\n')
}

export function deriveBrief(session: Session): string {
  const brief = session.foundationInterview?.confirmedBrief
  if (brief) {
    const anchors = brief.anchors
      .map(briefAnchorMarkdown)
      .join('\n\n')
    return [
      '# Foundation Brief',
      `## 来源摘要\n${brief.sourceSummary}`,
      `## 连贯立项摘要\n${brief.narrativeSummary}`,
      `## 八轴决定\n${anchors}`,
      `## 否定偏好\n${brief.negativePreferences.length > 0 ? brief.negativePreferences.join('、') : '无'}`,
      `## 未决项\n${brief.unresolved.length > 0 ? brief.unresolved.join('、') : '无'}`,
    ].join('\n\n')
  }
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
  const handleAdopt = async (input: IpcRequest['book:create']): Promise<boolean> => {
    // P8-1 guardrail #21: adoptToBook fires a main-side book create +
    // current-book swap that ultimately remounts WorkshopProvider via
    // event:book-changed → useBook.refresh → setCurrent. Without this
    // guard, dirty editBuffers are dropped silently. Returning false
    // keeps the NewBookWizard modal open so the user can save their
    // edits and try again.
    if (!(await runWorkshopDirtyGuard())) return false
    const result = await window.muses?.session.adoptToBook(session.id, input)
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
      <div className="adopt-modal" onClick={(e) => e.stopPropagation()}>
        <div className="adopt-modal-header">
          <h2 className="adopt-modal-title">转为新书</h2>
          <p className="adopt-modal-hint">
            将草稿「{session.title}」升级为正式书籍
          </p>
        </div>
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
