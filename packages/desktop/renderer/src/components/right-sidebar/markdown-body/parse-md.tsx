import type { ReactNode } from 'react'

export type MdToken =
  | { kind: 'h1'; text: string }
  | { kind: 'h2'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'blank' }

export function parseMd(src: string): MdToken[] {
  if (!src) return []
  const lines = src.replace(/\n$/, '').split('\n')
  const tokens: MdToken[] = []
  let para: string[] = []
  const flush = (): void => {
    if (para.length) {
      tokens.push({ kind: 'p', text: para.join(' ') })
      para = []
    }
  }
  for (const raw of lines) {
    const line = raw
    if (/^#\s/.test(line)) {
      flush()
      tokens.push({ kind: 'h1', text: line.replace(/^#\s/, '') })
    } else if (/^##\s/.test(line)) {
      flush()
      tokens.push({ kind: 'h2', text: line.replace(/^##\s/, '') })
    } else if (/^>\s/.test(line)) {
      flush()
      tokens.push({ kind: 'quote', text: line.replace(/^>\s/, '') })
    } else if (line.trim() === '') {
      flush()
      tokens.push({ kind: 'blank' })
    } else {
      para.push(line)
    }
  }
  flush()
  return tokens
}

export function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = []
  let i = 0
  const re = /\*\*(.+?)\*\*|\*(.+?)\*/g
  let m: RegExpExecArray | null
  let last = 0
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(<span key={i++}>{text.slice(last, m.index)}</span>)
    if (m[1] != null) parts.push(<strong key={i++}>{m[1]}</strong>)
    else parts.push(<em key={i++}>{m[2]}</em>)
    last = re.lastIndex
  }
  if (last < text.length) parts.push(<span key={i++}>{text.slice(last)}</span>)
  return parts
}
