// Mock data ported from the Parnassus design prototype. Replaced with real
// data once the IPC layer wires this UI to writing-core (Tasks 13-16).

import type { SessionTab } from '../hooks/use-tabs'

export const INITIAL_TABS: SessionTab[] = [
  { id: 't1', title: '第三章修订' },
  { id: 't2', title: '第二章结构讨论' },
]

export interface WorkspaceSession {
  title: string
  timestamp: string
  isActive?: boolean
}

export interface WorkspaceData {
  name: string
  defaultOpen?: boolean
  sessions: WorkspaceSession[]
}

export const WORKSPACES: WorkspaceData[] = [
  {
    name: '沉默的列车',
    defaultOpen: true,
    sessions: [
      { title: '第三章修订', timestamp: '1小时', isActive: true },
      { title: '第二章结构讨论', timestamp: '3天' },
      { title: '开场设定', timestamp: '1周' },
    ],
  },
  {
    name: '永夜之下，执事的自我修养',
    defaultOpen: false,
    sessions: [
      { title: '准备开始写第二章，要怎么承...', timestamp: '16 天' },
      { title: '扫描市场趋势', timestamp: '16 天' },
      { title: '/new ## 一、基本设定与...', timestamp: '17 天' },
    ],
  },
]

export type MessageRole = 'system' | 'user' | 'assistant'

export interface ThreadMessage {
  role: MessageRole
  content: string
  time?: string
}

export const THREAD: ThreadMessage[] = [
  {
    role: 'system',
    content: '继续《沉默的列车》第三章修订。上次在第九段——列车离站那个场景。',
  },
  {
    role: 'user',
    content:
      '这段过渡太平了，帮我看一下：\n\n「他踏上列车，找到座位，望着窗外逐渐模糊的站台。她没有来送行。他知道她不会来，但还是看了一眼那个出口。」',
    time: '10:14',
  },
  {
    role: 'assistant',
    content:
      '这段的问题在于动作和感受被平行陈述——读者跟不上人物的内心节奏。试两个方向：\n\n**方向一 · 动作细节化**\n他找到座位，把行李架关好，坐下来。站台从窗玻璃里慢慢退远。出口那里人来人往——他扫了一眼，没有找到他在找的那张脸，也不算意外。\n\n**方向二 · 感受内化**\n列车缓缓动了，他才意识到自己一直在看那个出口。他把目光收回来，放到手边的茶杯上。她当然不会来。他不是不知道。\n\n方向二的心理密度更高，更符合前文人物的克制基调。',
    time: '10:14',
  },
  {
    role: 'user',
    content: '方向二更接近，但最后一句太直白了，换个不说破的写法',
    time: '10:16',
  },
  {
    role: 'assistant',
    content:
      '修订版：\n\n列车缓缓动了，他才意识到自己一直在看那个出口。他把目光收回来，放到手边的茶杯上。**杯里的水纹还没平。**\n\n以物写心——用动作终止代替感受陈述，比显白的心理独白克制得多。这更像你第一章里那些处理方式。',
    time: '10:17',
  },
]

// Search modal results
export interface SearchSessionResult {
  id: string
  icon: string
  title: string
  sub: string
  time: string
}

export interface SearchMessageResult {
  id: string
  snippet: string
  session: string
  time: string
}

export const SEARCH_RESULTS = {
  sessions: [
    { id: 's1', icon: '📖', title: '第三章修订', sub: '《沉默的列车》', time: '1小时前' },
    { id: 's2', icon: '📖', title: '第二章结构讨论', sub: '《沉默的列车》', time: '3天前' },
    { id: 's3', icon: '📄', title: '1960年代铁路档案', sub: '研究素材', time: '2天前' },
  ] as SearchSessionResult[],
  messages: [
    {
      id: 'm1',
      snippet: '…这段过渡用「他突然意识到」节奏就拖了，建议换成行为细节…',
      session: '第二章结构讨论',
      time: '3天前',
    },
    {
      id: 'm2',
      snippet: '…列车意象可以延伸到第五章的告别场景，让读者提前感知…',
      session: '开场设定',
      time: '1周前',
    },
  ] as SearchMessageResult[],
}

// Transcript division (right sidebar)
export interface ChatPreviewMessage {
  role: 'user' | 'assistant'
  time: string
  text: string
}

export const CHAT_PREVIEW: ChatPreviewMessage[] = [
  { role: 'user', time: '10:14', text: '这段过渡太平了，帮我看一下…' },
  {
    role: 'assistant',
    time: '10:14',
    text: '这段的问题在于动作和感受被平行陈述——读者跟不上人物的内心节奏。试两个方向…',
  },
  { role: 'user', time: '10:16', text: '方向二更接近，但最后一句太直白了…' },
  { role: 'assistant', time: '10:17', text: '修订版：…杯里的水纹还没平。以物写心。' },
]

export type TranscriptEventType = 'user' | 'model' | 'tool' | 'active'

export interface TranscriptEvent {
  type: TranscriptEventType
  label: string
  time?: string
  detail?: string
}

export const TRANSCRIPT_EVENTS: TranscriptEvent[] = [
  { type: 'user', label: '用户消息', time: '10:14', detail: '这段过渡太平了，帮我看一下…' },
  { type: 'model', label: 'model.invoke', time: '10:14', detail: 'deepseek-v4 · 1.8s · 412 tok' },
  { type: 'tool', label: 'read_file', time: '10:14', detail: '第三章.md · 4,127 字' },
  { type: 'model', label: 'model.invoke', time: '10:14', detail: 'deepseek-v4 · 2.4s · 856 tok' },
  { type: 'user', label: '用户消息', time: '10:16', detail: '方向二更接近…' },
  { type: 'model', label: 'model.invoke', time: '10:17', detail: 'deepseek-v4 · 1.6s · 384 tok' },
  { type: 'active', label: '正在生成…', detail: '模型推理中' },
]

