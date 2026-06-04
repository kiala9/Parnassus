import { describe, it, expect } from 'vitest'
import { parsePlanMemo } from './plan-memo.js'

// 真实数据:run 13165ae0(第 15 章 · 林秋试探赵四)
const REAL_MEMO = `---
chapter: 15
goal: 林秋主动试探赵四，验证其监视者身份与动机，并为钥匙安排新去处。
isGoldenOpening: false
chapterTag: buildup
threadRefs:
  - H004
  - S005
  - S004
---

## 当前任务
林秋在白天的劳作间隙，主动接触并试探赵四，意图验证昨晚的警告是否属实，并初步摸清赵四的底细和目的；同时，他需要将藏起的钥匙转移到更安全或更有策略的位置。

## 读者此刻在等什么
1) 读者想知道赵四到底是什么人（景府内部势力？李寒的人？独立的监视者？），他监视林秋的最终目的。
2) 本章对"赵四身份"进行部分回应：通过林秋的试探和赵四的反应，揭示其是"受人指派的监视者"这一层身份，但**不揭露**其背后具体是谁，同时暗示他可能也知道钥匙/锁的部分内情，加深悬念。

## 该兑现的 / 暂不掀的
- 该兑现：H004 "赵四的监视" → 兑现到"验证其监视行为确实存在，并暴露其受指派的性质"，但身份背景先压住。
- 该兑现：S005 "旧锁与钥匙" → 制定一个初步的转移计划（如借助王二或寻找新藏匿点），但**不执行**最终方案，过程留待下一章。
- 暂不掀：赵四背后的具体指使人 → 先压住，与李寒或景府高层的关联留到第17-18章左右。
- 暂不掀：七号门暗格内的具体物品 → 本章不触及。

## 日常/过渡承担什么任务
非冲突段落（如一起干活、吃饭）的功能映射：
1.  **观察窗口**：林秋通过与其他杂役（非赵四）的简短交谈，侧面了解赵四平日的行事风格。
2.  **压力具象化**：通过杂役们对"上面"换人的议论、紫穗腰牌的再次提及（S004），将压力转化为环境描写。
3.  **关系铺垫**：安排林秋与王二有一次看似随意的对话，为后续借助王二转移钥匙（S003）埋下人情基础。

## 关键抉择过三连问
- **主角本章最关键的选择**：主动接近赵四进行试探（而非继续躲避）。**为什么**？因为被动等待会让威胁持续累积，且钥匙已藏，需在赵四采取更进一步行动前获取信息。**符合利益吗**？符合，信息是目前破局的关键资源。**符合人设吗**？符合，林秋本质谨慎但非懦弱。
- **对手/配角本章最关键的选择**：赵四白天维持"表面正常"但更具压迫感的监视。**为什么**？点破而不挑明，测试目标的反应。**符合利益吗**？符合，既能观察林秋，又不至于彻底撕破脸。**符合人设吗**？符合，受指派的监视者有分寸感。

## 章尾必须发生的改变
1.  **信息维度**：林秋获得关于赵四的关键判断——他确是监视者，但并非最终决策者。
2.  **关系维度**：林秋与赵四之间建立起一种"彼此心知肚明却表面平静"的新的紧张平衡。
3.  **物理/策略维度**：钥匙的临时藏匿方案确定，但尚未转移。

## 本章 hook 账
open:
- [new] 王二对"新规矩"的抱怨暗示其可能知道些内幕 || 为后续S003（王二）线提供一个潜在的、非敌对的信息来源。

advance:
- H004 "赵四的监视" → 林秋通过白天试探，将其从"可疑邻居"定性为"确认的监视者"（planted → pressured）
- S005 "旧锁与钥匙" → 林秋构思了借助王二或寻找新藏匿点的初步方案（planted → advanced）

resolve:
- H003 "杂役腰牌" → 本章不resolve，留作背景压力。

defer:
- H009 "守拙诀来历" → 本章不动，留到第18章左右。

## 不要做
1.  不要揭露赵四的背景或指使人身份（留悬念）。
2.  不要让林秋的试探过于直接或成功获取明确答案（保持模糊和压力）。
3.  不要让王二立刻答应或帮助林秋（保持人物关系的渐进性）。
4.  不要在本章揭示钥匙最终用途或七号门内的东西（坚守核心悬念）。`

