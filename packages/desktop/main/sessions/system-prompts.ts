import type { Session, SystemPromptKey } from '../../shared/session'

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

/**
 * Pick the SubagentClient `agent` name based on session scope. Reuses existing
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
