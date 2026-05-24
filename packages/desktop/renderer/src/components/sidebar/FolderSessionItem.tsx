export interface FolderSessionItemProps {
  title: string
  timestamp: string
  isActive?: boolean
}

export function FolderSessionItem({ title, timestamp, isActive = false }: FolderSessionItemProps) {
  return (
    <button className={`fsess-item${isActive ? ' fsess-item-active' : ''}`}>
      <span className="fsess-title">{title}</span>
      <span className="fsess-time">{timestamp}</span>
    </button>
  )
}
