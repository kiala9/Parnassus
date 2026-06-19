import { PinnedSection } from '@muses/desktop'

const refs = [
  { id: '1', title: '大纲：卷一至卷三', updatedAt: new Date(Date.now() - 3600000).toISOString() },
  { id: '2', title: '修仙境界设定', updatedAt: new Date(Date.now() - 86400000 * 2).toISOString() }
] as any

export const Standard = () => (
  <PinnedSection pinnedRefs={refs} activeTabId="1" onOpenSession={() => {}} onRename={async () => {}} onDelete={async () => {}} onTogglePin={() => {}} />
)
