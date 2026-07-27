/**
 * FoundationReviewerAgent — 5-dimension audit of the Architect's bookBible.
 *
 * Ported from nice-visvesvaraya (see docs/superpowers/specs/2026-05-25-p3-1-*.md).
 * Adapted to muses' BaseAgent shape: uses the agent runtime with an inline-built
 * system prompt (dimensions list differs by mode/language).
 *
 * Output format the LLM must emit:
 *   === DIMENSION: 1 ===
 *   分数：85
 *   意见：...
 *   === DIMENSION: 2 ===
 *   ...
 *   === OVERALL ===
 *   总分：82
 *   通过：是
 *   总评：...
 */

import type { AgentName } from '@muses/writing-contracts'
import type { AgentContext, ToolTrace, ValidationResult } from '@muses/writing-core'
import {
  BIBLE_FIELDS,
  buildBibleSummary,
  createBibleReadTools,
  runToolLoop,
} from '@muses/writing-core'
import { BaseAgent, type BaseAgentOptions } from './base.js'
import {
  architectBookRulesText,
  architectRolesText,
  type ArchitectOutput,
} from './architect.js'
import type { BibleContent } from '@muses/writing-core'

/** Project ArchitectOutput (V1 or V2) into BibleContent for read tools / summary. */
function toBibleContent(foundation: ArchitectOutput): BibleContent {
  return {
    storyFrame: foundation.storyFrame,
    volumeMap: foundation.volumeMap,
    roles: architectRolesText(foundation),
    bookRules: architectBookRulesText(foundation),
    pendingHooks: foundation.pendingHooks,
  }
}

export interface BookBibleReviewInput {
  readonly foundation: ArchitectOutput
  readonly mode: 'original' | 'fanfic' | 'series'
  readonly sourceCanon?: string
  readonly styleGuide?: string
}

export interface BookBibleReviewResult {
  readonly passed: boolean
  readonly totalScore: number
  readonly dimensions: ReadonlyArray<{
    readonly name: string
    readonly score: number
    readonly feedback: string
  }>
  readonly overallFeedback: string
}

const PASS_THRESHOLD = 80
const DIMENSION_FLOOR = 60

export class FoundationReviewerAgent extends BaseAgent<
  BookBibleReviewInput,
  BookBibleReviewResult
