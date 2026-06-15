import { describe, expect, it } from 'vitest'
import { buildBibleSummary } from './bible-summary'
import type { BibleContent } from './bible-types'

function bible(overrides: Partial<BibleContent> = {}): BibleContent {
  return {
    storyFrame: '现代都市警匪悬疑。第二句扩展世界设定。',
    volumeMap: [
      '## 第1卷 疑点系统',
      'Objective: 建立核心悬念',
      '',
      '## 第2卷 暗线',
      'Objective: 扩大敌我关系',
    ].join('\n'),
    roles: [
      '### 林述',
      '主角，擅长归纳。',
      '',
      '### 赵警官',
      '刑警，务实。',
    ].join('\n'),
    bookRules: ['推理规则: 线索必须公平出现', '证据链: 每次反转要有前置证据'].join('\n'),
    pendingHooks: ['- 林述收到匿名短信', '- 旧案档案缺页'].join('\n'),
    ...overrides,
  }
}

describe('buildBibleSummary', () => {
  it('includes all five fields with character counts', () => {
    const content = bible()
    const summary = buildBibleSummary(content)

    expect(summary).toContain('世界设定 (storyFrame)')
    expect(summary).toContain('卷纲 (volumeMap)')
    expect(summary).toContain('角色 (roles)')
    expect(summary).toContain('规则 (bookRules)')
    expect(summary).toContain('伏笔 (pendingHooks)')
    expect(summary).toContain(content.storyFrame.length.toString())
  })

  it('includes first-line previews for each field', () => {
    const summary = buildBibleSummary(bible())

    expect(summary).toContain('现代都市警匪悬疑')
    expect(summary).toContain('## 第1卷 疑点系统')
    expect(summary).toContain('### 林述')
    expect(summary).toContain('推理规则: 线索必须公平出现')
    expect(summary).toContain('- 林述收到匿名短信')
  })

  it('includes parseable sub-item counts and names or keys', () => {
    const summary = buildBibleSummary(bible())

    expect(summary).toContain('2卷：第1卷 疑点系统 / 第2卷 暗线')
    expect(summary).toContain('2人：林述 / 赵警官')
    expect(summary).toContain('2条：推理规则 / 证据链')
    expect(summary).toContain('2条')
  })

  it('includes read_section tool usage instructions', () => {
    const summary = buildBibleSummary(bible())

    expect(summary).toContain('使用 `read_section` 工具获取任意 section 的详细内容')
    expect(summary).toContain('cursor + maxChars')
  })

  it('surfaces parse-failure fallback for unparseable structured fields', () => {
    const summary = buildBibleSummary(bible({ roles: '林述：没有 markdown 角色标题。' }))

    expect(summary).toContain("roles 解析失败；请用 read_section('roles') 读取原文")
  })

  it('appends stage-specific coverage instructions', () => {
    expect(buildBibleSummary(bible(), { stageHint: 'foundation-review' })).toContain(
      '评分前请确保已读取全部五个 section',
    )
    expect(buildBibleSummary(bible(), { stageHint: 'writer' })).toContain(
      '按需读取与本章相关的角色和规则',
    )
    expect(buildBibleSummary(bible(), { stageHint: 'auditor' })).toContain(
      '涉及规则/伏笔/公平性的判定必须读取相关 section 原文',
    )
  })
})
