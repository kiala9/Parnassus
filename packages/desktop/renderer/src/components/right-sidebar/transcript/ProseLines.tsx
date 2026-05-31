import type { ReactNode } from 'react'

export interface ProseLinesProps {
  lines: string[]
  /** 1-based line numbers to highlight. */
  flaggedLines?: number[]
  /** Live: blinking cursor on the final line. */
  cursorOnLast?: boolean
  lineAfter?: (line: number) => ReactNode
}

export function ProseLines({ lines, flaggedLines = [], cursorOnLast = false, lineAfter }: ProseLinesProps) {
  const flagged = new Set(flaggedLines)
  return (
    <div className="tx-prose">
      {lines.map((text, i) => {
        const ln = i + 1
        const isLast = i === lines.length - 1
        const cls = `tx-line${flagged.has(ln) ? ' tx-line-flag' : ''}${
          cursorOnLast && isLast ? ' tx-line-cursor' : ''
        }`
        return (
          <div key={i} className="tx-line-group">
            <div className={cls} data-line={ln}>
              <span className="tx-line-text">{text}</span>
            </div>
            {lineAfter?.(ln)}
          </div>
        )
      })}
    </div>
  )
}
