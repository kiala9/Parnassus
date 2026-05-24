export interface FolderSessionItemProps {
  id: string
  title: string
  timestamp: string
  isActive?: boolean
  onClick: (id: string) => void
}

export function FolderSessionItem({
  id,
  title,
  timestamp,
  isActive = false,
  onClick,
}: FolderSessionItemProps) {
  return (
    <button
      className={`fsess-item${isActive ? ' fsess-item-active' : ''}`}
      onClick={() => onClick(id)}
    >
      <span className="fsess-title">{title}</span>
      <span className="fsess-time">{timestamp}</span>
    </button>
  )
}
