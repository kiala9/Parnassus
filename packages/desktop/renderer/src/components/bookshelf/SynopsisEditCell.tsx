import { useState, useRef, useEffect } from 'react'
import { IconCheck, IconEdit, IconX } from '../icons'

export interface SynopsisEditCellProps {
  synopsis: string | undefined
  onSave: (text: string) => Promise<void>
}

export function SynopsisEditCell({ synopsis, onSave }: SynopsisEditCellProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(synopsis ?? '')
  const [saving, setSaving] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (editing) {
      setDraft(synopsis ?? '')
      textareaRef.current?.focus()
    }
  }, [editing, synopsis])

  const handleSave = async () => {
    setSaving(true)
    try {
      await onSave(draft.trim())
      setEditing(false)
    } finally {
      setSaving(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      void handleSave()
    }
    if (e.key === 'Escape') {
      setEditing(false)
    }
  }

  if (editing) {
    return (
      <div className="sec-edit-wrap" data-testid="synopsis-edit-cell">
        <textarea
          ref={textareaRef}
          className="sec-textarea"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={3}
          aria-label="编辑简介"
          placeholder="输入简介…"
          disabled={saving}
        />
        <div className="sec-actions">
          <button
            className="sec-save-btn"
            onClick={() => void handleSave()}
            disabled={saving}
            aria-label="保存简介"
          >
            <IconCheck size={12} />
          </button>
          <button
            className="sec-cancel-btn"
            onClick={() => setEditing(false)}
            disabled={saving}
            aria-label="取消编辑"
          >
            <IconX size={12} />
          </button>
        </div>
      </div>
    )
  }

  return (
    <button
      className="sec-display"
      onClick={() => setEditing(true)}
      aria-label={synopsis ? '编辑简介' : '添加简介'}
      data-testid="synopsis-edit-cell"
    >
      {synopsis ? (
        <span className="sec-synopsis-text">{synopsis}</span>
      ) : (
        <span className="sec-add-prompt">添加简介</span>
      )}
      <IconEdit size={10} className="sec-pencil" aria-hidden="true" />
    </button>
  )
}
