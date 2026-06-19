import { AuditCommentCard } from '@muses/desktop'

const noop = () => {}

export const Block = () => (
  <AuditCommentCard
    placement="embed"
    issue={{
      id: 'audit:1',
      severity: 'block',
      dimension: 'OOC 人设',
      description: '林烬此处对师尊的态度与第 12 章立下的「敬而远之」基调冲突，突然变得亲昵，读者会出戏。',
      suggestion: '把这段对话改成隐忍试探，保留警惕感，再用一个动作细节透出微妙的松动。',
      evidence: '“师尊，弟子今日来，是想与您说几句心里话。”',
    } as any}
    onResolve={noop}
    onSkip={noop}
  />
)

export const Warn = () => (
  <AuditCommentCard
    placement="embed"
    issue={{
      id: 'audit:2',
      severity: 'warn',
      dimension: '节奏',
      description: '连续三段都是内心独白，打斗前的张力被稀释，建议穿插外部动作。',
      suggestion: '把第二段独白压成一句，腾出篇幅给对手逼近的脚步声。',
    } as any}
    onResolve={noop}
    onSkip={noop}
  />
)

export const Info = () => (
  <AuditCommentCard
    placement="embed"
    issue={{
      id: 'audit:3',
      severity: 'info',
      dimension: '断章钩子',
      description: '本章结尾可以再往前推半步，把黑钥匙的来历悬念留到下一章。',
    } as any}
    onResolve={noop}
  />
)

export const Unplaced = () => (
  <AuditCommentCard
    placement="unplaced"
    isStale
    issue={{
      id: 'audit:4',
      severity: 'warn',
      dimension: '连续性',
      description: '主角左臂的旧伤在本章被写成右臂，与第 8 章设定不符。',
      suggestion: '统一为左臂，并在动作描写里顺带提一句旧伤隐痛。',
      evidence: '他抬起右臂，那道狰狞的疤痕在火光下泛白。',
    } as any}
    onResolve={noop}
    onSkip={noop}
  />
)
