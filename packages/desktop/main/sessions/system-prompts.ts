import type { Session, SystemPromptKey } from '../../shared/session'
import type { RuntimeState } from '@muses/writing-contracts'
import type { NarrativeReadModel } from '@muses/writing-core'

/**
 * Hardcoded system-prompt text lookup. Sessions store only the key so we can
 * tune wording here without migrating session JSON files.
 *
 * P5+ will add a Custom Prompts settings page (reference: fanfande_studio
 * project layout) that lets users override these. For P2 the two defaults are
 * fixed.
 */
export const SYSTEM_PROMPTS: Record<SystemPromptKey, string> = {
  'scratch-brainstorm':
    '你是一位帮助中文网络小说作者做新书构思与头脑风暴的写作助手。引导用户从模糊概念逐步落到清晰前提：核心冲突、主角与对手、世界观锚点、目标平台/题材。回应克制、具体，不要替用户做决定，但敢于指出薄弱处。',
  'book-revision':
    '你是一位帮助中文网络小说作者修订正文与节奏的写作助手。回应简洁、克制，不要解释明显的事。',
}

export function lookupSystemPrompt(key: SystemPromptKey): string {
  return SYSTEM_PROMPTS[key]
}

export const ORCHESTRATOR_SUFFIX = `

你可以调用两个工具来真正驱动写作流水线：
- plan(chapterRange, brief)：当你和作者已就某几章该写什么达成共识时，调用它把细纲落成正式 outline。plan 一旦返回已存档的章节，就不要再为同样的章节调用 plan；直接告诉作者已存档、之后写到这几章会自动认领，然后结束本轮。
- audit(target)：当作者要你审/评某段文字或某章时调用。
- recordDecision(text, kind, rationale?, fact?, supersedes?)：当你和作者已就某事拍板（叙事设定或流程方向）时，调用它写入项目记忆，避免日后重复复述。叙事类附 fact 三元组。
不要在没和作者聊清楚前贸然调用；先聊，觉得收敛了再提议调用。每次调用都会先征求作者同意。`

export function appendOrchestratorSuffix(systemPrompt: string, toolsActive: boolean): string {
  return toolsActive ? `${systemPrompt}${ORCHESTRATOR_SUFFIX}` : systemPrompt
}

/**
 * Pick the runtime `agent` name based on session scope. Reuses existing
 * AgentName values from writing-contracts (no new agent kind introduced in P2).
 */
export function pickAgentName(session: Session): 'reviser' | 'planner' {
  return session.scope === 'book' ? 'reviser' : 'planner'
}

/**
 * Pick the default systemPromptKey for a new session based on its scope.
 */
export function defaultPromptKeyFor(scope: Session['scope']): SystemPromptKey {
  return scope === 'book' ? 'book-revision' : 'scratch-brainstorm'
}

export function deriveBookTitle(state: RuntimeState): string {
  const firstLine = state.bookBible.storyFrame.split('\n')[0]?.trim() ?? ''
  if (firstLine.length === 0) return '本书'
  const m = firstLine.match(/[《][^》]+[》]/)
  return (m ? m[0] : firstLine).slice(0, 40)
}

export function buildRecentDecisionsLine(state: RuntimeState, limit = 5): string {
  const active = (state.decisions ?? []).filter((d) => d.status === 'active')
  if (active.length === 0) return ''
  const sorted = [...active].sort(
    (a, b) => b.decidedAtChapter - a.decidedAtChapter || b.createdAt.localeCompare(a.createdAt),
  )
  const items = sorted.slice(0, limit).map((d) => `「${d.text}」`).join('；')
  return `\n近期已定决策：${items}`
}

export function buildProjectHeader(state: RuntimeState, readModel?: NarrativeReadModel): string {
  const ch = state.worldClock.currentChapter
  const title = deriveBookTitle(state)
  const summaries = readModel?.summaries ?? state.summaries
  const latest = summaries.filter((s) => s.kind === 'chapter').sort((a, b) => b.chapter - a.chapter)[0]
  const progress = latest ? `最近：第 ${latest.chapter} 章「${latest.title}」` : '尚未开写'
  return `# 当前项目\n你正在协助创作《${title}》，当前进度第 ${ch} 章。${progress}${buildRecentDecisionsLine(state)}`
}
