interface ParsedRole {
  name: string
  tier: string
  meta: Record<string, string>
  content: string
}

export function cleanSectionContent(s: string): string {
  return s.replace(/\n?\s*---+\s*END\s+OF\s+OUTPUT\s*---+\s*$/i, '').trimEnd()
}

export function parseRolesSection(raw: string): { roles: ParsedRole[]; preamble: string } {
  const cleaned = cleanSectionContent(raw)
  const blocks = cleaned.split(/^---\s*ROLE\s*---\s*$/im)
  const preamble = blocks[0]?.trim() ?? ''
  const roleBlocks = blocks.slice(1)
  const roles: ParsedRole[] = roleBlocks.map((block) => {
    const parts = block.split(/^---\s*CONTENT\s*---\s*$/im)
    const metaPart = parts[0] ?? ''
    const contentPart = parts.slice(1).join('---CONTENT---').trim()
    const meta: Record<string, string> = {}
    for (const line of metaPart.split('\n')) {
      const m = line.match(/^([A-Za-z_][\w-]*)\s*[:：]\s*(.+)$/)
      if (m && m[1] && m[2]) {
        meta[m[1].toLowerCase()] = m[2].trim()
      }
    }
    return {
      name: meta['name'] ?? '(未命名)',
      tier: meta['tier'] ?? 'unknown',
      meta,
      content: contentPart,
    }
  })
  return { roles, preamble }
}

export interface BookRuleEntry {
  key: string
  value: string | string[]
}

export function parseBookRulesContent(raw: string): {
  entries: BookRuleEntry[]
  mdBody: string
} {
  const cleaned = cleanSectionContent(raw)
  if (!cleaned.trim()) return { entries: [], mdBody: '' }

  const lines = cleaned.split('\n')
  let mdStartIdx = lines.length
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]!.trim()
    if (!t) continue
    if (/^(?:[-*+]\s|#{1,6}\s|>\s|\d+\.\s)/.test(t)) {
      mdStartIdx = i
      break
    }
  }
  const yamlPart = lines.slice(0, mdStartIdx).join('\n').trim()
  const mdBody = lines.slice(mdStartIdx).join('\n').trim()

  const entries: BookRuleEntry[] = []
  if (yamlPart) {
    const KEY_RE = /([a-zA-Z_][a-zA-Z0-9_]*)\s*[:：]\s*/g
    const matches: Array<{ key: string; start: number; valueStart: number }> = []
    let m: RegExpExecArray | null
    while ((m = KEY_RE.exec(yamlPart)) !== null) {
      matches.push({
        key: m[1]!,
        start: m.index,
        valueStart: m.index + m[0].length,
      })
    }
    for (let i = 0; i < matches.length; i++) {
      const cur = matches[i]!
      const next = matches[i + 1]
      const valueText = (
        next ? yamlPart.slice(cur.valueStart, next.start) : yamlPart.slice(cur.valueStart)
      )
        .trim()
        .replace(/^[\s,，]+|[\s,，]+$/g, '')

      if (valueText === '') {
        entries.push({ key: cur.key, value: '' })
      } else if (/^\[[\s\S]*\]$/.test(valueText)) {
        const inner = valueText.slice(1, -1)
        const items = inner
          .split(/[,，]/)
          .map((s) => s.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean)
        entries.push({ key: cur.key, value: items })
      } else {
        entries.push({
          key: cur.key,
          value: valueText.replace(/^["']|["']$/g, ''),
        })
      }
    }
  }

  return { entries, mdBody }
}
