import {
  retrieve, compileContext, effectiveSecrets, effectiveTasteRules,
  buildNarrativeReadModel, resolveHooks,
  isCodexRevealed, renderCodexBookRules, renderCodexRolesForPlanner,
  type NarrativeReadModel, type RankedFact,
} from '@muses/writing-core'
import type { RuntimeState, ContextItem, CodexEntry, OutlineDocument } from '@muses/writing-contracts'

export interface ReadToolContext {
  readonly state: RuntimeState
  readonly currentChapter: number
  readonly codexEntries?: readonly CodexEntry[]
  readonly outlineDocument?: OutlineDocument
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
    default: return { text: `（未知只读工具：${name}）`, usedFactIds: [] }
  }
}
