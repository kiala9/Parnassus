import { useCallback, useState, type KeyboardEvent } from 'react'
import { NotesTab } from './NotesTab.js'

type ScratchpadTab = 'notes' | 'codex'

interface ScratchpadDrawerProps {
  readonly notes: string
  readonly onNotesChange: (notes: string) => void
  readonly loading?: boolean
}

export function ScratchpadDrawer({
  notes,
  onNotesChange,
  loading,
}: ScratchpadDrawerProps) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<ScratchpadTab>('notes')

  const toggleOpen = useCallback(() => setOpen((o) => !o), [])

  // The outer bar reads as a button (click toggles open state) but
  // it can't be a real <button> because the tab strip lives inside it
  // and HTML forbids nested buttons. Render the bar as a div with
  // role=button + keyboard handling and let the tabs and toggle grip
  // be proper <button>s.
  const handleBarKey = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        toggleOpen()
      }
    },
    [toggleOpen],
  )

  return (
    <div className={`ow-scratch${open ? ' open' : ' closed'}`}>
      <div
        className="ow-scratch-bar"
        role="button"
        tabIndex={0}
        onClick={toggleOpen}
        onKeyDown={handleBarKey}
        aria-expanded={open}
        aria-controls="ow-scratch-body"
        aria-label={open ? '收起 Scratchpad' : '展开 Scratchpad'}
      >
        <span className="ow-scratch-grip" aria-hidden="true">▾</span>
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
            <div className="ow-scratch-codex-placeholder">
              Codex 速览 — 敬请期待 P8-2
            </div>
          )}
        </div>
      )}
    </div>
  )
}