> {
  override readonly name: AgentName = 'foundation-reviewer'

  constructor(options: BaseAgentOptions = {}) {
    super(options)
  }

  /**
   * Override invoke directly — system prompt is dynamic (depends on mode +
   * language), so the loadPrompt() registry path doesn't fit. buildUserMessage
   * and parseResponse remain abstract on BaseAgent; we satisfy them with
   * minimal stubs that delegate to our local helpers.
   */
  override async invoke(
    input: BookBibleReviewInput,
    ctx: AgentContext,
  ): Promise<BookBibleReviewResult> {
    const dimensions =
      input.mode === 'original'
        ? originalDimensions(this.language)
        : derivativeDimensions(this.language, input.mode)

    const canonBlock = input.sourceCanon
      ? this.language === 'zh'
        ? `\n## 原作正典参照\n${input.sourceCanon.slice(0, 8000)}\n`
        : `\n## Source canon\n${input.sourceCanon.slice(0, 8000)}\n`
      : ''
    const styleBlock = input.styleGuide
      ? this.language === 'zh'
        ? `\n## 原作风格参照\n${input.styleGuide.slice(0, 2000)}\n`
        : `\n## Source style guide\n${input.styleGuide.slice(0, 2000)}\n`
      : ''

    const systemPrompt =
      this.language === 'en'
        ? buildEnglishReviewPrompt(dimensions, canonBlock, styleBlock)
        : buildChineseReviewPrompt(dimensions, canonBlock, styleBlock)

    const messages = [
      { role: 'system' as const, content: systemPrompt },
      {
        role: 'user' as const,
        content: shouldUseBibleReadTools(ctx)
          ? buildBibleSummary(toBibleContent(input.foundation), { stageHint: 'foundation-review' })
          : buildFoundationExcerpt(input.foundation, this.language),
      },
    ]

    if (shouldUseBibleReadTools(ctx)) {
      const readTools = createBibleReadTools(toBibleContent(input.foundation))
      const loopResult = await runToolLoop({
        runtime: ctx.runtime,
        request: {
          agent: this.name,
          stage: ctx.stage,
          bookId: ctx.bookId,
          ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
          messages,
          route: ctx.route,
          tools: readTools.tools,
          ...(ctx.signal ? { signal: ctx.signal } : {}),
        },
        executeTool: (call) => readTools.execute(call.name, call.arguments),
        termination: 'text-when-idle',
        validateFinal: foundationCoverageValidator,
        maxValidationNudges: 2,
        maxRounds: 12,
        // Without these the review phase emits nothing: the desktop stream sink
        // never fires, so the run reads as frozen for its whole duration.
        onFinalTextDelta: (delta) => {
          ctx.onAgentDelta?.({
            agent: this.name,
            stage: ctx.stage,
            kind: 'text',
            delta,
          })
        },
        onThinkingDelta: (delta) => {
          ctx.onAgentDelta?.({
            agent: this.name,
            stage: ctx.stage,
            kind: 'thinking',
            delta,
          })
        },
      })

      return parseReviewResult(loopResult.content, dimensions)
    }

    const result = await ctx.runtime.execute({
      agent: this.name,
      stage: ctx.stage,
      bookId: ctx.bookId,
      ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
      messages,
      route: ctx.route,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    })

    return parseReviewResult(result.content, dimensions)
  }

  // BaseAgent abstract method satisfactions (unused — invoke is overridden).
  protected override buildUserMessage(
    input: BookBibleReviewInput,
    _ctx: AgentContext,
  ): string {
    return buildFoundationExcerpt(input.foundation, this.language)
  }

  protected override parseResponse(
    raw: string,
    input: BookBibleReviewInput,
    _ctx: AgentContext,
  ): BookBibleReviewResult {
    const dimensions =
      input.mode === 'original'
        ? originalDimensions(this.language)
        : derivativeDimensions(this.language, input.mode)
    return parseReviewResult(raw, dimensions)
  }
}

// ─── Helpers (exported for testability) ───────────────────────────────────

export function originalDimensions(language: 'zh' | 'en'): ReadonlyArray<string> {
  return language === 'en'
    ? [
        'Core Conflict (Is there a clear, compelling central conflict that can sustain 40 chapters?)',
        'Opening Momentum (Can the first 5 chapters create a page-turning hook?)',
        'World Coherence (Is the worldbuilding internally consistent and specific?)',
        'Character Differentiation (Are the main characters distinct in voice and motivation?)',
        'Pacing Feasibility (Does the volume outline have enough variety — not the same beat for 10 chapters?)',
      ]
    : [
        '核心冲突（是否有清晰且有足够张力的核心冲突支撑40章？）',
        '开篇节奏（前5章能否形成翻页驱动力？）',
        '世界一致性（世界观是否内洽且具体？）',
        '角色区分度（主要角色的声音和动机是否各不相同？）',
        '节奏可行性（卷纲是否有足够变化——不会连续10章同一种节拍？）',
      ]
}

export function derivativeDimensions(
  language: 'zh' | 'en',
  mode: 'fanfic' | 'series',
): ReadonlyArray<string> {
  const modeLabel =
    mode === 'fanfic'
      ? language === 'en' ? 'Fan Fiction' : '同人'
      : language === 'en' ? 'Series' : '系列'

  return language === 'en'
    ? [
        `Source DNA Preservation (Does the ${modeLabel} respect the original's world rules, character personalities, and established facts?)`,
        `New Narrative Space (Is there a clear divergence point or new territory that gives the story room to be ORIGINAL, not a retelling?)`,
        'Core Conflict (Is the new story\'s central conflict compelling and distinct from the original?)',
        'Opening Momentum (Can the first 5 chapters create a page-turning hook without requiring 3 chapters of setup?)',
        `Pacing Feasibility (Does the outline avoid the trap of re-walking the original's plot beats?)`,
      ]
    : [
        `原作DNA保留（${modeLabel}是否尊重原作的世界规则、角色性格、已确立事实？）`,
        `新叙事空间（是否有明确的分岔点或新领域，让故事有原创空间，而非复述原作？）`,
        '核心冲突（新故事的核心冲突是否有足够张力且区别于原作？）',
        '开篇节奏（前5章能否形成翻页驱动力，不需要3章铺垫？）',
        `节奏可行性（卷纲是否避免了重走原作剧情节拍的陷阱？）`,
      ]
}

