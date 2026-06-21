interface NotesTabProps {
  readonly notes: string
  readonly onChange: (notes: string) => void
  readonly loading?: boolean
}

export function NotesTab({ notes, onChange, loading }: NotesTabProps) {
  return (
    <div className="ow-scratch-notes">
      <textarea
        className="ow-scratch-textarea"
        value={notes}
        onChange={(e) => onChange(e.target.value)}
        placeholder={loading ? '加载中...' : '写点什么...'}
        aria-label="Scratchpad 笔记"
        disabled={loading}
      />
    </div>
  )
}
