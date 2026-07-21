import { describe, expect, it } from 'vitest'
import { MarkerAgent } from './marker-agent'

describe('MarkerAgent', () => {
  const sections = {
    storyFrame: ['平静开场。', '主角发现星门正在崩塌。', '尾声。'].join('\n'),
    volumeMap: '第一卷：星门危机。',
    roles: '主角：林澈。',
    bookRules: '星门只能在午夜开启。',
    pendingHooks: '星门钥匙失踪。',
  }

  it('extracts marker issues, drops empty evidence, drops range-section unanchored', async () => {
    const agent = new MarkerAgent()
    const response = JSON.stringify([
      {
        dimension: '核心冲突',
        severity: 'block',
        section: 'storyFrame',
        evidence: '主角发现星门正在崩塌。',
        description: '冲突可见但后续压力不足。',
        suggestion: '补一条失败倒计时。',
      },
      {
        dimension: '角色区分度',
        severity: 'warn',
        section: 'roles',
        evidence: '',
        description: '空证据应丢弃。',
        suggestion: '补证据。',
      },
      {
        dimension: '世界一致性',
        severity: 'info',
        section: 'bookRules',
        evidence: '不存在的原文证据',
        description: 'range section unanchored must be dropped.',
        suggestion: '换证据。',
      },
    ])

    const issues = await agent.invoke({
      dimensions: [{ name: '核心冲突', feedback: '冲突压力不足。' }],
      sections,
    }, async () => response)

    expect(agent.name).toBe('marker')
    // empty evidence dropped; bookRules matchQuality:none dropped (range fail-closed)
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      dimension: '核心冲突',
      severity: 'block',
      section: 'storyFrame',
      evidence: '主角发现星门正在崩塌。',
      description: '冲突可见但后续压力不足。',
      suggestion: '补一条失败倒计时。',
      anchor: {
        matchQuality: 'exact',
        line: 2,
      },
    })
    expect(issues[0]?.id).toMatch(/^mk-[a-f0-9]{12}$/)
  })

  it('accepts exact-anchored codexEntries character evidence from native JSON', async () => {
    const agent = new MarkerAgent()
    const codexEntries = JSON.stringify(
      [{
        id: 'codex:character:shen',
        kind: 'character',
        name: '沈砚',
        data: { role: 'protagonist', behavioralConstraints: [], knownInfo: [], unknownInfo: [] },
      }],
      null,
      2,
    )
    const response = JSON.stringify([
      {
        dimension: '角色',
        severity: 'warn',
        section: 'codexEntries',
        evidence: '沈砚',
        description: '角色名可强化',
        suggestion: '补称号',
      },
      {
        dimension: '角色',
        severity: 'info',
        section: 'codexEntries',
        evidence: '不存在的词条证据',
        description: '无锚点应丢弃',
        suggestion: '换证据',
      },
    ])
    const issues = await agent.invoke({
      dimensions: [{ name: '角色', score: 70, feedback: '角色名可强化' }],
      sections: { ...sections, codexEntries },
    }, async () => response)
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      section: 'codexEntries',
      evidence: '沈砚',
      anchor: { matchQuality: 'exact' },
    })
  })

  it('drops Hook/volume issues whose evidence is absent from section text', async () => {
    const agent = new MarkerAgent()
    // Mirrors Draft #7 v3 mk-704c0fb5fb5c: evidence only appears in audit
    // feedback prose, not in the Volume Map / Hook section body.
    const response = JSON.stringify([
      {
        dimension: '伏笔',
        severity: 'warn',
        section: 'pendingHooks',
        evidence: '不存在的伏笔证据',
        description: 'Hook unanchored must not reach actionable rail.',
        suggestion: '换证据。',
      },
      {
        dimension: '卷纲',
        severity: 'info',
        section: 'volumeMap',
        evidence: 'V001实验期、V004大学研究期、V005迷宫决策陷阱期',
        description: 'volume feedback-only paraphrase must be dropped.',
        suggestion: '换证据。',
      },
      {
        dimension: '角色',
        severity: 'warn',
        section: 'roles',
        evidence: '不存在的角色证据',
        description: 'range unanchored dropped.',
        suggestion: '换证据。',
      },
      {
        dimension: '设定',
        severity: 'info',
        section: 'storyFrame',
        evidence: '不存在的设定证据',
        description: 'range unanchored dropped.',
        suggestion: '换证据。',
      },
      {
        dimension: '卷纲',
        severity: 'warn',
        section: 'volumeMap',
        evidence: '第一卷：星门危机。',
        description: 'exact local volume evidence retained.',
        suggestion: 'ok',
      },
    ])

    const issues = await agent.invoke({
      dimensions: [{
        name: '卷纲',
        score: 70,
        feedback: 'V001实验期、V004大学研究期、V005迷宫决策陷阱期节奏不均。',
      }],
      sections,
    }, async () => response)

    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      section: 'volumeMap',
      evidence: '第一卷：星门危机。',
      anchor: { matchQuality: 'exact' },
    })
  })

  it('generates stable ids for the same dimension, section, and evidence', async () => {
    const agent = new MarkerAgent()
    const response = JSON.stringify([
      {
        dimension: '核心冲突',
        severity: 'warn',
        section: 'storyFrame',
        evidence: '主角发现星门正在崩塌。',
        description: 'first wording',
        suggestion: 'first suggestion',
      },
    ])
    const input = {
      dimensions: [{ name: '核心冲突', feedback: '冲突压力不足。' }],
      sections,
    }

    const first = await agent.invoke(input, async () => response)
    const second = await agent.invoke(input, async () => response)

    expect(first[0]?.id).toBe(second[0]?.id)
  })

  it('parses fenced JSON arrays from model output', async () => {
    const agent = new MarkerAgent()
    const response = [
      '```json',
      JSON.stringify([{
        dimension: '伏笔',
        severity: 'info',
        section: 'pendingHooks',
        evidence: '星门钥匙失踪。',
        description: '伏笔孤立。',
        suggestion: '补一个回收方向。',
      }]),
      '```',
    ].join('\n')

    const issues = await agent.invoke({
      dimensions: [{ name: '伏笔', feedback: '伏笔孤立。' }],
      sections,
    }, async () => response)

    expect(issues).toHaveLength(1)
    expect(issues[0]?.section).toBe('pendingHooks')
  })

  it('prompts for locatable evidence constraints and examples', async () => {
    const agent = new MarkerAgent()
    let prompt = ''
    await agent.invoke({
      dimensions: [{ name: '核心冲突', feedback: '冲突压力不足。' }],
      sections,
    }, async (receivedPrompt) => {
      prompt = receivedPrompt
      return '[]'
    })

    expect(prompt).toContain('8-60')
    expect(prompt).toContain('连续原文')
    expect(prompt).toContain('不要把 === SECTION ===')
    expect(prompt).toContain('不要把 ## 标题')
    expect(prompt).toContain('保留原文全角/半角标点')
    expect(prompt).toContain('没有可定位问题的维度不要输出')
    expect(prompt).toContain('示例 1')
    expect(prompt).toContain('示例 2')
  })
})
