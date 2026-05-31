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

type LineKind = 'h1' | 'h2' | 'quote' | 'hr' | 'list' | 'blank' | 'p'

function renderMarkdownLine(raw: string): { kind: LineKind; node: ReactNode } {
  const trimmed = raw.trim()
  if (trimmed === '') return { kind: 'blank', node: '\u00a0' }
  if (/^#\s+/.test(raw)) return { kind: 'h1', node: renderInline(raw.replace(/^#\s+/, '')) }
  if (/^##\s+/.test(raw)) return { kind: 'h2', node: renderInline(raw.replace(/^##\s+/, '')) }
  if (/^>\s+/.test(raw)) return { kind: 'quote', node: renderInline(raw.replace(/^>\s+/, '')) }
  if (/^[-*_]{3,}$/.test(trimmed)) {
    return { kind: 'hr', node: <span className="tx-md-hr" aria-label="分隔线" /> }
  }
  if (/^[-*]\s+/.test(raw)) {
    return {
      kind: 'list',
      node: (
        <>
          <span className="tx-md-bullet">-</span>
          <span>{renderInline(raw.replace(/^[-*]\s+/, ''))}</span>
        </>
      ),
    }
  }
  return { kind: 'p', node: renderInline(raw) }
}

export function ProseLines({ lines, flaggedLines = [], cursorOnLast = false, lineAfter }: ProseLinesProps) {
  const flagged = new Set(flaggedLines)
  return (
    <div className="tx-prose">
      {lines.map((text, i) => {
        const ln = i + 1
        const isLast = i === lines.length - 1
        const rendered = renderMarkdownLine(text)
        const cls = `tx-line tx-line-${rendered.kind}${flagged.has(ln) ? ' tx-line-flag' : ''}${
          cursorOnLast && isLast ? ' tx-line-cursor' : ''
        }`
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
