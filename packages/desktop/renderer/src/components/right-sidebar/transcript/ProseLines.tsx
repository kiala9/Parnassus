import type { ReactNode } from 'react'
import { renderInline } from '../markdown-body/parse-md.js'

export interface ProseLinesProps {
  lines: string[]
  /** 1-based line numbers to highlight. */
  flaggedLines?: number[]
  /** Live: blinking cursor on the final line. */
  cursorOnLast?: boolean
  lineAfter?: (line: number) => ReactNode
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
  const sentinel = trimmed.match(/^===\s*(CHAPTER_(TITLE|CONTENT|END))\s*===$/i)
  if (sentinel) {
    const role = sentinel[2]!.toLowerCase() as SentinelRole
    const label = sentinel[1]!.replace(/_/g, ' ').toUpperCase()
    return {
      kind: 'sentinel',
      sentinelRole: role,
      extraClass: `tx-line-sentinel-${role}`,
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
  if (/^[-*]\s+/.test(raw)) {
    return {
      kind: 'list',
      node: (
        <>
          <span className="tx-md-bullet" aria-hidden="true">•</span>
          <span>{renderInline(raw.replace(/^[-*]\s+/, ''))}</span>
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

export function ProseLines({ lines, flaggedLines = [], cursorOnLast = false, lineAfter }: ProseLinesProps) {
  const flagged = new Set(flaggedLines)
  let nextLineIsChapterTitle = false
  return (
    <div className="tx-prose">
      {lines.map((text, i) => {
        const ln = i + 1
        const isLast = i === lines.length - 1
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
        }${isChapterTitleLine ? ' tx-line-chapter-title' : ''}${rendered.extraClass ? ` ${rendered.extraClass}` : ''}`
        return (
          <div key={i} className="tx-line-group">
            <div className={cls} data-line={ln}>
              <span className="tx-line-no" aria-hidden="true">{ln}</span>
              <span className="tx-line-text">{rendered.node}</span>
            </div>
            {lineAfter?.(ln)}
          </div>
        )
      })}
    </div>
  )
}