function buildChineseReviewPrompt(
  dimensions: ReadonlyArray<string>,
  canonBlock: string,
  styleBlock: string,
): string {
  return `你是一位资深小说编辑，正在审核一本新书的基础设定（世界观 + 大纲 + 规则）。

你需要从以下维度逐项打分（0-100），并给出具体意见：

${dimensions.map((dim, i) => `${i + 1}. ${dim}`).join('\n')}

## 评分标准
- 80+ 通过，可以开始写作
- 60-79 有明显问题，需要修改
- <60 方向性错误，需要重新设计

## 输出格式（严格遵守）
=== DIMENSION: 1 ===
分数：{0-100}
意见：{具体反馈}

=== DIMENSION: 2 ===
分数：{0-100}
意见：{具体反馈}

...（每个维度一个 block）

=== OVERALL ===
总分：{加权平均}
通过：{是/否}
总评：{1-2段总结，指出最大的问题和最值得保留的优点}
${canonBlock}${styleBlock}

审核时要严格。不要因为"还行"就给高分。80分意味着"可以直接开写，不需要改"。`
}

function buildEnglishReviewPrompt(
  dimensions: ReadonlyArray<string>,
  canonBlock: string,
  styleBlock: string,
): string {
  return `You are a senior fiction editor reviewing a new book's foundation (worldbuilding + outline + rules).

Score each dimension (0-100) with specific feedback:

${dimensions.map((dim, i) => `${i + 1}. ${dim}`).join('\n')}

## Scoring
- 80+ Pass — ready to write
- 60-79 Needs revision
- <60 Fundamental direction problem

## Output format (strict)
=== DIMENSION: 1 ===
Score: {0-100}
Feedback: {specific feedback}

=== DIMENSION: 2 ===
Score: {0-100}
Feedback: {specific feedback}

...

=== OVERALL ===
Total: {weighted average}
Passed: {yes/no}
Summary: {1-2 paragraphs — biggest problem and best quality}
${canonBlock}${styleBlock}

Be strict. 80 means "ready to write without changes."`
}

function buildFoundationExcerpt(
  foundation: ArchitectOutput,
  language: 'zh' | 'en',
): string {
  return language === 'en'
    ? `## Story Frame\n${truncatePlainText(foundation.storyFrame, 3000, language)}\n\n## Volume Map\n${truncateVolumeMap(foundation.volumeMap, 3000, language)}\n\n## Roles\n${truncateRoleBlocks(architectRolesText(foundation), 1500, language)}\n\n## Book Rules\n${truncateBookRules(architectBookRulesText(foundation), 1500, language)}\n\n## Initial Hooks\n${truncatePlainText(foundation.pendingHooks, 1000, language)}`
    : `## 世界设定\n${truncatePlainText(foundation.storyFrame, 3000, language)}\n\n## 卷纲\n${truncateVolumeMap(foundation.volumeMap, 3000, language)}\n\n## 角色\n${truncateRoleBlocks(architectRolesText(foundation), 1500, language)}\n\n## 规则\n${truncateBookRules(architectBookRulesText(foundation), 1500, language)}\n\n## 初始伏笔\n${truncatePlainText(foundation.pendingHooks, 1000, language)}`
}

interface RenderableBlock {
  readonly protectedText: string
  readonly detail: string
}

const CHINESE_VOLUME_NUMERAL = '[一二三四五六七八九十百千万零〇两\\d]+'
const VOLUME_HEADER_RE = new RegExp(
  `^#{1,6}\\s*(?:第\\s*${CHINESE_VOLUME_NUMERAL}\\s*卷|卷\\s*${CHINESE_VOLUME_NUMERAL}|Volume\\s+\\d+|Vol\\.?\\s*\\d+).*$`,
  'imu',
)
const ROLE_HEADER_RE = /^#{2,6}\s+\S.*$/mu
const PACING_HEADER_RE = /^#{1,6}\s*(?:节奏规则|节奏|Pacing Rules?|Pacing).*$/imu
const SENTINEL_VOLUME_HEADER_RE = /^---VOLUME---$/mu
const SENTINEL_PACING_HEADER_RE = /^---PACING_PRINCIPLES---$/mu
const SENTINEL_MARKER_RE = /^---[A-Z_]+---$/u

