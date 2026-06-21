import { useCallback, useState } from 'react'
import { NotesTab } from './NotesTab.js'
import { IconChevronDown } from '../../../icons.js'

interface ScratchpadDrawerProps {
  readonly notes: string
  readonly onNotesChange: (notes: string) => void
  readonly loading?: boolean
  /** Retained for caller compatibility; Codex moved to its own CodexScreen. */
  readonly bookId?: string | null
}

export function ScratchpadDrawer({
  notes,
  onNotesChange,
  loading,
}: ScratchpadDrawerProps) {
  const [open, setOpen] = useState(false)
  const toggleOpen = useCallback(() => setOpen((o) => !o), [])

  return (
    <div className={`ow-scratch${open ? ' open' : ' closed'}`}>
      <div className="ow-scratch-bar" onClick={toggleOpen}>
        <button
          type="button"
          className="ow-scratch-grip"
          aria-expanded={open}
          aria-controls="ow-scratch-body"
          aria-label={open ? '收起 Scratchpad' : '展开 Scratchpad'}
          style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
        >
          <IconChevronDown style={{ transform: open ? 'rotate(180deg)' : 'none' }} />
        </button>
        <span className="ow-scratch-hint">Scratchpad — 随手记下灵感与设定</span>
      </div>
      {open && (
        <div
          id="ow-scratch-body"
          className="ow-scratch-body"
          role="region"
          aria-label="笔记内容"
        >
          <NotesTab notes={notes} onChange={onNotesChange} {...(loading ? { loading } : {})} />
        </div>
      )}
    </div>
  )
}
