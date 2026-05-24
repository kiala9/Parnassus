import { useState } from 'react'
import { IconX } from '../icons'

export interface SessionTabProps {
  title: string
  isActive: boolean
  onSelect: () => void
  onClose: () => void
}

export function SessionTab({ title, isActive, onSelect, onClose }: SessionTabProps) {
  const [hovered, setHovered] = useState(false)
  const showClose = isActive || hovered

  return (
    <button
      className={`tab${isActive ? ' tab-active' : ''}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={onSelect}
    >
      <span className="tab-title">{title}</span>
      <span
        className={`tab-close${showClose ? ' tab-close-show' : ''}`}
        role="button"
        tabIndex={-1}
        onMouseDown={(e) => {
          e.stopPropagation()
          e.preventDefault()
        }}
        onClick={(e) => {
          e.stopPropagation()
          onClose()
        }}
        aria-label="Close"
      >
        <IconX size={10} />
      </span>
    </button>
  )
}
