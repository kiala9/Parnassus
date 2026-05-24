import { ChipMenu, CmItem, CmSection } from './ChipMenu'
import { IconSearch, IconSparkle } from '../icons'

export function ModelMenu() {
  return (
    <ChipMenu>
      <div className="cm-search">
        <IconSearch size={11} />
        <input placeholder="搜索模型..." />
      </div>
      <CmSection title="最近使用">
        <CmItem
          icon={<IconSparkle size={11} />}
          label="DeepSeek V4 Flash Free"
          sub="Free · 快速响应"
          selected
        />
        <CmItem icon={<IconSparkle size={11} />} label="Claude Sonnet 4.5" sub="Anthropic · 200k ctx" />
        <CmItem icon={<IconSparkle size={11} />} label="GPT-5 Pro" sub="OpenAI · 128k ctx" />
      </CmSection>
      <CmSection title="全部">
        <CmItem label="Claude Opus 4" sub="Anthropic · 200k" />
        <CmItem label="Gemini 2.5 Pro" sub="Google · 1M ctx" />
        <CmItem label="DeepSeek R1" sub="DeepSeek · reasoning" />
      </CmSection>
    </ChipMenu>
  )
}
