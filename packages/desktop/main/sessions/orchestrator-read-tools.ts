import {
  retrieve, compileContext, effectiveSecrets, effectiveTasteRules,
  buildNarrativeReadModel, resolveHooks,
  isCodexRevealed, renderCodexBookRules, renderCodexRolesForPlanner,
  type NarrativeReadModel, type RankedFact,
} from '@muses/writing-core'
import type { RuntimeState, ContextItem, CodexEntry, OutlineDocument } from '@muses/writing-contracts'
import { listChapterNumbers, readChapterText } from '../book/chapter-text'

export interface ReadToolContext {
  readonly state: RuntimeState
  readonly currentChapter: number
  readonly codexEntries?: readonly CodexEntry[]
  readonly outlineDocument?: OutlineDocument
  /**
   * Ship 2: book root for chapter tools (readChapter / searchChapters).
   * Absent when no book is bound — the chapter executors answer with a clean
   * "未绑定书籍" error instead of throwing.
   */
  readonly bookRoot?: string
}
export interface ReadToolResult {
  readonly text: string
  readonly usedFactIds: string[]
}

function planStub(chapter: number) {
  // Orchestrator chat has no PlannerOutput; compileContext only needs a minimal
  // plan shape (chapter + threadRefs + body). Empty body -> L3 query degrades,
  // L1/L2 still full. (spec §8.2)
  return { frontmatter: { chapter, threadRefs: [] as string[] }, body: '' }
}

function readModelFor(ctx: ReadToolContext): NarrativeReadModel {
  if (!ctx.codexEntries) {
    throw new Error(
      "orchestrator-read-tools: codexEntries required for narrative read model",
    )
  }
  return buildNarrativeReadModel({
    state: ctx.state,
    codexEntries: ctx.codexEntries,
    ...(ctx.outlineDocument ? { outlineDocument: ctx.outlineDocument } : {}),
  })
}

function renderFacts(ranked: RankedFact[]): string {
  if (ranked.length === 0) return '（无相关事实）'
  return ranked.map((r) => `- ${r.fact.subject}${r.fact.predicate}${r.fact.object}（${r.explanation}）`).join('\n')
}

function getProjectContext(args: { atChapter?: number }, ctx: ReadToolContext): ReadToolResult {
  const atChapter = args.atChapter ?? ctx.currentChapter
  const readModel = readModelFor(ctx)
  const compiled = compileContext({
    state: ctx.state,
    plan: planStub(atChapter) as never,
    atChapter,
    readModel,
  })
  const items: ContextItem[] = [...compiled.longTerm, ...compiled.recent, ...compiled.query]
  const lines = items.map((i) => `[${i.layer}] ${i.excerpt}（${i.reason}）`)
  const text = `# 项目上下文（第 ${atChapter} 章）\n${lines.join('\n') || '（暂无）'}`
  const usedFactIds = items.filter((i) => i.sourceKind === 'fact').map((i) => i.sourceId)
  return { text, usedFactIds }
}

function getFactsAbout(args: { subject?: string; keywords?: string[]; atChapter?: number }, ctx: ReadToolContext): ReadToolResult {
  const atChapter = args.atChapter ?? ctx.currentChapter
  const ranked = retrieve(
    { atChapter, purpose: 'context_compile', temporalScope: 'live_only',
      ...(args.subject ? { subject: args.subject } : {}),
      ...(args.keywords ? { keywords: args.keywords } : {}) },
    ctx.state,
    undefined,
    readModelFor(ctx),
  )
  return { text: renderFacts(ranked), usedFactIds: ranked.map((r) => r.fact.id) }
}

const ACTIVE_HOOK = new Set(['planted', 'progressing', 'pressured', 'near_payoff'])

/**
 * Story frame stays on the author-authored bookBible; world rules and roles are
 * narrative truth and now come from Codex, reveal-filtered to the current
 * chapter so an unrevealed entry cannot leak through the read tool.
 */
