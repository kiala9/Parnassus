import type { ReasoningEffort } from '../../../../shared/session'
import { reasoningLabel } from '../../utils/model-selection'
import { ChipMenu, CmItem } from './ChipMenu'

const REASONING_COPY: Record<ReasoningEffort, string> = {
  default: '使用 provider 默认行为',
  none: '关闭额外推理',
  minimal: '直觉响应，最快',
  low: '轻量推理',
  medium: '平衡速度与质量',
  high: '深度推理，较慢',
  xhigh: '更强推理，成本更高',
  max: '最高推理预算',
}

export interface ReasoningMenuProps {
  efforts: ReasoningEffort[]
  selected?: ReasoningEffort | undefined
  onSelect: (effort: ReasoningEffort) => void
}

export function ReasoningMenu({ efforts, selected, onSelect }: ReasoningMenuProps) {
  return (
    <ChipMenu title="推理调度">
      {efforts.length === 0 ? (
        <CmItem
          label="未提供可选推理档位"
          sub="当前请求将使用 provider 默认行为"
        />
      ) : (
        efforts.map((effort) => (
          <CmItem
            key={effort}
            label={reasoningLabel(effort)}
            sub={REASONING_COPY[effort]}
            selected={effort === selected}
            onClick={() => onSelect(effort)}
          />
        ))
      )}
    </ChipMenu>
  )
}