describe('parsePlanMemo', () => {
  it('parses frontmatter', () => {
    const p = parsePlanMemo(REAL_MEMO)!
    expect(p).not.toBeNull()
    expect(p.frontmatter.chapter).toBe(15)
    expect(p.frontmatter.chapterTag).toBe('buildup')
    expect(p.frontmatter.isGoldenOpening).toBe(false)
    expect(p.frontmatter.goal).toContain('林秋主动试探赵四')
    expect(p.frontmatter.threadRefs).toEqual(['H004', 'S005', 'S004'])
  })

  it('parses current task + reader expectation', () => {
    const p = parsePlanMemo(REAL_MEMO)!
    expect(p.currentTask).toContain('主动接触并试探赵四')
    expect(p.readerExpectation).toHaveLength(2)
    expect(p.readerExpectation[0]).toContain('赵四到底是什么人')
  })

  it('splits payoff into deliver / defer', () => {
    const p = parsePlanMemo(REAL_MEMO)!
    expect(p.payoff.deliver).toHaveLength(2)
    expect(p.payoff.defer).toHaveLength(2)
    expect(p.payoff.deliver[0]).toContain('H004')
    expect(p.payoff.deliver[0]).not.toContain('该兑现')
    expect(p.payoff.defer[0]).toContain('指使人')
  })

  it('parses transition tasks with labels', () => {
    const p = parsePlanMemo(REAL_MEMO)!
    expect(p.transitionTasks).toHaveLength(3)
    expect(p.transitionTasks[0]!.label).toBe('观察窗口')
    expect(p.transitionTasks[0]!.text).toContain('简短交谈')
    expect(p.transitionTasks[0]!.text).not.toContain('**')
  })

  it('parses key choices into subject + decision + three answers', () => {
    const p = parsePlanMemo(REAL_MEMO)!
    expect(p.keyChoices).toHaveLength(2)
    const c = p.keyChoices[0]!
    expect(c.subject).toBe('主角选择')
    expect(c.decision).toContain('主动接近赵四进行试探')
    expect(c.decision).not.toContain('为什么')
    expect(c.why).toContain('被动等待')
    expect(c.interest).toContain('破局')
    expect(c.character).toContain('谨慎')
    expect(p.keyChoices[1]!.subject).toBe('对手 / 配角选择')
  })

  it('parses chapter-end changes with dimension prefix', () => {
    const p = parsePlanMemo(REAL_MEMO)!
    expect(p.chapterEndChanges).toHaveLength(3)
    expect(p.chapterEndChanges[0]!.dimension).toBe('信息维度')
    expect(p.chapterEndChanges[0]!.text).toContain('监视者')
    expect(p.chapterEndChanges[2]!.dimension).toBe('物理/策略维度')
  })

  it('parses chapter-end dimensions written as a plain prefix (no bold)', () => {
    const memo = [
      '---',
      'chapter: 17',
      'goal: 借送饭差事摸清七号门午后换岗空隙',
      '---',
      '',
      '## 章尾必须发生的改变',
      '- 信息：林秋确认七号门午后有一段短暂空窗，守门人会离位换签。',
      '- 关系：胖虎从单纯躲避变成私下盯着林秋。',
      '- 权力：没有腰牌的林秋第一次被外院管事记住脸。',
    ].join('\n')
    const p = parsePlanMemo(memo)!
    expect(p.chapterEndChanges).toHaveLength(3)
    expect(p.chapterEndChanges[0]!.dimension).toBe('信息')
    expect(p.chapterEndChanges[0]!.text).toContain('短暂空窗')
    expect(p.chapterEndChanges[0]!.text).not.toContain('信息：')
    expect(p.chapterEndChanges[2]!.dimension).toBe('权力')
  })

  it('parses the hook ledger with ids, transitions and the new flag', () => {
    const p = parsePlanMemo(REAL_MEMO)!
    expect(p.hookLedger.open).toHaveLength(1)
    expect(p.hookLedger.open[0]!.isNew).toBe(true)
    expect(p.hookLedger.open[0]!.title).toContain('王二')
    expect(p.hookLedger.advance).toHaveLength(2)
    expect(p.hookLedger.advance[0]!.id).toBe('H004')
    expect(p.hookLedger.advance[0]!.transition).toEqual({ from: 'planted', to: 'pressured' })
    expect(p.hookLedger.advance[1]!.transition).toEqual({ from: 'planted', to: 'advanced' })
    expect(p.hookLedger.resolve[0]!.id).toBe('H003')
    expect(p.hookLedger.defer[0]!.id).toBe('H009')
  })

  it('parses guardrails keeping the parenthetical reason', () => {
    const p = parsePlanMemo(REAL_MEMO)!
    expect(p.guardrails).toHaveLength(4)
    expect(p.guardrails[0]).toContain('不要揭露赵四的背景')
    expect(p.guardrails[0]).toContain('（留悬念）')
  })

  it('still parses when the memo is wrapped in a code fence', () => {
    const fenced = '```\n' + REAL_MEMO + '\n```'
    const p = parsePlanMemo(fenced)
    expect(p).not.toBeNull()
    expect(p!.frontmatter.chapter).toBe(15)
  })

  it('returns null for malformed / degraded memos', () => {
    expect(parsePlanMemo('')).toBeNull()
    expect(parsePlanMemo('就是一段没有 frontmatter 的正文。')).toBeNull()
    expect(parsePlanMemo('---\nchapter: 4\ngoal:\n---\n\n## 当前任务\n写点东西')).toBeNull()
    expect(parsePlanMemo('---\nchapter: 4\ngoal: 测试\n---\n\n随便写点不是 section 的东西')).toBeNull()
  })

  it('parses the minimal memo shape the orchestrator records (rawResponse → PlanCards, not ProseLines)', () => {
    // Mirrors what dispatchStandalone feeds the synthetic planning run's delta:
    // the planner rawResponse (frontmatter + at least one real section). Must be
    // non-null so the transcript renders PlanCards rather than degrading to
    // plain ProseLines. Guards the rawResponse-vs-body contract end to end.
    const memo = '---\nchapter: 2\ngoal: 叶一后山采药遇异常妖兽\n---\n\n## 当前任务\n血染铜牌触发异能，反杀获异兽丹。'
    const p = parsePlanMemo(memo)
    expect(p).not.toBeNull()
    expect(p!.frontmatter.chapter).toBe(2)
    expect(p!.frontmatter.goal).toContain('采药')
    expect(p!.currentTask).toContain('铜牌')
  })
})
