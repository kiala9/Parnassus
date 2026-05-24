import { ChipMenu, CmItem } from './ChipMenu'
import { IconPlus } from '../icons'

export interface McpMenuProps {
  align?: 'left' | 'right'
}

export function McpMenu({ align = 'right' }: McpMenuProps) {
  return (
    <ChipMenu
      title="MCP Servers"
      align={align}
      footer={
        <button className="cm-footer-link">
          <IconPlus size={11} /> 添加 MCP Server
        </button>
      }
    >
      <CmItem icon={<span className="mcp-dot mcp-on" />} label="filesystem" sub="12 tools · 已连接" />
      <CmItem icon={<span className="mcp-dot mcp-on" />} label="github" sub="8 tools · 已连接" />
      <CmItem icon={<span className="mcp-dot mcp-on" />} label="fetch" sub="3 tools · 已连接" />
      <CmItem icon={<span className="mcp-dot mcp-off" />} label="playwright" sub="未启用" />
    </ChipMenu>
  )
}