function readBible(ctx: ReadToolContext): ReadToolResult {
  const bb = ctx.state.bookBible
  const revealed = (ctx.codexEntries ?? []).filter(
    (entry) => entry.status !== 'archived' && isCodexRevealed(entry, ctx.currentChapter),
  )
  const parts: string[] = []
  if (bb.storyFrame.trim()) parts.push(`## 故事框架\n${bb.storyFrame}`)
  const rules = renderCodexBookRules(revealed)
  if (rules.trim()) parts.push(`## 世界规则\n${rules}`)
  const roles = renderCodexRolesForPlanner(revealed)
    .map((role) => `- ${role.name}：${role.content}`)
    .join('\n')
  if (roles.trim()) parts.push(`## 角色\n${roles}`)
  return { text: parts.join('\n\n') || '（设定圣经尚未建立）', usedFactIds: [] }
}

function readHooksNear(args: { atChapter?: number }, ctx: ReadToolContext): ReadToolResult {
  const atChapter = args.atChapter ?? ctx.currentChapter
  const active = resolveHooks(readModelFor(ctx), ctx.state).filter((h) => ACTIVE_HOOK.has(h.status))
  const lines = active.map((h) => `- ${h.id}（${h.status}，距上次推进 ${atChapter - h.lastAdvancedChapter} 章）：${h.description}`)
  return { text: lines.join('\n') || '（当前无活跃伏笔）', usedFactIds: [] }
}

function getRecentDecisions(args: { limit?: number; kind?: string; status?: string }, ctx: ReadToolContext): ReadToolResult {
  const status = args.status ?? 'active'
  let decisions = (ctx.state.decisions ?? []).filter((d) => d.status === status)
  if (args.kind) decisions = decisions.filter((d) => d.kind === args.kind)
  const sorted = [...decisions].sort(
    (a, b) => b.decidedAtChapter - a.decidedAtChapter || b.createdAt.localeCompare(a.createdAt),
  )
  const limited = sorted.slice(0, args.limit ?? 20)
  const lines = limited.map(
    (d) => `- [第${d.decidedAtChapter}章·${d.kind}] ${d.text}${d.rationale ? `（因：${d.rationale}）` : ''}`,
  )
  return { text: lines.join('\n') || '（暂无已记录决策）', usedFactIds: [] }
}

function getTasteRules(args: { category?: string; status?: string }, ctx: ReadToolContext): ReadToolResult {
  const status = args.status ?? 'active'
  let rules = effectiveTasteRules(ctx.state).filter((r) => r.status === status)
  if (args.category) rules = rules.filter((r) => r.category === args.category)
  const lines = rules.map((r) => `- [${r.severity}·${r.category}] ${r.text}${r.bannedTokens.length ? `（禁用：${r.bannedTokens.join('、')}）` : ''}`)
  return { text: lines.join('\n') || '（暂无口味规则）', usedFactIds: [] }
}

function getSecrets(args: { status?: string }, ctx: ReadToolContext): ReadToolResult {
  let secrets = effectiveSecrets(ctx.state, readModelFor(ctx))
  if (args.status) secrets = secrets.filter((s) => s.status === args.status)
  const lines = secrets.map((s) => {
    const clues = (s.clues ?? []).length
      ? s.clues.map((c) => `「${c.text}」(第${c.plantedChapter}章${c.misleading ? '·误导' : ''})`).join('、')
      : '（无伏笔）'
    return `- [${s.status}·第${s.revealChapter}章揭] ${s.text}（id=${s.id}）｜伏笔：${clues}`
  })
  return { text: lines.join('\n') || '（暂无秘密账本）', usedFactIds: [] }
}

/** Ship 2: cap a returned chapter body so one tool result cannot flood the turn. */
const CHAPTER_TEXT_MAX_LEN = 4000

