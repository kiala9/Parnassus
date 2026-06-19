import { MarkerIssueCard } from '@muses/desktop'

const noop = () => {}
const issueStoryFrame: any = {
  id: 'marker:1',
  dimension: '世界观',
  severity: 'block',
  section: 'storyFrame',
  evidence: '“灵石驱动”',
  description: 'storyFrame 把整套世界运转锚在灵石上，但第 4 卷矿脉枯竭已成定局——这条公理需要先松动，否则后续「灵石断流」剧情与设定自相矛盾。',
  suggestion: '在 storyFrame 段补一句「灵石为表，矿脉为里」并预留 1-2 卷让矿脉断流的伏笔。',
  anchor: { line: 1, charStart: 0, charEnd: 4, matchQuality: 'exact' },
}
const issueRole: any = {
  id: 'marker:2',
  dimension: '角色弧线',
  severity: 'warn',
  section: 'roles',
  evidence: '楚昭',
  description: '楚昭在第 5 卷被设定为「不问世事的剑客」，本章却主动介入朝堂斡旋，跨度太大，读者需要过渡。',
  suggestion: '在本章加一场楚昭与师兄夜谈的戏，让「被迫介入」先成立。',
  anchor: { line: 3, charStart: 10, charEnd: 12, matchQuality: 'exact' },
}
const issueBookRules: any = {
  id: 'marker:3',
  dimension: '规则一致性',
  severity: 'info',
  section: 'bookRules',
  evidence: '每日最多一次',
  description: 'bookRules 写主角「每日最多一次」动用血遁，但上一章连用两次，本章若不再调用请显式给一个理由。',
  suggestion: '加一句「自那日后他再不敢轻易动用血遁，身体的隐痛时刻提醒他」承接。',
  anchor: { line: 2, charStart: 0, charEnd: 4, matchQuality: 'exact' },
}

export const OpenBlock = () => (
  <MarkerIssueCard
    issue={issueStoryFrame}
    status="open"
    variant="inline"
    onManualEdit={noop}
    onAIRevise={noop}
    onDismiss={noop}
    onReopen={noop}
  />
)

export const OpenWarn = () => (
  <MarkerIssueCard
    issue={issueRole}
    status="open"
    variant="inline"
    onManualEdit={noop}
    onAIRevise={noop}
    onDismiss={noop}
    onReopen={noop}
  />
)

export const Accepted = () => (
  <MarkerIssueCard
    issue={issueStoryFrame}
    status="accepted"
    variant="inline"
    onManualEdit={noop}
    onAIRevise={noop}
    onDismiss={noop}
    onReopen={noop}
  />
)

export const Dismissed = () => (
  <MarkerIssueCard
    issue={issueRole}
    status="dismissed"
    variant="inline"
    onManualEdit={noop}
    onAIRevise={noop}
    onDismiss={noop}
    onReopen={noop}
  />
)

export const Compact = () => (
  <MarkerIssueCard
    issue={issueBookRules}
    status="open"
    variant="compact"
    checked={false}
    onToggleChecked={noop}
    onSelect={noop}
  />
)
