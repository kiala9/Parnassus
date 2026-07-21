import { createHash } from 'node:crypto'
import { computeAnchor, type AuditAnchor } from '@muses/writing-contracts'
import type { AgentContext } from '@muses/writing-core'

export type MarkerEditableField =
  | 'storyFrame'
  | 'volumeMap'
  | 'roles'
  | 'bookRules'
  | 'pendingHooks'
  | 'codexEntries'

const EDITABLE_FIELDS = new Set<string>([
  'storyFrame',
  'volumeMap',
  'roles',
  'bookRules',
  'pendingHooks',
  'codexEntries',
])

/** Structured sections that require an exact local span for actionable AI revise. */
const STRICT_SEMANTIC_SECTIONS = new Set<string>([
  'pendingHooks',
  'volumeMap',
  'codexEntries',
])

export interface MarkerAgentInput {
  readonly dimensions: ReadonlyArray<{ readonly name: string; readonly score: number; readonly feedback: string }>
  readonly sections: Record<string, string>
}

export interface MarkerIssueRaw {
  readonly dimension: string
  readonly severity: 'block' | 'warn' | 'info'
  readonly section: string
  readonly evidence: string
  readonly description: string
  readonly suggestion: string
}

export interface MarkerIssue {
  readonly id: string
  readonly dimension: string
  readonly severity: 'block' | 'warn' | 'info'
  readonly section: MarkerEditableField
  readonly evidence: string
  readonly description: string
  readonly suggestion: string
  readonly anchor: AuditAnchor
}

export class MarkerAgent {
  readonly name = 'marker' as const

  async invoke(
    input: unknown,
    callLLMOrCtx: ((prompt: string) => Promise<string>) | AgentContext,
  ): Promise<MarkerIssue[]> {
    const markerInput = requireMarkerInput(input)
    const prompt = this.buildPrompt(markerInput)
    const response = typeof callLLMOrCtx === 'function'
      ? await callLLMOrCtx(prompt)
      : await this.invokeRuntime(prompt, callLLMOrCtx)
    const rawIssues = this.parseResponse(response)
    return this.processIssues(rawIssues, markerInput.sections)
  }

  private buildPrompt(input: MarkerAgentInput): string {
    const dimensions = input.dimensions
      .map((dimension) => `- ${dimension.name}（${dimension.score}分）: ${dimension.feedback}`)
      .join('\n')
    const sections = Object.entries(input.sections)
      .map(([field, text]) => `## ${field}\n${text}`)
      .join('\n\n')

    return [
      '你是 BookBible 审核标注代理。请从审核意见中抽取可定位到原文的逐条问题标注。',
      '',
      '重要：优先标注低分维度（<80分）的问题。低分维度的问题 severity 应该更高（block 或 warn）。',
      '高分维度（≥80分）的问题仍然可以标注，但 severity 通常为 info。',
      '每个维度的分数已标注在维度名称后面的括号里。',
      '',
      '只输出 JSON 数组。每个元素必须包含：dimension, severity, section, evidence, description, suggestion。',
      'severity 只能是 block、warn、info。section 只能是 storyFrame、volumeMap、roles、bookRules、pendingHooks、codexEntries。',
      '若正文含 codexEntries（V2 角色/设定词条 JSON），角色与设定问题必须标注在 codexEntries，evidence 必须是该 JSON 中的连续原文片段；不要用 roles/bookRules 投影散文当 evidence。',
      'evidence 必须是对应 section 中 8-60 字符的连续原文；找不到原文证据的问题不要输出。',
      '不要把 === SECTION === 分隔符当作 evidence；不要把 ## 标题、字段名、Markdown 噪声当作 evidence。',
      'evidence 必须保留原文全角/半角标点，不要改写、补标点、统一标点或省略号。',
      '如果某个维度没有可定位问题的维度不要输出；不要输出空 evidence、占位符、泛泛建议。',
      '',
      '示例 1：',
      JSON.stringify([{
        dimension: '核心冲突',
        severity: 'block',
        section: 'storyFrame',
        evidence: '主角发现星门正在崩塌。',
        description: '核心危机已经出现，但失败压力还不够具体。',
        suggestion: '补充倒计时或失败代价。',
      }]),
      '示例 2：',
      JSON.stringify([{
        dimension: '世界一致性',
        severity: 'warn',
        section: 'bookRules',
        evidence: '星门只能在午夜开启。',
        description: '规则清晰，但与后续白天开启情节可能冲突。',
        suggestion: '补充例外条件或统一开启时间。',
      }]),
      '',
      '## 审核维度意见',
      dimensions,
      '',
      '## 可标注正文',
      sections,
    ].join('\n')
  }

