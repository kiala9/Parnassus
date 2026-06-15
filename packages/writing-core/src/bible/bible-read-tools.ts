import type { Tool } from '@earendil-works/pi-ai'
import { BIBLE_FIELDS } from './bible-types.js'
import type { BibleContent, BibleField, ToolExecutionResult } from './bible-types.js'

export const DEFAULT_PAGE_CHARS = 4000
export const MIN_PAGE_CHARS = 100
export const MAX_PAGE_CHARS = 8000
const BOUNDARY_SCAN_CHARS = 200

export interface BibleReadTools {
  readonly tools: readonly Tool[]
  readonly execute: (name: string, args: unknown) => ToolExecutionResult
}

export function createBibleReadTools(bible: BibleContent): BibleReadTools {
  const firstReads = new Set<BibleField>()

  return {
    tools: [READ_SECTION_TOOL],
    execute: (name, args) => {
      if (name !== 'read_section') {
        return errorResult(`unknown Bible read tool: ${name}`)
      }

      const parsed = parseReadSectionArgs(args)
      if (!parsed.ok) {
        return errorResult(parsed.error)
      }

      const { field, cursor, maxChars } = parsed
      const section = bible[field]
      if (cursor < 0 || cursor > section.length || !Number.isInteger(cursor)) {
        return errorResult(`invalid cursor for ${field}: ${cursor}`, field, section.length)
      }

      const cursorStart = cursor
      const requestedEnd = Math.min(section.length, cursorStart + maxChars)
      let cursorEnd = snapToNaturalBoundary(section, requestedEnd)
      if (cursorStart < section.length && cursorEnd <= cursorStart) {
        cursorEnd = requestedEnd
      }
      const content = section.slice(cursorStart, cursorEnd)
      const complete = cursorEnd >= section.length
      const meta = {
        field,
        cursorStart,
        cursorEnd,
        originalChars: section.length,
        returnedChars: content.length,
        complete,
        ...(complete ? {} : { nextCursor: cursorEnd }),
      }
      const firstRead = !firstReads.has(field)
      firstReads.add(field)
      console.warn(
        `read_section field=${field} cursor=${cursorStart}-${cursorEnd} firstRead=${firstRead} complete=${complete}`,
      )

      return {
        content: renderReadSectionResult(meta, content),
        meta,
      }
    },
  }
}

function parseReadSectionArgs(args: unknown):
  | { readonly ok: true; readonly field: BibleField; readonly cursor: number; readonly maxChars: number }
  | { readonly ok: false; readonly error: string } {
  if (!isRecord(args)) {
    return { ok: false, error: 'read_section args must be an object' }
  }

  const field = args.field
  if (typeof field !== 'string' || !isBibleField(field)) {
    return { ok: false, error: `unknown Bible field: ${String(field)}` }
  }

  const cursor = args.cursor === undefined ? 0 : args.cursor
  if (typeof cursor !== 'number' || !Number.isInteger(cursor)) {
    return { ok: false, error: `invalid cursor for ${field}: ${String(cursor)}` }
  }

  const maxChars = args.maxChars === undefined ? DEFAULT_PAGE_CHARS : args.maxChars
  if (typeof maxChars !== 'number' || !Number.isFinite(maxChars)) {
    return { ok: false, error: `invalid maxChars for ${field}: ${String(maxChars)}` }
  }

  return {
    ok: true,
    field,
    cursor,
    maxChars: clampInt(maxChars, MIN_PAGE_CHARS, MAX_PAGE_CHARS),
  }
}

function renderReadSectionResult(
  meta: ToolExecutionResult['meta'],
  content: string,
): string {
  const nextCursor = meta.nextCursor === undefined ? '' : ` nextCursor=${meta.nextCursor}`
  return [
    `[read_section field=${meta.field} cursor=${meta.cursorStart} returned=${meta.returnedChars} original=${meta.originalChars} complete=${String(meta.complete)}${nextCursor}]`,
    content,
  ].join('\n')
}

function errorResult(
  message: string,
  field: BibleField = 'storyFrame',
  originalChars = 0,
): ToolExecutionResult {
  return {
    content: `ERROR: ${message}`,
    meta: {
      field,
      cursorStart: 0,
      cursorEnd: 0,
      originalChars,
      returnedChars: 0,
      complete: false,
    },
  }
}

function snapToNaturalBoundary(text: string, targetEnd: number): number {
  if (targetEnd >= text.length) {
    return text.length
  }

  const maxForward = Math.min(text.length, targetEnd + BOUNDARY_SCAN_CHARS)
  const paragraph = text.indexOf('\n\n', targetEnd)
  if (paragraph >= 0 && paragraph < maxForward) {
    return paragraph + 2
  }

  const line = text.indexOf('\n', targetEnd)
  if (line >= 0 && line < maxForward) {
    return line + 1
  }

  const minBackward = Math.max(0, targetEnd - BOUNDARY_SCAN_CHARS)
  const previousLine = text.lastIndexOf('\n', targetEnd)
  if (previousLine >= minBackward) {
    return previousLine + 1
  }

  const punctuation = findForwardSentenceBoundary(text, targetEnd, maxForward)
  if (punctuation >= 0) {
    return punctuation + 1
  }

  const previousPunctuation = findBackwardSentenceBoundary(text, minBackward, targetEnd)
  if (previousPunctuation >= 0) {
    return previousPunctuation + 1
  }

  return targetEnd
}

function findForwardSentenceBoundary(text: string, start: number, end: number): number {
  for (let i = start; i < end; i++) {
    if (isSentenceBoundary(text[i])) {
      return i
    }
  }
  return -1
}

function findBackwardSentenceBoundary(text: string, start: number, end: number): number {
  for (let i = end - 1; i >= start; i--) {
    if (isSentenceBoundary(text[i])) {
      return i
    }
  }
  return -1
}

function isSentenceBoundary(char: string | undefined): boolean {
  return char === '。' || char === '！' || char === '？' || char === '.'
    || char === '!' || char === '?'
}

function isBibleField(field: string): field is BibleField {
  return BIBLE_FIELDS.includes(field as BibleField)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.floor(value)))
}

function objectSchema(
  properties: Record<string, unknown>,
  required: readonly string[],
): Tool['parameters'] {
  return {
    type: 'object',
    properties,
    required: [...required],
    additionalProperties: false,
  } as unknown as Tool['parameters']
}

const READ_SECTION_TOOL: Tool = {
  name: 'read_section',
  description:
    '读取设定稿中的一个 section。长 section 会分页返回；如果 complete=false，必须用 nextCursor 继续读取。',
  parameters: objectSchema(
    {
      field: {
        type: 'string',
        enum: [...BIBLE_FIELDS],
        description: '要读取的设定 section',
      },
      cursor: {
        type: 'integer',
        minimum: 0,
        description: '字符偏移 cursor；首次读取省略或填 0，分页继续时填上一次结果的 nextCursor',
      },
      maxChars: {
        type: 'integer',
        minimum: MIN_PAGE_CHARS,
        maximum: MAX_PAGE_CHARS,
        description: `本页最多返回多少字符；会被限制在 ${MIN_PAGE_CHARS}-${MAX_PAGE_CHARS}`,
      },
    },
    ['field'],
  ),
}
