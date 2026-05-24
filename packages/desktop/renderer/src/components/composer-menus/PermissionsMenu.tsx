import { ChipMenu, CmItem } from './ChipMenu'

export interface PermissionsMenuProps {
  align?: 'left' | 'right'
}

export function PermissionsMenu({ align = 'right' }: PermissionsMenuProps) {
  return (
    <ChipMenu
      title="工具权限"
      align={align}
      footer={<button className="cm-footer-link">查看工具列表 →</button>}
    >
      <CmItem label="Ask every time" sub="每个工具调用都询问" selected />
      <CmItem label="Auto-approve" sub="自动批准所有工具" />
      <CmItem label="Read-only" sub="只允许只读操作" />
      <CmItem label="Custom..." sub="逐工具单独设置" />
    </ChipMenu>
  )
}