function readChapter(args: { chapter?: number }, ctx: ReadToolContext): ReadToolResult {
  if (!ctx.bookRoot) return { text: '（当前会话未绑定书籍，无法读取章节）', usedFactIds: [] }
  const chapter = args.chapter
  if (typeof chapter !== 'number' || !Number.isInteger(chapter) || chapter < 1) {
    return { text: '（readChapter 需要正整数章节号）', usedFactIds: [] }
  }
  const text = readChapterText(ctx.bookRoot, chapter)
  if (!text.trim()) return { text: `（第 ${chapter} 章不存在或尚未成文）`, usedFactIds: [] }
  if (text.length > CHAPTER_TEXT_MAX_LEN) {
    return {
      text: `${text.slice(0, CHAPTER_TEXT_MAX_LEN)}\n\n…（章节过长，已截断，全文 ${text.length} 字）`,
      usedFactIds: [],
    }
  }
  return { text, usedFactIds: [] }
}

/** Snippet half-width around the first search hit. */
const SEARCH_SNIPPET_RADIUS = 30
/** Hard result cap: a model-supplied limit must not flood the next turn. */
export const SEARCH_CHAPTERS_MAX_RESULTS = 20

function searchChapters(args: { query?: string; limit?: number }, ctx: ReadToolContext): ReadToolResult {
  if (!ctx.bookRoot) return { text: '（当前会话未绑定书籍，无法搜索章节）', usedFactIds: [] }
  const query = (args.query ?? '').trim()
  if (!query) return { text: '（searchChapters 需要非空关键词）', usedFactIds: [] }
  const limit =
    typeof args.limit === 'number' && Number.isInteger(args.limit) && args.limit > 0
      ? Math.min(args.limit, SEARCH_CHAPTERS_MAX_RESULTS)
      : 5
  // Naive substring match across committed chapters, ranked by hit count.
  const hits: Array<{ chapter: number; count: number; firstIdx: number; text: string }> = []
  for (const chapter of listChapterNumbers(ctx.bookRoot)) {
    const text = readChapterText(ctx.bookRoot, chapter)
    if (!text) continue
    let count = 0
    let firstIdx = -1
    let from = 0
    for (;;) {
      const idx = text.indexOf(query, from)
      if (idx < 0) break
      count += 1
      if (firstIdx < 0) firstIdx = idx
      from = idx + 1
    }
    if (count > 0) hits.push({ chapter, count, firstIdx, text })
  }
  hits.sort((a, b) => b.count - a.count || a.chapter - b.chapter)
  const top = hits.slice(0, limit)
  if (top.length === 0) return { text: `（没有章节正文包含「${query}」）`, usedFactIds: [] }
  const lines = top.map((hit) => {
    const start = Math.max(0, hit.firstIdx - SEARCH_SNIPPET_RADIUS)
    const end = Math.min(hit.text.length, hit.firstIdx + query.length + SEARCH_SNIPPET_RADIUS)
    const snippet =
      `${start > 0 ? '…' : ''}${hit.text.slice(start, end).replace(/\s+/g, ' ')}${end < hit.text.length ? '…' : ''}`
    return `- 第 ${hit.chapter} 章（命中 ${hit.count} 次）：${snippet}`
  })
  return { text: lines.join('\n'), usedFactIds: [] }
}

export function executeReadTool(name: string, rawArgs: unknown, ctx: ReadToolContext): ReadToolResult {
  const args = (rawArgs ?? {}) as Record<string, unknown>
  switch (name) {
    case 'getProjectContext': return getProjectContext(args, ctx)
    case 'getFactsAbout': return getFactsAbout(args, ctx)
    case 'readBible': return readBible(ctx)
    case 'readHooksNear': return readHooksNear(args, ctx)
    case 'getRecentDecisions': return getRecentDecisions(args, ctx)
    case 'getTasteRules': return getTasteRules(args, ctx)
    case 'getSecrets': return getSecrets(args, ctx)
    case 'readChapter': return readChapter(args, ctx)
    case 'searchChapters': return searchChapters(args, ctx)
    default: return { text: `（未知只读工具：${name}）`, usedFactIds: [] }
  }
}
