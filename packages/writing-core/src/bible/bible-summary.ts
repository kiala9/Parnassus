import { BIBLE_FIELDS } from './bible-types.js'
import type { BibleContent, BibleField } from './bible-types.js'

export type BibleSummaryStageHint =
  | 'foundation-review'
  | 'writer'
  | 'auditor'
  | 'general'

interface BibleSummaryOptions {
  readonly stageHint?: BibleSummaryStageHint
}

const FIELD_LABELS: Record<BibleField, string> = {
  storyFrame: '世界设定',
  volumeMap: '卷纲',
  roles: '角色',
  bookRules: '规则',
  pendingHooks: '伏笔',
}

export function buildBibleSummary(
  bible: BibleContent,
  opts: BibleSummaryOptions = {},
): string {
  const rows = BIBLE_FIELDS.map((field) => {
    const text = bible[field]
    return `| ${FIELD_LABELS[field]} (${field}) | ${text.length} | ${summarizeField(field, text)} |`
  })

  return [
    '## 设定稿概览',
    '',
    '| Section | 字数 | 概要 |',
    '|---------|------|------|',
    ...rows,
    '',
    '使用 `read_section` 工具获取任意 section 的详细内容。大 section 支持分页读取（cursor + maxChars）。',
    stageInstruction(opts.stageHint ?? 'general'),
  ].filter((line) => line.length > 0).join('\n')
}

function summarizeField(field: BibleField, text: string): string {
  const preview = firstLinePreview(text)
  switch (field) {
    case 'storyFrame':
      return preview
    case 'volumeMap':
      return summarizeStructuredField(field, text, parseVolumeHeaders(text), '卷', preview)
    case 'roles':
      return summarizeStructuredField(field, text, parseRoleHeaders(text), '人', preview)
    case 'bookRules':
      return summarizeStructuredField(field, text, parseRuleKeys(text), '条', preview)
    case 'pendingHooks':
      return summarizeStructuredField(field, text, parseHookItems(text), '条', preview)
  }
}

function summarizeStructuredField(
  field: BibleField,
  text: string,
  items: readonly string[],
  unit: string,
  preview: string,
): string {
  if (text.trim().length > 0 && items.length === 0) {
    return `${field} 解析失败；请用 read_section('${field}') 读取原文。${preview}`
  }

  const itemSummary = items.length > 0
    ? `${items.length}${unit}：${items.slice(0, 6).join(' / ')}`
    : `0${unit}`
  return `${itemSummary}。（首行预览：${preview}）`
}

function parseVolumeHeaders(text: string): readonly string[] {
  return Array.from(
    text.matchAll(/^#{1,6}\s*((?:第\s*[一二三四五六七八九十百千万零〇两\d]+\s*卷|卷\s*[一二三四五六七八九十百千万零〇两\d]+|Volume\s+\d+|Vol\.?\s*\d+).*)$/gimu),
    (match) => match[1]?.trim() ?? '',
  ).filter(Boolean)
}

function parseRoleHeaders(text: string): readonly string[] {
  return Array.from(
    text.matchAll(/^#{2,6}\s+(.+)$/gmu),
    (match) => stripMarkdownNoise(match[1] ?? ''),
  ).filter(Boolean)
}

function parseRuleKeys(text: string): readonly string[] {
  return text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .map((line) => {
      const index = firstColonIndex(line)
      return index >= 0 ? line.slice(0, index).trim() : ''
    })
    .filter(Boolean)
}

function parseHookItems(text: string): readonly string[] {
  const listItems = Array.from(
    text.matchAll(/^\s*[-*]\s+(.+)$/gmu),
    (match) => clipPreview(stripMarkdownNoise(match[1] ?? ''), 20),
  ).filter(Boolean)
  if (listItems.length > 0) {
    return listItems
  }

  const tableRows = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('|') && line.endsWith('|') && !/^\|?\s*-+/.test(line))
    .map((line) => clipPreview(line.replaceAll('|', ' ').trim(), 20))
  return tableRows
}

function firstLinePreview(text: string): string {
  const firstLine = text.split(/\r?\n/u).find((line) => line.trim().length > 0)?.trim() ?? '(空)'
  return clipPreview(firstLine, 80)
}

function clipPreview(text: string, maxChars: number): string {
  const chars = Array.from(text)
  if (chars.length <= maxChars) {
    return text
  }
  return `${chars.slice(0, maxChars).join('')}...`
}

function stageInstruction(stageHint: BibleSummaryStageHint): string {
  switch (stageHint) {
    case 'foundation-review':
      return '评分前请确保已读取全部五个 section 的内容或明确声明哪些 section 仅基于摘要评估。'
    case 'writer':
      return '按需读取与本章相关的角色和规则，无需全部读取。'
    case 'auditor':
      return '涉及规则/伏笔/公平性的判定必须读取相关 section 原文，不可仅凭摘要。'
    case 'general':
      return ''
  }
}

function stripMarkdownNoise(text: string): string {
  return text.replace(/^#+\s*/u, '').trim()
}

function firstColonIndex(text: string): number {
  const colon = text.indexOf(':')
  const fullWidthColon = text.indexOf('：')
  if (colon < 0) {
    return fullWidthColon
  }
  if (fullWidthColon < 0) {
    return colon
  }
  return Math.min(colon, fullWidthColon)
}
