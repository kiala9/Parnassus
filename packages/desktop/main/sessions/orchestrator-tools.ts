import type { Tool, ToolCall } from '@earendil-works/pi-ai'

/**
 * Transports known to support tool-use. A model whose api is not listed gets
 * NO tools attached -> the orchestrator degrades to plain chat (agreed default).
 * VERIFY/EXTEND against packages/writing-core api-registry during implementation.
 */
// The four transports ModelHandle.api actually returns today (verified against
// packages/writing-core model-handle.ts). All support tool-use. A model whose
// api isn't here gets NO tools -> plain chat (agreed silent-degrade). NOTE:
// pi-ai's Google transport is 'google-generative-ai' and is NOT yet returned
// by ModelHandle.api, so it's intentionally omitted until that path lands.
export const TOOL_CAPABLE_APIS: ReadonlySet<string> = new Set([
  'anthropic-messages',
  'openai-completions',
  'openai-responses',
  'openai-codex-responses',
])

export function modelSupportsTools(api: string): boolean {
  return TOOL_CAPABLE_APIS.has(api)
}

export const ORCHESTRATOR_TOOLS: Tool[] = [
  {
    name: 'plan',
    description:
      'Generate the detailed chapter outline (细纲) for one or more chapters from the current brainstorm. Call this when the user and you have converged on what should happen in specific chapters. Produces outlines that the writing pipeline will consume.',
    parameters: {
      type: 'object',
      properties: {
        chapterRange: { type: 'string', description: 'e.g. "51" or "51-55"' },
        brief: { type: 'string', description: 'the agreed gist to encode into the outline' },
      },
      required: ['chapterRange', 'brief'],
    } as unknown as Tool['parameters'],
  },
  {
    name: 'oracle',
    description:
      '运行市场神谕的榜单与题材研究（扫榜 / 对标 / 题材扫描）。它独立于章节流水线；用户询问扫榜、市场、对标书或题材趋势时调用。需要用户确认，返回结构化报告。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '扫榜/对标查询，如「番茄 玄幻 畅销」' },
        platform: {
          type: 'string',
          description: 'qidian | tomato | jjwxc | other | unspecified',
          enum: ['qidian', 'tomato', 'jjwxc', 'other', 'unspecified'],
        },
        board: {
          type: 'string',
          description: 'bestseller | new_book | rising | completed | genre_hot | unspecified',
          enum: ['bestseller', 'new_book', 'rising', 'completed', 'genre_hot', 'unspecified'],
        },
        timeWindow: {
          type: 'string',
          description: 'today | week | month | quarter | unspecified',
          enum: ['today', 'week', 'month', 'quarter', 'unspecified'],
        },
        genre: { type: 'string', description: '题材标签，如「玄幻」「都市」' },
        intent: {
          type: 'string',
          description: 'new_book | benchmark | reposition | topic_scan | unspecified',
          enum: ['new_book', 'benchmark', 'reposition', 'topic_scan', 'unspecified'],
        },
        language: {
          type: 'string',
          description: 'zh | en',
          enum: ['zh', 'en'],
        },
        bookId: { type: 'string', description: 'Optional bound book id; injected from active book when omitted' },
      },
      required: ['query'],
    } as unknown as Tool['parameters'],
  },
  {
    name: 'audit',
    description:
      'Run the auditor on a passage or a chapter to get a structured critique. Call this when the user asks you to review/critique text.',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'object', description: '{ kind: "text", text } or { kind: "chapter", chapter }' },
      },
      required: ['target'],
    } as unknown as Tool['parameters'],
  },
  {
    name: 'recordDecision',
    description:
      '把你和作者刚在对话中拍板确定的决策写入项目记忆，让后续会话不必重复复述。叙事类决策（如"反派改为可悲的悲剧人物"/"主角的弟弟是叛徒"）请填 kind:"narrative" 并给出 fact 三元组（subject/predicate/object）以便写作流水线遵循；流程/方向类决策（如"先写3章再统一修订"/"目标起点男频"）填 kind:"process"。仅在确实达成明确决定时调用；每次调用都会先征求作者同意。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '决策内容，一句话' },
        kind: { type: 'string', enum: ['narrative', 'process'] },
        rationale: { type: 'string', description: '为什么这么定（可选）' },
        fact: { type: 'object', description: 'kind=narrative 时填 { subject, predicate, object }' },
        supersedes: { type: 'string', description: '若取代某条旧决策，填其 id（可选）' },
      },
      required: ['text', 'kind'],
    } as unknown as Tool['parameters'],
  },
  {
    name: 'recordTaste',
    description:
      '把作者声明的文笔口味/去AI味偏好写入项目记忆，供 writer 写作与 auditor 审稿遵循。叙事黑名单类填 bannedTokens；定性偏好填 text。仅在作者明确表达偏好时调用；每次调用先征求同意。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        category: { type: 'string', enum: ['ai-tell', 'diction', 'rhythm', 'dialogue', 'structure', 'show-tell'] },
        severity: { type: 'string', enum: ['hard', 'soft'] },
        bannedTokens: { type: 'array', items: { type: 'string' } },
        group: { type: 'string' },
        supersedes: { type: 'string' },
      },
      required: ['text', 'category', 'severity'],
    } as unknown as Tool['parameters'],
  },
  {
    name: 'recordSecret',
    description:
      '把本格推理的"被隐藏真相/解答"写入项目记忆：凶手、诡计、动机、隐藏身份等，连同它在第几章对读者揭晓。供 writer 防早泄、auditor 验 fair-play。仅在作者明确确立某条解答时调用；每次调用先征求同意。返回的 id 用于后续 recordClue 挂伏笔。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '被隐藏的真相，一句话' },
        revealChapter: { type: 'number', description: '第几章对读者揭晓' },
        kind: { type: 'string', enum: ['culprit', 'trick', 'motive', 'identity', 'other'] },
      },
      required: ['text', 'revealChapter'],
    } as unknown as Tool['parameters'],
  },
  {
    name: 'recordClue',
    description:
      '为某条已记录的真相（secretId）登记一条公平伏笔：在第几章埋设、是否为红鲱鱼（misleading）。fair-play 要求每个解答揭晓前已公平埋过伏笔；红鲱鱼不计公平。仅在作者明确安排伏笔时调用；每次调用先征求同意。',
    parameters: {
      type: 'object',
      properties: {
        secretId: { type: 'string', description: '所支撑真相的 id（来自 recordSecret / getSecrets）' },
        text: { type: 'string', description: '伏笔内容' },
        plantedChapter: { type: 'number', description: '第几章埋设' },
        misleading: { type: 'boolean', description: 'true = 红鲱鱼，不计入公平埋伏（可选）' },
      },
      required: ['secretId', 'text', 'plantedChapter'],
    } as unknown as Tool['parameters'],
  },
]

