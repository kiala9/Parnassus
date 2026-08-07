/**
 * Ship 4 — streaming-tail markdown repair + math currency guard.
 *
 * Both are PURE and render-only: they run on the string right before it is
 * handed to ReactMarkdown and NEVER touch persisted message data.
 */

/**
 * Escape `$` immediately followed by a digit (`$12.5` → `\$12.5`) so
 * remark-math's singleDollarTextMath never reads a price as inline math
 * (DEEIX 货币转义 idea). Code spans and fenced code blocks are skipped —
 * a `\$` inside code would render as a literal backslash. Already-escaped
 * `\$` pairs are left alone.
 */
export function escapeCurrencyDollars(text: string): string {
  const lines = text.split('\n')
  let inFence = false
  let fenceChar = ''
  const out: string[] = []
  for (const line of lines) {
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)
    if (fence) {
      const marker = fence[1] ?? ''
      if (!inFence) {
        inFence = true
        fenceChar = marker.charAt(0)
      } else if (marker.charAt(0) === fenceChar) {
        inFence = false
      }
      out.push(line)
      continue
    }
    out.push(inFence ? line : escapeCurrencyInLine(line))
  }
  return out.join('\n')
}

function escapeCurrencyInLine(line: string): string {
  let result = ''
  let inCode = false
  for (let i = 0; i < line.length; i++) {
    const ch = line.charAt(i)
    if (ch === '`') {
      // Single-backtick toggle — multi-backtick code runs are rare in chat
      // prose and tracked as individual toggles (conservative: worst case is
      // a missed escape, never a corrupted one inside code).
      inCode = !inCode
      result += ch
      continue
    }
    if (ch === '\\' && i + 1 < line.length) {
      // Keep existing escape pairs intact (\$ must not become \\$).
      result += ch + line.charAt(i + 1)
      i++
      continue
    }
    if (ch === '$' && !inCode && /\d/.test(line.charAt(i + 1))) {
      result += '\\$'
      continue
    }
    result += ch
  }
  return result
}

/** The fence marker if `text` ends inside an unclosed fenced block, else null. */
function unclosedFence(text: string): string | null {
  let inFence = false
  let fenceChar = ''
  let opener = ''
  for (const line of text.split('\n')) {
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)
    if (!fence) continue
    const marker = fence[1] ?? ''
    if (!inFence) {
      inFence = true
      fenceChar = marker.charAt(0)
      opener = marker
    } else if (marker.charAt(0) === fenceChar) {
      inFence = false
    }
  }
  return inFence ? opener : null
}

/** Text with complete fenced blocks removed, for inline-delimiter counting. */
function stripFencedBlocks(text: string): string {
  let inFence = false
  let fenceChar = ''
  const kept: string[] = []
  for (const line of text.split('\n')) {
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)
    if (fence) {
      const marker = fence[1] ?? ''
      if (!inFence) {
        inFence = true
        fenceChar = marker.charAt(0)
      } else if (marker.charAt(0) === fenceChar) {
        inFence = false
      }
      continue
    }
    if (!inFence) kept.push(line)
  }
  return kept.join('\n')
}

function countMatches(re: RegExp, text: string): number {
  return (text.match(re) ?? []).length
}

/**
 * Repair a still-streaming markdown tail so the incomplete final construct
 * renders as the construct it is becoming instead of raw punctuation:
 * unclosed `**bold**`, `` `code` ``, fenced blocks, and `$…$` math.
 *
 * Conservative by design — it only ever APPENDS closers, never reorders or
 * deletes, and recomputes from the raw string on every streaming delta, so
 * each repair is self-correcting as more tokens arrive. Applied to the
 * pending message's last text segment only; completed messages render
 * untouched.
 */
export function repairStreamingMarkdown(text: string): string {
  if (!text) return text

  // Tail inside an open fence: the tail is literal code — just close the
  // fence and stop (inline markers inside code must not be repaired).
  const fence = unclosedFence(text)
  if (fence) return `${text}\n${fence}`

  // Count inline delimiters on prose only: fenced blocks are stripped, and
  // complete inline code spans are removed so their contents can't skew the
  // bold/math counts.
  const prose = stripFencedBlocks(text).replace(/`[^`\n]*`/g, '')
  let out = text

  // Unclosed inline code: single backticks that are not part of a ``` run.
  if (countMatches(/(?<!`)`(?!`)/g, prose) % 2 === 1) out += '`'
  // Unclosed bold.
  if (countMatches(/(?<!\\)\*\*/g, prose) % 2 === 1) out += '**'
  // Unclosed inline math: unescaped `$` that does not start a currency amount
  // ($12.5 is a price, not a math opener — mirror escapeCurrencyDollars).
  if (countMatches(/(?<!\\)\$(?!\d)/g, prose) % 2 === 1) out += '$'

  return out
}
