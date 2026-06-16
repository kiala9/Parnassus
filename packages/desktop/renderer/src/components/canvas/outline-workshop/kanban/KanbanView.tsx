import { useMemo } from 'react'
import { KanbanAmbient } from './KanbanAmbient.js'
import { KanbanCard } from './KanbanCard.js'
import type { OutlineDocument } from '@muses/writing-contracts'

interface KanbanViewProps {
  readonly doc: OutlineDocument
  readonly onStartPlanning?: (nodeId: string) => void
  readonly onOpenEditor?: (nodeId: string) => void
  readonly onSendToChat?: (nodeId: string) => void
  readonly onAddChapter?: () => void
}

export function KanbanView({
  doc,
  onStartPlanning,
  onOpenEditor,
  onSendToChat,
  onAddChapter,
}: KanbanViewProps) {
  const chapters = useMemo(() => {
    const root = doc.nodes[doc.rootId]
    if (!root) return []
    const result: string[] = []
    for (const volId of root.children) {
      const vol = doc.nodes[volId]
      if (!vol) continue
      if (vol.type === 'volume') {
        for (const chId of vol.children) {
          if (doc.nodes[chId]?.type === 'chapter') result.push(chId)
        }
      } else if (vol.type === 'chapter') {
        result.push(volId)
      }
    }
    return result
  }, [doc])

  return (
    <div className="ow-kb-scroll">
      <div className="ow-kb-track">
        <KanbanAmbient />
        {chapters.map((chId) => {
          const node = doc.nodes[chId]
          if (!node) return null
          const cardProps = {
            node,
            ...(onStartPlanning ? { onStartPlanning } : {}),
            ...(onOpenEditor ? { onOpenEditor } : {}),
            ...(onSendToChat ? { onSendToChat } : {}),
          }
          return <KanbanCard key={chId} {...cardProps} />
        })}
        {onAddChapter && (
          <button
            type="button"
            className="ow-kb-add"
            aria-label="新章节"
            onClick={onAddChapter}
          >
            <span style={{ fontSize: 24 }} aria-hidden="true">+</span>
            <span>新章节</span>
          </button>
        )}
      </div>
    </div>
  )
}