export const READ_TOOLS: Tool[] = [
  { name: 'getProjectContext',
    description: '拉取当前章的完整编译上下文（长期锚/近期承接/相关事实）。需要全面了解"这章该继承什么、有哪些已确立事实"时调用。只读、自动执行。',
    parameters: { type: 'object', properties: { atChapter: { type: 'number', description: '默认=当前章' } } } as unknown as Tool['parameters'] },
  { name: 'getFactsAbout',
    description: '检索与某主体/关键词相关、在当前章成立的事实。想确认"某人/某物现在是什么状态"时调用。只读、自动执行。',
    parameters: { type: 'object', properties: { subject: { type: 'string' }, keywords: { type: 'array', items: { type: 'string' } }, atChapter: { type: 'number' } } } as unknown as Tool['parameters'] },
  { name: 'readBible', description: '读取设定圣经（故事框架/世界规则）。只读、自动执行。',
    parameters: { type: 'object', properties: {} } as unknown as Tool['parameters'] },
  { name: 'readHooksNear', description: '列出当前章活跃的伏笔。只读、自动执行。',
    parameters: { type: 'object', properties: { atChapter: { type: 'number' } } } as unknown as Tool['parameters'] },
  { name: 'getRecentDecisions',
    description: '列出本项目近期已确定的决策（叙事/流程）。想确认"我们之前定过什么"时调用。只读、自动执行。',
    parameters: { type: 'object', properties: { limit: { type: 'number' }, kind: { type: 'string', enum: ['narrative', 'process'] }, status: { type: 'string' } } } as unknown as Tool['parameters'] },
  { name: 'getTasteRules',
    description: '列出当前生效的文笔口味规则（去AI味）。只读、自动执行。',
    parameters: { type: 'object', properties: { category: { type: 'string' }, status: { type: 'string' } } } as unknown as Tool['parameters'] },
  { name: 'getSecrets',
    description: '列出当前本格秘密&伏笔账本（隐藏真相/揭示章/已埋伏笔，含 id 供 recordClue 引用）。只读、自动执行。',
    parameters: { type: 'object', properties: { status: { type: 'string', enum: ['hidden', 'revealed'] } } } as unknown as Tool['parameters'] },
  { name: 'readChapter',
    description: '读取指定章节的正文原文。需要回看某章实际成文内容时调用。只读、自动执行。',
    parameters: { type: 'object', properties: { chapter: { type: 'number', description: '章节号（正整数）' } }, required: ['chapter'] } as unknown as Tool['parameters'] },
  { name: 'searchChapters',
    description: '在全书章节正文中检索关键词，按命中次数排序返回章节号与片段。需要定位“某个情节/台词出现在哪章”时调用。只读、自动执行。',
    parameters: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number', minimum: 1, maximum: 20, description: '返回条数上限，默认 5，最大 20' } }, required: ['query'] } as unknown as Tool['parameters'] },
]

const READ_TOOL_NAMES: ReadonlySet<string> = new Set(READ_TOOLS.map((t) => t.name))
export function isReadTool(name: string): boolean { return READ_TOOL_NAMES.has(name) }

export interface ToolCallSummary {
  readonly agent: 'planner' | 'auditor' | 'orchestrator' | 'oracle'
  readonly summary: string
}

/**
 * Ship 2: short card labels for consent-free read tools (orchestrator-local).
 * Returns null for non-read tools so consent-path naming below is untouched.
 */
function summarizeReadToolCall(call: ToolCall): ToolCallSummary | null {
  if (!isReadTool(call.name)) return null
  const args = (call.arguments ?? {}) as Record<string, unknown>
  switch (call.name) {
    case 'getProjectContext': return { agent: 'orchestrator', summary: '读取项目上下文' }
    case 'getFactsAbout': {
      const subject = typeof args['subject'] === 'string' ? args['subject'] : ''
      return { agent: 'orchestrator', summary: subject ? `检索事实：${subject}` : '检索事实' }
    }
    case 'readBible': return { agent: 'orchestrator', summary: '读取设定圣经' }
    case 'readHooksNear': return { agent: 'orchestrator', summary: '查看活跃伏笔' }
    case 'getRecentDecisions': return { agent: 'orchestrator', summary: '查看近期决策' }
    case 'getTasteRules': return { agent: 'orchestrator', summary: '查看口味规则' }
    case 'getSecrets': return { agent: 'orchestrator', summary: '查看秘密账本' }
    case 'readChapter': {
      const chapter = typeof args['chapter'] === 'number' ? args['chapter'] : undefined
      return { agent: 'orchestrator', summary: chapter !== undefined ? `读取第 ${chapter} 章` : '读取章节' }
    }
    case 'searchChapters': {
      const query = typeof args['query'] === 'string' ? args['query'] : ''
      return { agent: 'orchestrator', summary: `搜索章节：${query.slice(0, 24)}` }
    }
    default: return { agent: 'orchestrator', summary: call.name }
  }
}

export function summarizeToolCall(call: ToolCall): ToolCallSummary {
  // Ship 2: read tools never reach consent; without this branch they would
  // fall through to the audit fallback with the wrong agent/summary.
  const read = summarizeReadToolCall(call)
  if (read) return read
  if (call.name === 'plan') {
    const range = String((call.arguments as { chapterRange?: unknown }).chapterRange ?? '?')
    return { agent: 'planner', summary: `出第 ${range} 章细纲` }
  }
  if (call.name === 'oracle' || call.name === 'scanMarket') {
    const q = String((call.arguments as { query?: unknown }).query ?? '扫榜')
    return { agent: 'oracle', summary: `市场神谕：${q.slice(0, 48)}` }
  }
  if (call.name === 'recordDecision') {
    const text = String((call.arguments as { text?: unknown }).text ?? '决策')
    return { agent: 'orchestrator', summary: `记录决策：${text}` }
  }
  if (call.name === 'recordTaste') {
    const text = String((call.arguments as { text?: unknown }).text ?? '口味')
    return { agent: 'orchestrator', summary: `记录口味：${text}` }
  }
  // audit
  const target = (call.arguments as { target?: { kind?: string; chapter?: number } }).target
  const what = target?.kind === 'chapter' ? `第 ${target.chapter} 章` : '选中文本'
  return { agent: 'auditor', summary: `审 ${what}` }
}
