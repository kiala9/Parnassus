import { useState } from 'react'
import {
  IconDiff,
  IconEdit,
  IconFolder,
  IconHistory,
  IconSideChat,
  IconTerminal,
} from '../icons'
import { DiffDivision } from './DiffDivision'
import { EditorDivision } from './EditorDivision'
import { FilesDivision } from './FilesDivision'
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
  const [active, setActive] = useState('transcript')

  return (
    <aside className="right-sidebar tabs-mode" aria-label="Right sidebar">
      <RsIconStrip divisions={DIVISIONS} active={active} onChange={setActive} />
      <div className="rs-pane-content">
        {active === 'transcript' && <TranscriptDivision activeSessionId={activeSessionId} />}
        {active === 'files' && <FilesDivision />}
        {active === 'editor' && <EditorDivision />}
        {active === 'diff' && <DiffDivision />}
        {active === 'history' && <SessionHistoryDivision activeSessionId={activeSessionId} />}
        {active === 'logs' && <LogsDivision />}
      </div>
    </aside>
  )
}
