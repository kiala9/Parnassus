/**
 * RevisionRelevanceReviewerAgent — P2-8 Call B for reaudit harness.
 *
 * Independently judges whether a user's revision actually addresses the
 * previous reviewer's feedback. Output is pass/fail + ≤30-char Chinese
 * rationale; NOT included in the main score (anti-bias decision).
 *
 * The main score (Call A) comes from FoundationReviewerAgent invoked
 * blind — only on the child content, no parent context. This Agent (Call
 * B) gets parent feedback + diff stats + child content as supplementary
 * signal, used purely for UI's "modification on-target?" visualization.
 *
 * Spec: docs/superpowers/specs/2026-05-25-p2-8-reaudit-harness-design.md
 */

import type { AgentName } from '@muses/writing-contracts'
import type { AgentContext } from '@muses/writing-core'
import { BaseAgent, type BaseAgentOptions } from './base.js'

// Local definitions — writing-agents cannot import from @muses/desktop.
// These mirror the shapes in desktop/shared/{ipc-contract,bookbible-diff}.ts
// and stay in sync via spec review.

export interface FieldDiffStats {
  field: 'storyFrame' | 'volumeMap' | 'roles' | 'bookRules' | 'pendingHooks'
  added: number
  removed: number
}

export interface BookBibleContent {
  storyFrame: string
  volumeMap: string
  roles: string
  bookRules: string
  pendingHooks: string
}

export interface ParentReviewSummary {
  /** All 5 dimensions from parent's audit; reviewer reads name + score + feedback. */
  dimensions: ReadonlyArray<{ name: string; score: number; feedback: string }>
  overallFeedback: string
}

export interface RevisionRelevanceInput {
  parent: ParentReviewSummary
  diffStats: ReadonlyArray<FieldDiffStats>
  child: BookBibleContent
}

export interface RevisionRelevanceResult {
  passed: boolean
  /** Truncated to 30 chars by parser. */
  rationale: string
}

const RATIONALE_MAX_CHARS = 30

export class RevisionRelevanceReviewerAgent extends BaseAgent<
  RevisionRelevanceInput,
  RevisionRelevanceResult
> {
  override readonly name: AgentName = 'revision-relevance-reviewer'

  constructor(options: BaseAgentOptions = {}) {
    super(options)
  }

  /**
   * Override invoke directly — system prompt is dynamic (includes parent
   * feedback + diff stats), so the registry-based loadPrompt() path
   * doesn't fit. Same pattern as FoundationReviewerAgent.
   */
  override async invoke(
    input: RevisionRelevanceInput,
    ctx: AgentContext,
  ): Promise<RevisionRelevanceResult> {
    const systemPrompt = buildRelevanceSystemPrompt()
    const userMessage = buildRelevanceUserMessage(input)

    const result = await ctx.runtime.execute({
      agent: this.name,
      stage: ctx.stage,
      bookId: ctx.bookId,
      ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
      route: ctx.route,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    })

    return parseRelevanceResult(result.content)
  }

  // BaseAgent abstract method satisfactions (unused — invoke is overridden).
  protected override buildUserMessage(
    input: RevisionRelevanceInput,
    _ctx: AgentContext,
  ): string {
    return buildRelevanceUserMessage(input)
  }

  protected override parseResponse(
    raw: string,
    _input: RevisionRelevanceInput,
    _ctx: AgentContext,
  ): RevisionRelevanceResult {
    return parseRelevanceResult(raw)
  }
}

// ─── Helpers (exported for testability) ───────────────────────────────────

export function buildRelevanceSystemPrompt(): string {
  return `你是中文网络小说设定稿修订评审。一份原始 bookBible 设定稿收到了 reviewer 反馈，用户基于反馈做了修订。请独立判断：用户的修订是否真的针对了反馈中提到的核心问题？

## 你的任务
独立判断：修订是否切中上次反馈的主要问题？

⚠️ 重要：**不要因为"用户做了修订"就给情面 pass**。
- 切中 = 修订内容回应了反馈中具体提到的问题（不是表面字数堆砌）
- 未切中 = 改动散乱 / 改的字段跟反馈不相关 / 仅微调表面

## 输出格式（严格 JSON，无额外说明文字）
{ "passed": true | false, "rationale": "≤ 30 字中文" }`
}

export function buildRelevanceUserMessage(input: RevisionRelevanceInput): string {
  const dimLines = input.parent.dimensions
    .map((d) => `- ${d.name} (${d.score}/100): ${d.feedback}`)
    .join('\n')

  const changedFields = input.diffStats.filter((s) => s.added + s.removed > 0)
  const diffLines = changedFields.length > 0
    ? changedFields.map((s) => `- ${s.field}: +${s.added} / -${s.removed} 字符`).join('\n')
    : '- (无字段改动 — 异常，理论上 harness 应拦截)'

  return `## 上一轮 reviewer 反馈（按维度）
${dimLines}

总体反馈：${input.parent.overallFeedback}

## 用户做了哪些字段改动（main 进程统计）
${diffLines}

## 修订后的 bookBible 全文
storyFrame:
${input.child.storyFrame}

volumeMap:
${input.child.volumeMap}

roles:
${input.child.roles}

bookRules:
${input.child.bookRules}

pendingHooks:
${input.child.pendingHooks}`
}

export function parseRelevanceResult(raw: string): RevisionRelevanceResult {
  // 1. Strip ```json ... ``` or bare ``` fences if present (LLM common artifact)
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim()

  // 2. Parse JSON; throw on failure (caller catches → Promise.allSettled rejection path)
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch (e) {
    throw new Error(
      `RevisionRelevance parse failed: ${
        e instanceof Error ? e.message : String(e)
      }; raw=${raw.slice(0, 200)}`,
    )
  }

  // 3. Validate shape
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof (parsed as { passed?: unknown }).passed !== 'boolean' ||
    typeof (parsed as { rationale?: unknown }).rationale !== 'string'
  ) {
    throw new Error(`RevisionRelevance shape invalid: ${cleaned.slice(0, 200)}`)
  }

  const { passed, rationale } = parsed as { passed: boolean; rationale: string }
  // 4. Truncate rationale to 30 chars (UI guarantee)
  return {
    passed,
    rationale:
      rationale.length > RATIONALE_MAX_CHARS
        ? `${rationale.slice(0, RATIONALE_MAX_CHARS)}…`
        : rationale,
  }
}
