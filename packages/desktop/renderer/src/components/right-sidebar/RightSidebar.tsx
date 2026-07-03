import { useEffect } from 'react'
import {
  type RunIndexEntry,
} from '@muses/writing-contracts'
import {
  IconDiff,
  IconEdit,
  IconFolder,
  IconHistory,
  IconSideChat,
  IconTerminal,
} from '../icons'
import { useBook } from '../../hooks/use-book'
import { useEditorTabsContext } from '../../hooks/use-editor-tabs'
import { useRunTabsContext } from '../../hooks/use-run-tabs'
import { useRightSidebar } from '../../hooks/use-right-sidebar'
import { DiffDivision } from './DiffDivision'
import { EditorDivision } from './EditorDivision'
import { FilesDivision, type SelectedFile } from './FilesDivision'
import { LogsDivision } from './LogsDivision'
import { RsIconStrip, type RsDivisionMeta } from './RsIconStrip'
import { SessionHistoryDivision } from './SessionHistoryDivision'
import { TranscriptDivision } from './TranscriptDivision'

const DIVISIONS: RsDivisionMeta[] = [
  { id: 'transcript', title: 'Transcript', icon: <IconSideChat size={14} /> },
  { id: 'files', title: 'Files', icon: <IconFolder size={14} /> },
  { id: 'editor', title: 'Editor', icon: <IconEdit size={14} /> },
  { id: 'diff', title: 'Diff', icon: <IconDiff size={14} /> },
  { id: 'history', title: 'Session History', icon: <IconHistory size={14} /> },
  { id: 'logs', title: 'Logs', icon: <IconTerminal size={14} /> },
]

export interface RightSidebarProps {
  activeSessionId: string | null
}

export function RightSidebar({ activeSessionId }: RightSidebarProps) {
  const { active, setActive } = useRightSidebar()
  const { current } = useBook()
  const bookId = current?.bookId ?? null
  const { openFile } = useEditorTabsContext()
  const { openRun } = useRunTabsContext()

  // When any subtree surfaces a run (parnassus:open-run — e.g. 止血 routing of a
  // gate-phase staged run, the chat consent card's 查看, etc.), bring the
  // Transcript division forward so the run (and its staged 清除/purge banner) is
  // visible. RunTabsProvider already adds/activates the tab; this only flips the
  // division. Mirrors handleSelectRun's setActive('transcript').
  useEffect(() => {
    const onOpenRun = (): void => setActive('transcript')
    window.addEventListener('parnassus:open-run', onOpenRun)
    return () => window.removeEventListener('parnassus:open-run', onOpenRun)
  }, [setActive])

  const handleSelectFile = (file: SelectedFile): void => {
    let relPath: string
    let title: string
    switch (file.kind) {
      case 'chapter':
        relPath = file.relPath
        title = `第 ${String(file.chapter).padStart(4, '0')} 章 · ${file.title?.trim() || 'text.md'}`
        break
      case 'truth':
        relPath = file.relPath
        title = `truth.json · ${String(file.chapter).padStart(4, '0')}`
        break
      case 'setting-bookbible':
        relPath = `${file.section.sourcePath}#section=${file.section.section}`
        title = `${file.section.section} · draft-${file.section.draftIndex}`
        break
      case 'setting-top-md':
        relPath = file.relPath
        title = file.filename
        break
    }
    openFile({ relPath, title })
    setActive('editor')
  }

  const handleSelectRun = (entry: RunIndexEntry): void => {
    openRun(entry)
    setActive('transcript')
  }

  return (
    <aside className="right-sidebar tabs-mode" aria-label="Right sidebar">
      <RsIconStrip
        divisions={DIVISIONS}
        active={active}
        onChange={(id) => setActive(id as typeof active)}
      />
      <div className="rs-pane-content">
        {/* Bug 1 (keep-alive): the transcript holds live-run state (streaming
            text + thinking-token counter) in component-local state inside
            useRunEvents. Conditionally unmounting it on every division switch
            reset that state (counter → 0, streaming truncated) because the
            live subscription re-subscribes from scratch with no backfill.
            Keep it mounted and hide it with CSS instead so a running chapter
            keeps accumulating while the user is on another division. */}
        <div className={`rs-keepalive${active === 'transcript' ? '' : ' rs-hidden'}`}>
          <TranscriptDivision {...(current?.bookId ? { currentBookId: current.bookId } : {})} />
        </div>
        {active === 'files' && <FilesDivision onSelectFile={handleSelectFile} />}
        {active === 'editor' && <EditorDivision bookId={bookId} />}
        {active === 'diff' && <DiffDivision />}
        {active === 'history' && (
          <SessionHistoryDivision activeSessionId={activeSessionId} onSelectRun={handleSelectRun} />
        )}
        {active === 'logs' && <LogsDivision />}
      </div>
    </aside>
  )
}