function truncatePlainText(
  text: string,
  limit: number,
  language: 'zh' | 'en',
): string {
  if (text.length <= limit) {
    return text
  }

  const marker = truncationMarker(text.length - limit, language)
  const keepLength = Math.max(0, limit - marker.length - 1)
  return `${text.slice(0, keepLength).trimEnd()}\n${marker}`
}

function truncateVolumeMap(
  text: string,
  limit: number,
  language: 'zh' | 'en',
): string {
  if (text.length <= limit) {
    return text
  }

  const usesSentinel = findHeaderStart(text, SENTINEL_VOLUME_HEADER_RE) >= 0
  const pacingStart = findHeaderStart(
    text,
    usesSentinel ? SENTINEL_PACING_HEADER_RE : PACING_HEADER_RE,
  )
  const outlineText = pacingStart >= 0 ? text.slice(0, pacingStart).trimEnd() : text
  const pacingText = pacingStart >= 0 ? text.slice(pacingStart).trim() : ''
  const volumeBlocks = splitHeaderBlocks(
    outlineText,
    usesSentinel ? SENTINEL_VOLUME_HEADER_RE : VOLUME_HEADER_RE,
  )

  if (volumeBlocks.length === 0) {
    return truncatePlainText(text, limit, language)
  }

  const renderableBlocks = volumeBlocks.map((block) => usesSentinel
    ? parseSentinelVolumeBlock(block)
    : parseProtectedBlock(block, isProtectedVolumeLine))
  const leadingText = outlineText.slice(0, volumeBlocks[0]!.start).trim()
  const protectedSegments = [
    ...(leadingText ? [leadingText] : []),
    ...renderableBlocks.map((block) => block.protectedText),
    ...(pacingText ? [pacingText] : []),
  ]

  return renderStructuredBlocks({
    blocks: renderableBlocks,
    protectedSegments,
    leadingText,
    trailingText: pacingText,
    limit,
    language,
    fallbackText: text,
  })
}

function truncateRoleBlocks(
  text: string,
  limit: number,
  language: 'zh' | 'en',
): string {
  if (text.length <= limit) {
    return text
  }

  const roleBlocks = splitHeaderBlocks(text, ROLE_HEADER_RE)
  if (roleBlocks.length === 0) {
    return truncatePlainText(text, limit, language)
  }

  const renderableBlocks = roleBlocks.map((block) =>
    parseProtectedBlock(block, isProtectedRoleLine),
  )
  const leadingText = text.slice(0, roleBlocks[0]!.start).trim()
  const trailingText = text.slice(roleBlocks[roleBlocks.length - 1]!.end).trim()
  const protectedSegments = [
    ...(leadingText ? [leadingText] : []),
    ...renderableBlocks.map((block) => block.protectedText),
    ...(trailingText ? [trailingText] : []),
  ]

  return renderStructuredBlocks({
    blocks: renderableBlocks,
    protectedSegments,
    leadingText,
    trailingText,
    limit,
    language,
    fallbackText: text,
  })
}

function truncateBookRules(
  text: string,
  limit: number,
  language: 'zh' | 'en',
): string {
  if (text.length <= limit) {
    return text
  }

  const entries = text
    .split(/\r?\n/u)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
    .map((line) => splitKeyValueLine(line))

  if (entries.length === 0 || entries.every((entry) => entry.value.length === 0)) {
    return truncatePlainText(text, limit, language)
  }

  const baseLength = entries.reduce((sum, entry) => sum + entry.key.length + 1, 0)
  const markers = entries.map((entry) =>
    entry.value.length > 0 ? truncationMarker(entry.value.length, language) : '',
  )
  const markerLength = markers.reduce(
    (sum, marker) => sum + (marker.length > 0 ? marker.length + 1 : 0),
    0,
  )
  const valueBudget = Math.max(0, limit - baseLength - markerLength)
  const valueLimit = Math.floor(valueBudget / entries.length)

  return entries
    .map((entry) => {
      if (entry.value.length <= valueLimit) {
        return `${entry.key}${entry.value}`
      }
      const keptValue = entry.value.slice(0, valueLimit).trimEnd()
      const omitted = entry.value.length - keptValue.length
      return `${entry.key}${keptValue}${keptValue ? ' ' : ''}${truncationMarker(omitted, language)}`
    })
    .join('\n')
}

