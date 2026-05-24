import { ChipMenu, CmItem } from './ChipMenu'

export function ReasoningMenu() {
  return (
    <ChipMenu title="推理调度">
      <CmItem label="Minimal" sub="直觉响应，几乎不思考" />
      <CmItem label="Low" sub="简短推理" />
      <CmItem label="默认" sub="平衡速度与质量" selected />
      <CmItem label="High" sub="深度推理，较慢" />
    </ChipMenu>
  )
}
