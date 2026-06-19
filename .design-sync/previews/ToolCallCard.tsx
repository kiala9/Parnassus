import { ToolCallCard } from '@muses/desktop'

const noop = () => {}

export const PendingPlanner = () => (
  <ToolCallCard
    onApprove={noop}
    onEditApprove={noop}
    onDecline={noop}
    segment={{
      kind: 'toolCall',
      toolCallId: 'tc:1',
      agent: 'planner',
      summary: '把第 51–53 章落成正式细纲',
      state: 'pending',
      args: { chapterRange: '51-53', brief: '主角夺剑后入青云楼，与二师兄正面冲突，章末黑钥匙发烫埋钩' },
    } as any}
  />
)

export const Running = () => (
  <ToolCallCard
    onApprove={noop}
    onEditApprove={noop}
    onDecline={noop}
    segment={{
      kind: 'toolCall',
      toolCallId: 'tc:2',
      agent: 'planner',
      summary: '生成第 51–53 章细纲',
      state: 'running',
      args: { chapterRange: '51-53' },
      items: [
        { label: '第 51 章 细纲', state: 'done' },
        { label: '第 52 章 细纲', state: 'doing' },
        { label: '第 53 章 细纲', state: 'pending' },
      ],
    } as any}
  />
)

export const Done = () => (
  <ToolCallCard
    onApprove={noop}
    onEditApprove={noop}
    onDecline={noop}
    segment={{
      kind: 'toolCall',
      toolCallId: 'tc:3',
      agent: 'planner',
      summary: '第 51–53 章细纲已存档',
      state: 'done',
      args: { chapterRange: '51-53' },
      resultText: 'OK',
      items: [
        { label: '第 51 章 细纲', state: 'done', runId: 'run:51', chapter: 51 },
        { label: '第 52 章 细纲', state: 'done', runId: 'run:52', chapter: 52 },
        { label: '第 53 章 细纲', state: 'done', runId: 'run:53', chapter: 53 },
      ],
    } as any}
  />
)

export const PendingAuditor = () => (
  <ToolCallCard
    onApprove={noop}
    onEditApprove={noop}
    onDecline={noop}
    segment={{
      kind: 'toolCall',
      toolCallId: 'tc:4',
      agent: 'auditor',
      summary: '审读第 50 章成稿',
      state: 'pending',
      args: {},
    } as any}
  />
)

export const Declined = () => (
  <ToolCallCard
    onApprove={noop}
    onEditApprove={noop}
    onDecline={noop}
    segment={{
      kind: 'toolCall',
      toolCallId: 'tc:5',
      agent: 'auditor',
      summary: '审读第 50 章成稿',
      state: 'declined',
      args: {},
    } as any}
  />
)
