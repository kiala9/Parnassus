import { useState } from 'react'
import { IconQuote, IconX } from '../icons'

export interface QuoteAttachProps {
  text: string
  onRemove?: () => void
}

export function QuoteAttach({ text, onRemove }: QuoteAttachProps) {
  const [open, setOpen] = useState(false)
  const [hover, setHover] = useState(false)
  const preview = text.length > 22 ? `${text.slice(0, 22)}…` : text

  return (
    <div className={`qa-host${open ? ' qa-open' : ''}`}>
      {open && (
        <div className="qa-preview">
          <div className="qa-preview-text">{text}</div>
        </div>
      )}
      <div
        className="qa-chip-wrap"
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
      >
        <button
          className={`qa-chip${open ? ' qa-chip-open' : ''}`}
          onClick={() => setOpen((o) => !o)}
          aria-label="Quoted text"
        >
          <IconQuote size={14} />
        </button>
        {open && (
          <button
            className="qa-remove"
            onClick={(e) => {
              e.stopPropagation()
              onRemove?.()
            }}
            aria-label="Remove"
          >
            <IconX size={8} />
          </button>
        )}
        {hover && !open && (
          <div className="qa-tooltip">
            <span className="qa-tooltip-text">{preview}</span>
            <span className="qa-tooltip-hint">Click to preview</span>
          </div>
        )}
      </div>
    </div>
  )
}
