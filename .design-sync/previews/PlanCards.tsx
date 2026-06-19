import { PlanCards, PlanSkeleton } from '@muses/desktop'

const fullPlan: any = {
  frontmatter: {
    chapter: 12,
    goal: '把七号门被动过手脚从猜测钉成现场实证',
    chapterTag: 'buildup',
    isGoldenOpening: false,
    threadRefs: ['H03', 'S004'],
  },
  currentTask: '主角沿排水沟潜入档案室，在铁皮柜第三层找到被替换的批文底稿。',
  readerExpectation: [
    '读者期待看到七号门动手脚的铁证。',
    '本章把猜测落成实证，让读者获得「拼图完成一块」的满足。',
  ],
  payoff: {
    deliver: ['H03 「杂役腰牌」→ 林秋主动摘下交给宋典簿。'],
    defer: ['S004 「七号门疑云」先压住，留到第 13 章正式公开。'],
  },
  transitionTasks: [
    { label: '氛围', text: '雨夜、排水沟、闷响的铜铃——为潜入建立「无人注意」的氛围。' },
    { label: '触发', text: '路过的更夫听见铃声停了一拍，林秋屏息。' },
  ],
  keyChoices: [
    {
      subject: '主角选择',
      decision: '不把证据直接交给宋典簿，而是先抄一份副本藏在自己床板下。',
      why: '留退路，避免被灭口后线索断掉。',
      interest: '符合他谨慎、疑心重的人设。',
      character: '符合他「步步为营」的性格底色。',
    },
  ],
  chapterEndChanges: [
    { dimension: '信息', text: '读者与主角同步知道七号门被动过手脚的事实。' },
    { dimension: '关系', text: '林秋与宋典簿之间形成一种「未明说」的同盟。' },
  ],
  hookLedger: {
    open: [
      { id: 'S005', title: '「更夫是内鬼」新钩子 — 他换班时把铜铃拧松了一格。', isNew: true },
    ],
    advance: [
      {
        id: 'H07',
        title: '「胖虎借条」 → 林秋第一次想撕',
        transition: { from: 'planted', to: 'pressured' },
      },
    ],
    resolve: [
      { id: 'H03', title: '「杂役腰牌」 → 林秋主动摘下', outcome: 'clear' },
    ],
    defer: [
      { id: 'H09', title: '「守拙诀来历」本章不动，留到第 18 章再掀。' },
    ],
  },
  guardrails: [
    '本章不出现宋典簿私通敌国的实锤——这条线要留到第三卷。',
    '不解释林秋为何潜入，只写动作和细节。',
    '不引出新女性角色，本章情感张力来自林秋与宋典簿之间。',
  ],
}

export const Full = () => <PlanCards plan={fullPlan} />

export const GoldenOpening = () => (
  <PlanCards
    plan={{
      ...fullPlan,
      frontmatter: {
        ...fullPlan.frontmatter,
        chapter: 1,
        chapterTag: 'opening',
        isGoldenOpening: true,
        goal: '铜牌落地，林秋在这一夜成为矿奴。',
      },
    } as any}
  />
)

export const Minimal = () => (
  <PlanCards
    plan={{
      frontmatter: { chapter: 7, goal: '过渡章：林秋进城办货', isGoldenOpening: false, threadRefs: [] },
      currentTask: '在城中办货，与宋典簿交接一次信息。',
      readerExpectation: [],
      payoff: { deliver: [], defer: [] },
      transitionTasks: [],
      keyChoices: [],
      chapterEndChanges: [],
      hookLedger: { open: [], advance: [], resolve: [], defer: [] },
      guardrails: [],
    } as any}
  />
)

export const Skeleton = () => <PlanSkeleton />
