import { IconPlus } from '../icons'
import { useScratchSessions } from '../../hooks/use-scratch-sessions'
import { SidebarSection } from './SidebarSection'
import { FolderSessionItem } from './FolderSessionItem'
import type { SessionRef } from '../../../../shared/session'

export interface ScratchSectionProps {
  activeTabId: string | null
  onOpenSession: (ref: SessionRef) => void
  onNewScratch: () => void
  onRename: (id: string, newTitle: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onTogglePin: (id: string) => Promise<void> | void
}

export function ScratchSection({
  activeTabId,
  onOpenSession,
  onNewScratch,
  onRename,
  onDelete,
  onTogglePin,
}: ScratchSectionProps) {
  const { refs } = useScratchSessions()
  return (
    <SidebarSection
      title="草稿"
      action={
        <>
          <IconPlus size={11} /> 新建草稿
        </>
      }
      onAction={onNewScratch}
    >
      {refs.map((ref) => (
        <FolderSessionItem
          key={ref.id}
          id={ref.id}
          title={ref.title}
          timestamp={formatRelative(ref.updatedAt)}
          isActive={ref.id === activeTabId}
          pinned={!!ref.pinned}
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
