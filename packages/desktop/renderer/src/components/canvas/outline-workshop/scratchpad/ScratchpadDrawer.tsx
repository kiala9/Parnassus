import { useCallback, useState, type KeyboardEvent } from 'react'
import { NotesTab } from './NotesTab.js'
import { CodexTab } from './CodexTab.js'
import { IconChevronDown } from '../../../icons.js'

type ScratchpadTab = 'notes' | 'codex'

interface ScratchpadDrawerProps {
  readonly notes: string
  readonly onNotesChange: (notes: string) => void
  readonly loading?: boolean
  readonly bookId?: string | null
}

export function ScratchpadDrawer({
  notes,
  onNotesChange,
  loading,
  bookId = null,
}: ScratchpadDrawerProps) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<ScratchpadTab>('notes')

  const toggleOpen = useCallback(() => setOpen((o) => !o), [])


  return (
    <div className={`ow-scratch${open ? ' open' : ' closed'}`}>
      <div
        className="ow-scratch-bar"
        onClick={toggleOpen}
      >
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
        <div
          className="ow-scratch-tabs"
          onClick={(e) => e.stopPropagation()}
          role="tablist"
          aria-label="Scratchpad 标签"
        >
          {(['notes', 'codex'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              className={`ow-scratch-tab${tab === t ? ' active' : ''}`}
              onClick={() => {
                setTab(t)
                setOpen(true)
              }}
            >
              {t === 'notes' ? '笔记' : 'Codex'}
            </button>
          ))}
        </div>
        <span className="ow-scratch-hint">Scratchpad — 随手记下灵感与设定</span>
      </div>
      {open && (
        <div
          id="ow-scratch-body"
          className="ow-scratch-body"
          role="region"
          aria-label={tab === 'notes' ? '笔记内容' : 'Codex 内容'}
        >
          {tab === 'notes' ? (
            <NotesTab notes={notes} onChange={onNotesChange} {...(loading ? { loading } : {})} />
          ) : (
            <CodexTab bookId={bookId} />
          )}
        </div>
      )}
    </div>
  )
}
