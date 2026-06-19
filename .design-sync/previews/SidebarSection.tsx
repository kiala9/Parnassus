import { SidebarSection } from '@muses/desktop'
import { IconSearch } from '@muses/desktop'

export const Standard = () => (
  <SidebarSection title="修仙世界观设定">
    <div style={{ color: 'var(--text-2)', padding: '0 8px' }}>灵根设定、宗门等级、修仙境界</div>
  </SidebarSection>
)

export const WithAction = () => (
  <SidebarSection title="大纲设计" action={<IconSearch size={12} />} onAction={() => {}}>
    <div style={{ color: 'var(--text-2)', padding: '0 8px' }}>卷一：潜龙在渊</div>
  </SidebarSection>
)