function renderStructuredBlocks(input: {
  readonly blocks: readonly RenderableBlock[]
  readonly protectedSegments: readonly string[]
  readonly leadingText: string
  readonly trailingText: string
  readonly limit: number
  readonly language: 'zh' | 'en'
  readonly fallbackText: string
}): string {
  const protectedLength = input.protectedSegments.join('\n\n').length
  const markerLength = input.blocks.reduce(
    (sum, block) =>
      sum +
      (block.detail.length > 0
        ? truncationMarker(block.detail.length, input.language).length + 2
        : 0),
    0,
  )
  const detailBudget = Math.max(0, input.limit - protectedLength - markerLength)
  const detailLimit = input.blocks.length > 0
    ? Math.floor(detailBudget / input.blocks.length)
    : 0

  const renderedBlocks = input.blocks.map((block) => {
    if (block.detail.length === 0) {
      return block.protectedText
    }
    if (block.detail.length <= detailLimit) {
      return [block.protectedText, block.detail].filter(Boolean).join('\n')
    }
    const keptDetail = block.detail.slice(0, detailLimit).trimEnd()
    const omitted = block.detail.length - keptDetail.length
    return [
      block.protectedText,
      ...(keptDetail ? [keptDetail] : []),
      truncationMarker(omitted, input.language),
    ].join('\n')
  })

  const rendered = [
    ...(input.leadingText ? [input.leadingText] : []),
    ...renderedBlocks,
    ...(input.trailingText ? [input.trailingText] : []),
  ].join('\n\n')

  return rendered.length > 0 ? rendered : truncatePlainText(input.fallbackText, input.limit, input.language)
}

function parseProtectedBlock(
  block: { readonly text: string },
  isProtectedLine: (line: string, index: number) => boolean,
): RenderableBlock {
  const lines = block.text.split(/\r?\n/u)
  const protectedLines: string[] = []
  const detailLines: string[] = []

  lines.forEach((line, index) => {
    if (index === 0 || isProtectedLine(line, index)) {
      protectedLines.push(line)
    } else {
      detailLines.push(line)
    }
  })

  return {
    protectedText: protectedLines.join('\n').trim(),
    detail: detailLines.join('\n').trim(),
  }
}

function shouldUseBibleReadTools(ctx: AgentContext): boolean {
  const model = ctx.route.model.toLowerCase()
  return !model.includes('no-tools') && !model.includes('legacy')
}

const FOUNDATION_FIELD_LABELS: Record<(typeof BIBLE_FIELDS)[number], string> = {
  storyFrame: '世界设定',
  volumeMap: '卷纲',
  roles: '角色',
  bookRules: '规则',
  pendingHooks: '初始伏笔',
}

export function foundationCoverageValidator(_content: string, trace: ToolTrace): ValidationResult {
  const unread = BIBLE_FIELDS.filter((field) => {
    const coverage = trace.coverage[field]
    return !coverage || !coverage.complete
  })

  if (unread.length === 0) {
    return { status: 'pass' }
  }

  return {
    status: 'nudge',
    message: `你还没有读取以下 section 的完整内容：${unread.map((field) => FOUNDATION_FIELD_LABELS[field]).join('、')}。请调用 read_section 读取后再评分。`,
  }
}

function parseSentinelVolumeBlock(block: { readonly text: string }): RenderableBlock {
  const lines = block.text.split(/\r?\n/u)
  const protectedLines: string[] = []
  const detailLines: string[] = []
  let activeMarker = ''

  lines.forEach((line) => {
    if (SENTINEL_MARKER_RE.test(line)) {
      activeMarker = line
      protectedLines.push(line)
      return
    }
    if (/^(?:id|title):\s*\S/u.test(line)) {
      protectedLines.push(line)
      return
    }
    if (
      activeMarker === '---OBJECTIVE---'
      || activeMarker === '---KEY_RESULTS---'
      || activeMarker === '---IRREVERSIBLE_EVENT---'
    ) {
      protectedLines.push(line)
      return
    }
    detailLines.push(line)
  })

  return {
    protectedText: protectedLines.join('\n').trim(),
    detail: detailLines.join('\n').trim(),
  }
}

