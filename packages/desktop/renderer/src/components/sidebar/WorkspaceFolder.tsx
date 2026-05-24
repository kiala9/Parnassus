import { useState } from 'react'
import { IconChevronDown, IconChevronRight, IconFolder, IconPlus } from '../icons'
import { FolderSessionItem } from './FolderSessionItem'
import type { WorkspaceSession } from '../../mock-data'

export interface WorkspaceFolderProps {
  name: string
  sessions: WorkspaceSession[]
  defaultOpen?: boolean
}

export function WorkspaceFolder({ name, sessions, defaultOpen = true }: WorkspaceFolderProps) {
  const [open, setOpen] = useState(defaultOpen)

  return (
    <div className="ws-folder">
      <button className="ws-folder-header" onClick={() => setOpen((o) => !o)}>
        <span className="ws-folder-chevron">
          {open ? <IconChevronDown size={11} /> : <IconChevronRight size={11} />}
        </span>
        <span className="ws-folder-icon">
          <IconFolder size={15} />
        </span>
        <span className="ws-folder-name">{name}</span>
      </button>
      {open && (
        <div className="ws-folder-body">
          {sessions.map((s, i) => (
            <FolderSessionItem
              key={i}
              title={s.title}
              timestamp={s.timestamp}
              {...(s.isActive !== undefined ? { isActive: s.isActive } : {})}
            />
          ))}
          <button className="ws-folder-add">
            <IconPlus size={11} />
            <span>新建会话</span>
          </button>
        </div>
      )}
    </div>
  )
}
