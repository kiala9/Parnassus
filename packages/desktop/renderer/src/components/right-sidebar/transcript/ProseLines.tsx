import type { ReactNode } from 'react'
import { renderInline } from '../markdown-body/parse-md.js'

export interface ProseLinesProps {
  lines: string[]
  /** 1-based line numbers to highlight. */
  flaggedLines?: number[]
  /** Live: blinking cursor on the final line. */
  cursorOnLast?: boolean
  lineAfter?: (line: number) => ReactNode
  /** RX (redaction-reveal): override a line's rendered text node — lets the
   *  prose board splice inline redaction spans into the line. Return null to
   *  keep the default markdown rendering. */
  lineText?: (line: number, raw: string) => ReactNode | null
  /** RX-E11: presentation label for the line number (baseline coordinate
   *  system — "231" / "230.1"). Default = the display index itself. Purely
   *  cosmetic: data-tx-line stays the display index for scroll anchoring. */
  lineLabel?: (line: number) => string
}

type LineKind = 'h1' | 'h2' | 'quote' | 'hr' | 'list' | 'sentinel' | 'field' | 'hook-lane' | 'blank' | 'p'
type SentinelRole = 'title' | 'content' | 'end'

function renderMarkdownLine(raw: string): {
  kind: LineKind
  node: ReactNode
  extraClass?: string
  sentinelRole?: SentinelRole
} {
  const trimmed = raw.trim()
  // Bug 5: recognize ANY `=== UPPER_SNAKE ===` sentinel, not just the writer's
  // CHAPTER_* blocks. The reviser streams MODE_CONFIRMED / FIXED_ISSUES /
  // REVISED_CONTENT / REVISION_END / NOTES the same way — without this they
  // rendered as raw "=== FIXED_ISSUES ===" text lines.
  const sentinel = trimmed.match(/^===\s*([A-Z][A-Z0-9_]*)\s*===$/i)
  if (sentinel) {
    const tag = sentinel[1]!.toUpperCase()
    const label = tag.replace(/_/g, ' ')
    const role: SentinelRole | undefined =
      tag === 'CHAPTER_TITLE' ? 'title'
      : tag === 'CHAPTER_CONTENT' ? 'content'
      : (tag === 'CHAPTER_END' || tag === 'REVISION_END') ? 'end'
      : undefined
    return {
      kind: 'sentinel',
      ...(role ? { sentinelRole: role } : {}),
      extraClass: role ? `tx-line-sentinel-${role}` : 'tx-line-sentinel-section',
      node: <span className="tx-md-sentinel">{label}</span>,
    }
  }
  if (trimmed === '') return { kind: 'blank', node: '\u00a0' }
  if (/^#\s+/.test(raw)) {
    return { kind: 'h1', extraClass: 'tx-line-plan-section', node: renderInline(raw.replace(/^#\s+/, '')) }
  }
  if (/^##\s+/.test(raw)) {
    const text = raw.replace(/^##\s+/, '')
    const hookHeading = /hook\s*账|伏笔账|伏笔/i.test(text)
    return {
      kind: 'h2',
      extraClass: `tx-line-plan-section${hookHeading ? ' tx-line-hook-heading' : ''}`,
      node: renderInline(text),
    }
  }
  if (/^>\s+/.test(raw)) return { kind: 'quote', node: renderInline(raw.replace(/^>\s+/, '')) }
  if (/^[-*_]{3,}$/.test(trimmed)) {
    return { kind: 'hr', node: <span className="tx-md-hr" aria-label="分隔线" /> }
  }
  if (/^\s*[-*]\s+/.test(raw)) {
    // Bug 5: allow leading indentation so nested bullets (e.g. the plan
    // frontmatter's `threadRefs:\n  - H03`) render as bullets, not raw text.
    return {
      kind: 'list',
      node: (
        <>
          <span className="tx-md-bullet" aria-hidden="true">•</span>
          <span>{renderInline(raw.replace(/^\s*[-*]\s+/, ''))}</span>
        </>
      ),
    }
  }
  const field = raw.match(/^([A-Za-z][A-Za-z0-9_-]*):(?:\s*(.*))?$/)
  if (field) {
    const key = field[1]!.toLowerCase()
    if (['open', 'advance', 'resolve', 'defer'].includes(key)) {
      return {
        kind: 'hook-lane',
        extraClass: `tx-hook-lane-${key}`,
        node: (
          <>
            <span className="tx-md-hook-label">{field[1]}</span>
            <span className="tx-md-hook-colon">:</span>
            {field[2] ? (
              <span className="tx-md-hook-value">{renderInline(field[2])}</span>
            ) : null}
          </>
        ),
      }
    }
    return {
      kind: 'field',
      node: (
        <>
          <span className="tx-md-key">{field[1]}</span>
          {field[2] ? (
            <>
              <span className="tx-md-colon">:</span>
              <span>{renderInline(field[2])}</span>
            </>
          ) : (
            <span className="tx-md-colon">:</span>
          )}
        </>
      ),
    }
  }
  return { kind: 'p', node: renderInline(raw) }
}

/** RX-E17 (boss 拍板): a dotted ledger label ("233.1" = inserted line) renders
 *  as a stacked fraction — numerator 上邻行号, denominator 增行编号 — so it fits
 *  the 18px number column instead of overflowing. */
function renderLineNo(label: string): ReactNode {
  const dot = label.indexOf('.')
  if (dot < 0) return label
  return (
    <span className="tx-no-frac">
      <span>{label.slice(0, dot)}</span>
      <span className="tx-no-frac-den">{label.slice(dot + 1)}</span>
    </span>
  )
}

export function ProseLines({ lines, flaggedLines = [], cursorOnLast = false, lineAfter, lineText, lineLabel }: ProseLinesProps) {
  const flagged = new Set(flaggedLines)
  let nextLineIsChapterTitle = false
  // Bug 5: a leading `--- … ---` block is the plan's YAML-ish frontmatter
  // (chapter / goal / chapterTag / threadRefs). Group it into a tinted meta
  // panel instead of rendering bare `---` rules + loose key:value lines.
  let frontmatterEnd = -1
  if (lines[0]?.trim() === '---') {
    for (let i = 1; i < lines.length; i += 1) {
      if (lines[i]!.trim() === '---') { frontmatterEnd = i; break }
    }
  }
  return (
    <div className="tx-prose">
      {lines.map((text, i) => {
        const ln = i + 1
        const isLast = i === lines.length - 1
        const inFrontmatter = frontmatterEnd > 0 && i <= frontmatterEnd
        const rendered = renderMarkdownLine(text)
        const isChapterTitleLine =
          nextLineIsChapterTitle && rendered.kind !== 'sentinel' && rendered.kind !== 'blank'
        if (rendered.sentinelRole === 'title') {
          nextLineIsChapterTitle = true
        } else if (rendered.kind !== 'blank') {
          nextLineIsChapterTitle = false
        }
        const cls = `tx-line tx-line-${rendered.kind}${flagged.has(ln) ? ' tx-line-flag' : ''}${
          cursorOnLast && isLast ? ' tx-line-cursor' : ''
        }${isChapterTitleLine ? ' tx-line-chapter-title' : ''}${inFrontmatter ? ' tx-line-plan-meta' : ''}${rendered.extraClass ? ` ${rendered.extraClass}` : ''}`
        return (
          <div key={i} className="tx-line-group">
            <div className={cls} data-line={ln} data-tx-line={ln}>
              <span className="tx-line-no" aria-hidden="true">{lineLabel ? renderLineNo(lineLabel(ln)) : ln}</span>
              <span className="tx-line-text">{lineText?.(ln, text) ?? rendered.node}</span>
            </div>
            {lineAfter?.(ln)}
          </div>
        )
      })}
    </div>
  )
}
