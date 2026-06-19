import { NavItem, IconSearch, IconPlus, IconTrash } from '@muses/desktop'

export const Default = () => <NavItem icon={<IconSearch />} label="全局搜索" />
export const Active = () => <NavItem icon={<IconPlus />} label="新建章节" isActive={true} />
export const Menu = () => (
  <div style={{ width: 236, display: 'flex', flexDirection: 'column', gap: 2 }}>
    <NavItem icon={<IconSearch />} label="全局搜索" isActive={true} />
    <NavItem icon={<IconPlus />} label="新建章节" />
    <NavItem icon={<IconTrash />} label="回收站" />
  </div>
)