// Files tree (right sidebar)
export interface FileTreeItem {
  kind: 'folder' | 'file'
  name: string
  depth: number
  open?: boolean
  active?: boolean
}

export const FILE_TREE: FileTreeItem[] = [
  { kind: 'folder', name: 'chapters/', depth: 0, open: true },
  { kind: 'file', name: '第一章.md', depth: 1 },
  { kind: 'file', name: '第二章.md', depth: 1 },
  { kind: 'file', name: '第三章.md', depth: 1, active: true },
  { kind: 'folder', name: 'notes/', depth: 0, open: false },
  { kind: 'folder', name: 'research/', depth: 0, open: false },
]

// Session history (right sidebar)
export interface HistoryItem {
  time: string
  title: string
  active?: boolean
}

export const HISTORY: HistoryItem[] = [
  { time: '今天 10:17', title: '第三章修订（当前）', active: true },
  { time: '今天 10:14', title: '第三章修订 · 第一轮' },
  { time: '昨天 21:30', title: '第二章结构讨论' },
  { time: '3 天前', title: '开场设定' },
  { time: '1 周前', title: '人物原型梳理' },
]

// Logs (right sidebar)
export type LogLevel = 'info' | 'debug' | 'warn' | 'error'

export interface LogLine {
  time: string
  level: LogLevel
  text: string
}

export const LOG_LINES: LogLine[] = [
  { time: '10:14:32', level: 'info', text: 'session start · 第三章.md' },
  { time: '10:14:33', level: 'info', text: 'model: deepseek-v4-flash-free' },
  { time: '10:14:33', level: 'info', text: 'mcp: filesystem ready (12 tools)' },
  { time: '10:14:35', level: 'debug', text: 'tool call → read_file' },
  { time: '10:14:36', level: 'info', text: 'tokens · 412 in / 856 out' },
  { time: '10:16:08', level: 'info', text: 'user message · 23 chars' },
  { time: '10:17:14', level: 'info', text: 'model finished · 1.6s' },
  { time: '10:17:14', level: 'warn', text: 'context window 12% used' },
]

// Pipeline popover (Muses chapter workflow)
export type ProgressState = 'done' | 'active' | 'todo'

export interface ProgressItem {
  state: ProgressState
  label: string
  meta: string
}

export const PROGRESS_ITEMS: ProgressItem[] = [
  { state: 'done', label: '第一稿', meta: '2小时前' },
  { state: 'done', label: '节奏分析', meta: '45分前' },
  { state: 'active', label: '第三次修订', meta: '进行中' },
  { state: 'todo', label: '终稿审校', meta: '待开始' },
]

export interface OutputItem {
  name: string
  size: string
  time: string
}

export const OUTPUT_ITEMS: OutputItem[] = [
  { name: 'revision-2.md', size: '1.2 KB', time: '1小时前' },
  { name: 'rhythm-notes.md', size: '0.4 KB', time: '45分前' },
]

export interface SourceItem {
  tag: string
  name: string
}

export const SOURCE_ITEMS: SourceItem[] = [
  { tag: '章节', name: '第二章 · 告别站台' },
  { tag: '笔记', name: '人物原型分析' },
  { tag: '档案', name: '1960年代铁路档案' },
  { tag: '风格', name: '张爱玲短篇参考' },
]

// Slash menu (composer)
export interface SlashCategory {
  id: string
  label: string
  iconKey: 'wand' | 'activity' | 'sidechat' | 'folder'
}

export const SLASH_CATEGORIES: SlashCategory[] = [
  { id: 'compose', label: '写作', iconKey: 'wand' },
  { id: 'analyze', label: '分析', iconKey: 'activity' },
  { id: 'chat', label: '会话', iconKey: 'sidechat' },
  { id: 'project', label: '项目', iconKey: 'folder' },
]

export interface SlashCommand {
  cat: string
  cmd: string
  desc: string
}

export const SLASH_COMMANDS: SlashCommand[] = [
  { cat: 'compose', cmd: 'expand', desc: '扩写段落，增加细节' },
  { cat: 'compose', cmd: 'rephrase', desc: '改写选段' },
  { cat: 'compose', cmd: 'shorten', desc: '精简文字' },
  { cat: 'compose', cmd: 'critique', desc: '诚实评点这段' },
  { cat: 'analyze', cmd: 'rhythm', desc: '叙事节奏分析' },
  { cat: 'analyze', cmd: 'style', desc: '风格一致性检查' },
  { cat: 'analyze', cmd: 'character', desc: '人物动机 / 原型梳理' },
  { cat: 'analyze', cmd: 'structure', desc: '章节结构分析' },
  { cat: 'chat', cmd: 'clear', desc: '清空当前会话' },
  { cat: 'chat', cmd: 'reasoning', desc: '设置推理调度：low / medium / high' },
  { cat: 'chat', cmd: 'rewind', desc: '回退到某条消息，丢弃后续' },
  { cat: 'chat', cmd: 'retry', desc: '重新生成最后一条 AI 回复' },
  { cat: 'project', cmd: 'new', desc: '新建对话或章节' },
  { cat: 'project', cmd: 'search', desc: '在项目中搜索' },
  { cat: 'project', cmd: 'import', desc: '导入文件到对话' },
  { cat: 'project', cmd: 'export', desc: '导出对话为 Markdown' },
]
