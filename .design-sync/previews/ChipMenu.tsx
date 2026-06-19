import { ChipMenu, CmItem, CmSection } from '@muses/desktop'
import { IconSparkle, IconFolder } from '@muses/desktop'

const Wrapper = ({ children }: { children: any }) => (
  <div style={{ position: 'relative', width: 240, height: 240 }}>
    <div style={{ position: 'absolute', bottom: 20, left: 20, right: 20 }}>
      {children}
    </div>
  </div>
)

export const Standard = () => (
  <Wrapper>
    <ChipMenu title="角色设定">
      <CmSection title="主线角色">
        <CmItem label="林冲" sub="八十万禁军教头" selected icon={<IconSparkle size={11} />} />
        <CmItem label="鲁智深" sub="花和尚" />
      </CmSection>
    </ChipMenu>
  </Wrapper>
)

export const WithFooter = () => (
  <Wrapper>
    <ChipMenu title="写作助手" footer={<button className="cm-footer-link">配置技能 →</button>}>
      <CmItem label="场景扩写" sub="补充细节描写和环境烘托" icon={<IconFolder size={11} />} />
      <CmItem label="对话润色" sub="使其符合角色性格" icon={<IconFolder size={11} />} />
    </ChipMenu>
  </Wrapper>
)

export const AlignRight = () => (
  <Wrapper>
    <ChipMenu align="right">
      <CmItem label="大纲检视" status="10 建议" />
      <CmItem label="时间线冲突检查" status="已通过" />
    </ChipMenu>
  </Wrapper>
)