function splitHeaderBlocks(
  text: string,
  headerRe: RegExp,
): ReadonlyArray<{ readonly start: number; readonly end: number; readonly text: string }> {
  const flags = headerRe.flags.includes('g') ? headerRe.flags : `${headerRe.flags}g`
  const matcher = new RegExp(headerRe.source, flags)
  const matches = Array.from(text.matchAll(matcher))

  return matches.map((match, index) => {
    const start = match.index ?? 0
    const next = matches[index + 1]
    const end = next?.index ?? text.length
    return {
      start,
      end,
      text: text.slice(start, end).trim(),
    }
  })
}

function findHeaderStart(text: string, headerRe: RegExp): number {
  const matcher = new RegExp(headerRe.source, headerRe.flags)
  const match = matcher.exec(text)
  return match?.index ?? -1
}

function isProtectedVolumeLine(line: string): boolean {
  return /(?:^|\s)(?:Objective|Key Results?|OKR|KRs?|目标|核心目标|关键结果|卷尾不可逆事件|不可逆事件|不可逆转折)[：:：\s]/iu.test(line)
}

function isProtectedRoleLine(line: string): boolean {
  return /^\s*(?:tier|层级|级别|梯队|定位|id|role|aliases|tags|motivation|voice|weaknesses|blindSpots|quirkAllowlist|signatureTics|growthArc|contrastDetail|behavioralConstraints|knownInfo|unknownInfo)[：:]/iu.test(line) || /梯队/u.test(line)
}

function splitKeyValueLine(line: string): { readonly key: string; readonly value: string } {
  const separatorIndex = findFirstSeparator(line)
  if (separatorIndex < 0) {
    return { key: `${line}\n`, value: '' }
  }

  return {
    key: `${line.slice(0, separatorIndex + 1)} `,
    value: line.slice(separatorIndex + 1).trimStart(),
  }
}

function findFirstSeparator(line: string): number {
  const colon = line.indexOf(':')
  const fullWidthColon = line.indexOf('：')
  if (colon < 0) {
    return fullWidthColon
  }
  if (fullWidthColon < 0) {
    return colon
  }
  return Math.min(colon, fullWidthColon)
}

function truncationMarker(omittedChars: number, language: 'zh' | 'en'): string {
  const count = Math.max(1, omittedChars)
  return language === 'en'
    ? `[...omitted approximately ${count} chars of detail...]`
    : `[...此处省略约${count}字详细内容...]`
}

export function parseReviewResult(
  content: string,
  dimensions: ReadonlyArray<string>,
): BookBibleReviewResult {
  const parsedDimensions: Array<{
    name: string
    score: number
    feedback: string
  }> = []

  for (let i = 0; i < dimensions.length; i++) {
    const regex = new RegExp(
      `=== DIMENSION: ${i + 1} ===\\s*[\\s\\S]*?(?:分数|Score)[：:]\\s*(\\d+)[\\s\\S]*?(?:意见|Feedback)[：:]\\s*([\\s\\S]*?)(?==== |$)`,
    )
    const match = content.match(regex)
    parsedDimensions.push({
      name: dimensions[i]!,
      score: match ? parseInt(match[1]!, 10) : 50,
      feedback: match ? match[2]!.trim() : '(parse failed)',
    })
  }

  const totalScore =
    parsedDimensions.length > 0
      ? Math.round(
          parsedDimensions.reduce((sum, d) => sum + d.score, 0) /
            parsedDimensions.length,
        )
      : 0
  const anyBelowFloor = parsedDimensions.some((d) => d.score < DIMENSION_FLOOR)
  const passed = totalScore >= PASS_THRESHOLD && !anyBelowFloor

  const overallMatch = content.match(
    /=== OVERALL ===[\s\S]*?(?:总评|Summary)[：:]\s*([\s\S]*?)$/,
  )
  const overallFeedback = overallMatch ? overallMatch[1]!.trim() : '(parse failed)'

  return { passed, totalScore, dimensions: parsedDimensions, overallFeedback }
}