  private parseResponse(response: string): MarkerIssueRaw[] {
    const trimmed = stripJsonFence(response.trim())
    const parsed: unknown = JSON.parse(trimmed)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isMarkerIssueRaw)
  }

  private processIssues(
    rawIssues: MarkerIssueRaw[],
    sections: Record<string, string>,
  ): MarkerIssue[] {
    const issues: MarkerIssue[] = []
    for (const issue of rawIssues) {
      const evidence = issue.evidence.trim()
      if (evidence.length === 0) continue
      if (!EDITABLE_FIELDS.has(issue.section)) continue
      const sectionText = sections[issue.section]
      if (!sectionText) continue
      // Hook/volume/codexEntries: actionable rail requires an exact local span
      // in section text. Audit-only paraphrases stay in auditReport — never as
      // Marker cards. Range sections still accept fuzzy (but not none).
      const anchor = computeAnchor(evidence, sectionText)
      if (STRICT_SEMANTIC_SECTIONS.has(issue.section)) {
        if (
          anchor.matchQuality !== 'exact'
          || typeof anchor.charStart !== 'number'
          || typeof anchor.charEnd !== 'number'
          || anchor.charEnd < anchor.charStart
        ) {
          continue
        }
      } else if (anchor.matchQuality === 'none') {
        continue
      }
      issues.push({
        id: this.stableId(issue.dimension, issue.section, evidence),
        dimension: issue.dimension,
        severity: issue.severity,
        section: issue.section as MarkerEditableField,
        evidence,
        description: issue.description,
        suggestion: issue.suggestion,
        anchor,
      })
    }
    return issues
  }

  private stableId(dimension: string, section: string, evidence: string): string {
    const hash = createHash('sha256')
      .update(`${dimension}|${section}|${evidence.slice(0, 100)}`)
      .digest('hex')
      .slice(0, 12)
    return `mk-${hash}`
  }

  private async invokeRuntime(prompt: string, ctx: AgentContext): Promise<string> {
    const result = await ctx.runtime.execute({
      agent: this.name,
      stage: ctx.stage,
      bookId: ctx.bookId,
      ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
      messages: [
        {
          role: 'system',
          content: '你是 BookBible 审核标注代理。只输出 JSON 数组，不要解释。',
        },
        { role: 'user', content: prompt },
      ],
      route: ctx.route,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    })
    return result.content
  }
}

function stripJsonFence(raw: string): string {
  const jsonFence = raw.match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/)
  return jsonFence?.[1]?.trim() ?? raw
}

function isMarkerIssueRaw(value: unknown): value is MarkerIssueRaw {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return typeof candidate.dimension === 'string'
    && (candidate.severity === 'block' || candidate.severity === 'warn' || candidate.severity === 'info')
    && typeof candidate.section === 'string'
    && typeof candidate.evidence === 'string'
    && typeof candidate.description === 'string'
    && typeof candidate.suggestion === 'string'
}

function requireMarkerInput(input: unknown): MarkerAgentInput {
  if (typeof input !== 'object' || input === null) {
    throw new Error('MarkerAgent input must be an object')
  }
  const candidate = input as Record<string, unknown>
  if (!Array.isArray(candidate.dimensions)) {
    throw new Error('MarkerAgent input missing dimensions')
  }
  if (
    typeof candidate.sections !== 'object'
    || candidate.sections === null
    || Array.isArray(candidate.sections)
  ) {
    throw new Error('MarkerAgent input missing sections')
  }
  return input as MarkerAgentInput
}
