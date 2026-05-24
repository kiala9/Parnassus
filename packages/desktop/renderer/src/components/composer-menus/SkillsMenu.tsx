import { ChipMenu, CmItem } from './ChipMenu'
import { IconSparkle } from '../icons'

export interface SkillsMenuProps {
  align?: 'left' | 'right'
}

export function SkillsMenu({ align = 'right' }: SkillsMenuProps) {
  return (
    <ChipMenu
      title="当前 Skills"
      align={align}
      footer={<button className="cm-footer-link">管理 Skills →</button>}
    >
      <CmItem
        icon={<IconSparkle size={11} />}
        label="节奏分析师"
        sub="识别叙事节奏断点"
        status={<span className="skill-pill skill-pill-on">打开</span>}
      />
      <CmItem
        icon={<IconSparkle size={11} />}
        label="文风审校"
        sub="风格一致性检查"
        status={<span className="skill-pill">关闭</span>}
      />
      <CmItem
        icon={<IconSparkle size={11} />}
        label="人物原型师"
        sub="人物原型分析"
        status={<span className="skill-pill">关闭</span>}
      />
      <CmItem
        icon={<IconSparkle size={11} />}
        label="章节结构师"
        sub="三幕 / 起承转合"
        status={<span className="skill-pill skill-pill-on">打开</span>}
      />
    </ChipMenu>
  )
}
