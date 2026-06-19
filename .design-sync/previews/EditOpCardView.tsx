import { EditOpCardView } from '@muses/desktop'

export const Replace = () => (
  <EditOpCardView
    card={{
      opId: 'op:1',
      seq: 1,
      attemptId: 'attempt:1',
      state: 'applied',
      tool: 'replace_range',
      issueIds: ['audit:ooc-3', 'audit:pace-7'],
      summary: '把师尊那句亲昵问候改回隐忍试探，保留警惕感',
      range: { lineStart: 42, lineEnd: 45 } as any,
      oldSnippet: '“师尊，弟子今日来，是想与您说几句心里话。”',
      newSnippet: '“师尊。”他在门外停了停，终究只低头唤了一声，没有再往前。',
    } as any}
  />
)

export const Insert = () => (
  <EditOpCardView
    card={{
      opId: 'op:2',
      seq: 2,
      attemptId: 'attempt:1',
      state: 'running',
      tool: 'insert',
      issueIds: ['audit:hook-1'],
      summary: '在章末补一个黑钥匙的悬念钩子',
      range: { lineStart: 188 } as any,
      newSnippet: '黑钥匙贴着胸口，竟微微发烫——像是有什么东西，在远处应了它一声。',
    } as any}
  />
)

export const Delete = () => (
  <EditOpCardView
    card={{
      opId: 'op:3',
      seq: 3,
      attemptId: 'attempt:1',
      state: 'applied',
      tool: 'delete',
      issueIds: ['audit:pace-2'],
      summary: '删去第二段冗余的内心独白，加快打斗前的节奏',
      range: { lineStart: 71, lineEnd: 78 } as any,
      oldSnippet: '他想起很多年前的那个雨夜，想起母亲的脸，想起自己曾发过的誓……',
    } as any}
  />
)

export const Failed = () => (
  <EditOpCardView
    card={{
      opId: 'op:4',
      seq: 4,
      attemptId: 'attempt:2',
      state: 'failed',
      tool: 'replace_range',
      issueIds: ['audit:cont-4'],
      summary: '修正左臂旧伤的连续性错误',
      range: { lineStart: 33, lineEnd: 33 } as any,
      error: { code: 'ANCHOR_NOT_FOUND', message: '原文已变动，无法定位「右臂」一句' } as any,
    } as any}
  />
)

export const Finish = () => (
  <EditOpCardView
    card={{
      opId: 'op:5',
      seq: 5,
      attemptId: 'attempt:2',
      state: 'applied',
      tool: 'finish_revision',
      issueIds: ['audit:ooc-3', 'audit:pace-7', 'audit:hook-1'],
      summary: '本轮修订完成',
    } as any}
  />
)
