/**
 * Editor-prompt assembly engine (P6-2-②).
 *
 * Resolves the named placeholders in an editor preset body ({选区} {前文}
 * {后文} {指令} {前情} {相关角色} {相关钩子} {世界观} + {世界观.框架}/{世界观.规则})
 * into a concrete user message, paired with a system message. Pure + fully
 * dependency-injected so it unit-tests without Electron / book-manager.
 *
 * Decoupled from the exact writing-contracts RuntimeState type via the minimal
 * Assemble* shapes below — the real RuntimeState is structurally assignable at
 * the IPC boundary (see editor-prompt-handlers).
 */

import {
  matchCharacters,
  renderCharacter,
  type MatchableCharacter,
} from './character-matcher.js'

export const DEFAULT_EDITOR_SYSTEM =
  '你是一位资深中文小说编辑，精通中文网络小说的写作与润色。请严格按照下面给出的具体任务处理选中的文字，保留原文的人称、时态、语气与风格。按任务的输出要求作答，不要添加与任务无关的前后缀或寒暄。'

export interface AssembleHook {
  status?: string
  description?: string
  summary?: string
  label?: string
}

export interface AssembleSummary {
  chapter?: number
  summary?: string
  text?: string
}

export interface AssembleRuntime {
  /** Codex-projected characters (read-model), not raw RuntimeState.characters. */
  characters?: MatchableCharacter[]
  /** Codex-projected hooks (read-model), not raw RuntimeState.hooks. */
  hooks?: AssembleHook[]
  summaries?: AssembleSummary[]
  /**
   * Author-authored documents only. `bookRules` deliberately does NOT live here
   * any more: rules are narrative truth and come from Codex via `worldRules`.
   */
  bookBible?: { storyFrame?: string; volumeMap?: string }
  /**
   * World rules rendered from Codex world_rule entries by the caller. Kept as a
   * pre-rendered string so this module stays free of Codex/core dependencies and
   * unit-testable without Electron.
   */
  worldRules?: string
}

export interface AssembleInput {
  promptId: string
  bookId: string
  chapter?: number
  /** Renderer-owned working document for non-chapter prompt surfaces. */
  documentText?: string
  selection: string
  range?: { from: number; to: number }
  instruction?: string
}

export interface AssembleDeps {
  loadPrompt(promptId: string): { body: string; system?: string }
  runtimeState: AssembleRuntime | null
  readChapterText(chapter: number): string
  /** chars of surrounding prose for {前文}/{后文}. Default 500. */
  contextChars?: number
  /** max related characters/hooks. Default 6. */
  topK?: number
}

export interface AssembleResult {
  system: string
  user: string
  matchedCharacters: Array<{ id: string; name: string; role: string }>
}

const HOOK_INACTIVE = new Set(['paid_off', 'resolved', 'abandoned'])

function safe<T>(fn: () => T): T | undefined {
  try {
    return fn()
  } catch {
    return undefined
  }
}

export function assembleEditorPrompt(
  input: AssembleInput,
  deps: AssembleDeps,
): AssembleResult {
  const prompt = deps.loadPrompt(input.promptId)
  const system =
    prompt.system && prompt.system.trim().length > 0
      ? prompt.system
      : DEFAULT_EDITOR_SYSTEM

  const rt = deps.runtimeState
  const span = deps.contextChars ?? 500
  const topK = deps.topK ?? 6
  const fullText = input.documentText
    ?? (typeof input.chapter === 'number'
      ? safe(() => deps.readChapterText(input.chapter!)) ?? ''
      : '')

  let before = ''
  let after = ''
  if (input.range && fullText) {
    before = fullText.slice(Math.max(0, input.range.from - span), input.range.from)
    after = fullText.slice(input.range.to, input.range.to + span)
  } else if (fullText && input.selection) {
    const idx = fullText.indexOf(input.selection)
    if (idx >= 0) {
      before = fullText.slice(Math.max(0, idx - span), idx)
      const end = idx + input.selection.length
      after = fullText.slice(end, end + span)
    }
  }

  const scanText = `${input.selection}\n${before}`
  const matched = matchCharacters(scanText, rt?.characters, { topK })

  const storySoFar = (rt?.summaries ?? [])
    .map((s) => s.summary ?? s.text ?? '')
    .filter((x) => x.length > 0)
    .join('\n')

  const relatedHooks = (rt?.hooks ?? [])
    .filter((h) => !h.status || !HOOK_INACTIVE.has(h.status))
    .slice(0, topK)
    .map((h) => h.description ?? h.summary ?? h.label ?? '')
    .filter((x) => x.length > 0)
    .join('\n')

  const bb = rt?.bookBible
  const frame = bb?.storyFrame ?? ''
  const rules = rt?.worldRules ?? ''
  const world = [frame, bb?.volumeMap ?? '', rules]
    .filter((x) => x.length > 0)
    .join('\n\n')

  const values: Record<string, string> = {
    选区: input.selection,
    指令: input.instruction ?? '',
    前文: before,
    后文: after,
    前情: storySoFar,
    相关角色: matched.map(renderCharacter).join('\n'),
    相关钩子: relatedHooks,
    世界观: world,
    '世界观.框架': frame,
    '世界观.规则': rules,
  }

  const user = prompt.body.replace(/\{([^{}]+)\}/g, (m, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? (values[key] ?? m) : m,
  )

  return {
    system,
    user,
    matchedCharacters: matched.map((c) => ({
      id: c.id,
      name: c.name,
      role: c.role,
    })),
  }
}
