export interface ParsedRole {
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
    // Strip a SINGLE leading + trailing newline — both are artifacts of
    // the boundary syntax (split leaves one before content; the
    // serializer's join adds one after). All other whitespace is
    // preserved so B9's "user types 'hello '" case survives, and
    // multi-line content with internal blank lines round-trips cleanly.
    const contentPart = parts
      .slice(1)
      .join('---CONTENT---')
      .replace(/^\n/, '')
      .replace(/\n$/, '')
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

/**
 * Reserved meta keys that come from `name` / `tier` shorthand on
 * ParsedRole. Other keys round-trip via the meta map untouched.
 */
const RESERVED_ROLE_META = new Set(['name', 'tier'])

/**
 * Serialize a parsed roles section back to the raw DSL. Round-trips with
 * parseRolesSection() for content that doesn't contain literal
 * `---ROLE---` / `---CONTENT---` lines verbatim — those get escaped with
 * a leading backslash so the parser doesn't mistake them for delimiters.
 *
 * Edge cases covered:
 * - Preamble preserved (empty preamble ⇒ no leading text)
 * - Reserved meta keys (`name`, `tier`) emitted before others for stability
 * - Content with embedded delimiter strings is escaped via
 *   `\---ROLE---` / `\---CONTENT---` — the parser splits on `^---..---$`
 *   so a leading backslash defeats the match and survives the round trip.
 */
export function serializeRoles(
  roles: readonly ParsedRole[],
  preamble: string,
): string {
  const parts: string[] = []
  const preTrimmed = preamble.trim()
  if (preTrimmed) parts.push(preTrimmed)
  for (const role of roles) {
    parts.push('---ROLE---')
    // Emit name/tier first so the resulting block reads naturally and the
    // parser's shorthand fields land at the top of the meta map.
    if (role.meta['name'] !== undefined) {
      parts.push(`name: ${role.meta['name']}`)
    } else if (role.name && role.name !== '(未命名)') {
      parts.push(`name: ${role.name}`)
    }
    if (role.meta['tier'] !== undefined) {
      parts.push(`tier: ${role.meta['tier']}`)
    } else if (role.tier && role.tier !== 'unknown') {
      parts.push(`tier: ${role.tier}`)
    }
    for (const [key, value] of Object.entries(role.meta)) {
      if (RESERVED_ROLE_META.has(key)) continue
      parts.push(`${key}: ${value}`)
    }
    parts.push('---CONTENT---')
    parts.push(escapeRoleDelimiters(role.content))
  }
  return parts.join('\n')
}

function escapeRoleDelimiters(text: string): string {
  // Only ---ROLE--- needs escaping. The parser handles embedded ---CONTENT---
  // lines by re-joining everything after the first split, so they survive
  // a round trip naturally; ---ROLE--- on the other hand is split with no
  // re-join, so an unescaped occurrence would chop the role early.
  return text.replace(/^(---\s*ROLE\s*---\s*)$/gm, '\\$1')
}

export interface BookRuleEntry {
  key: string
  value: string | string[]
}

function isInsideQuotedSpan(text: string, index: number): boolean {
  let inDouble = false
  let inSingle = false
  for (let i = 0; i < index; i++) {
    const ch = text[i]
    if (ch === '"' && !inSingle) inDouble = !inDouble
    else if (ch === "'" && !inDouble) inSingle = !inSingle
  }
  return inDouble || inSingle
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
      if (isInsideQuotedSpan(yamlPart, m.index)) continue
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

/**
 * Quote a bookRules scalar value when serializing would otherwise leak
 * structural punctuation into the next parse:
 *   - colon: the KEY_RE picks any `[A-Za-z_]\w*:` pair greedily, so an
 *     unquoted colon mid-value would chop the value at the next colon.
 *   - leading `[` `{` etc. would look like array/literal syntax to the
 *     parser; we explicitly handle `[` for array values, but a string
 *     value that legitimately begins with `[` (e.g. "[note]") needs
 *     wrapping.
 *   - leading/trailing whitespace handled by the trim() in the parser.
 *
 * The parser strips surrounding `"…"` / `'…'`, so wrapping is round-trip
 * safe. We don't escape internal quotes — a value containing both a
 * colon AND a quote is out of scope for v1 and would be a rare DSL
 * anti-pattern anyway.
 */
function quoteRuleValueIfNeeded(value: string): string {
  if (value === '') return value
  const needsQuote =
    /[:：]/.test(value) ||
    value.startsWith('[') ||
    value.startsWith('"') ||
    value.startsWith("'")
  return needsQuote ? `"${value}"` : value
}

function serializeRuleArrayValue(items: readonly string[]): string {
  // Items are already trimmed and quote-stripped by the parser. Re-quote
  // any item that contains a comma so the array split survives the round
  // trip. Plain items round-trip unwrapped.
  const formatted = items.map((item) => {
    if (item === '') return ''
    if (/[,，]/.test(item)) return `"${item}"`
    return item
  })
  return `[${formatted.join(', ')}]`
}

/**
 * Serialize a parsed bookRules section back to its source form. Round-trips
 * with parseBookRulesContent() for the entries shape produced by the
 * parser; structural characters in scalar values are quoted (see
 * quoteRuleValueIfNeeded) so re-parse splits on the same key boundaries.
 */
export function serializeBookRules(
  entries: readonly BookRuleEntry[],
  mdBody: string,
): string {
  const kvLines: string[] = []
  for (const entry of entries) {
    if (Array.isArray(entry.value)) {
      kvLines.push(`${entry.key}: ${serializeRuleArrayValue(entry.value)}`)
    } else if (entry.value === '') {
      kvLines.push(`${entry.key}:`)
    } else {
      kvLines.push(`${entry.key}: ${quoteRuleValueIfNeeded(entry.value)}`)
    }
  }
  const bodyTrimmed = mdBody.trim()
  const parts: string[] = []
  if (kvLines.length > 0) parts.push(kvLines.join('\n'))
  if (bodyTrimmed) {
    if (parts.length > 0) parts.push('')
    parts.push(bodyTrimmed)
  }
  return parts.join('\n')
}
