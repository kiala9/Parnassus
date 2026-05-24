// Mock data ported from the Parnassus design prototype. Remaining exports are
// used by prototype surfaces that have not been replaced by persisted IPC data.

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
