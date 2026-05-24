import { SidebarSection } from './SidebarSection'
import { FolderSessionItem } from './FolderSessionItem'
import type { SessionRef } from '../../../../shared/session'

export interface PinnedSectionProps {
  pinnedRefs: SessionRef[]
  activeTabId: string | null
  onOpenSession: (ref: SessionRef) => void
  onRename: (id: string, newTitle: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onTogglePin: (id: string) => Promise<void> | void
}

export function PinnedSection({
  pinnedRefs,
  activeTabId,
  onOpenSession,
  onRename,
  onDelete,
  onTogglePin,
}: PinnedSectionProps) {
  if (pinnedRefs.length === 0) return null

  return (
    <SidebarSection title="置顶">
      {pinnedRefs.map((ref) => (
        <FolderSessionItem
          key={ref.id}
          id={ref.id}
          title={ref.title}
          timestamp={formatRelative(ref.updatedAt)}
          isActive={ref.id === activeTabId}
          pinned={true}
          onClick={() => onOpenSession(ref)}
          onRename={onRename}
          onDelete={onDelete}
          onTogglePin={onTogglePin}
        />
      ))}
    </SidebarSection>
  )
}

function formatRelative(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime()
  const min = Math.floor(ms / 60000)
  if (min < 60) return `${min}分钟`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}小时`
  const day = Math.floor(hr / 24)
  return `${day}天`
}
