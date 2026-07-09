import type { EditOpCard } from './boards-view'

/** Truncation threshold for delete/insert pills (spec §3.1 / §5.3). */
export const PILL_MAX_CHARS = 24

/**
 * Leading/trailing characters stripped from replace mids after common-affix cut.
 * Spec §3.1 — must include CJK book quotes 「」『』.
 */
export const TRIM_PUNCT =
  '。，、；：？！“”‘’（）「」『』…—·' + '.,;:?!"\'()[]{}<>-'

export interface OpSummaryPill {
  kind: 'del' | 'ins'
  /** Display text (no −/+ prefix); may end with … when truncated. */
  text: string
  /** Untruncated mid (or full snippet for delete/insert). */
  full: string
  truncated: boolean
}

export interface OpSummary {
  pills: OpSummaryPill[]
  /** true ⇒ chevron + evidence; false ⇒ pill is the whole story. */
  expandable: boolean
}

function cps(s: string): string[] {
  return [...s]
}

function trimEnds(s: string): string {
  const set = new Set(cps(TRIM_PUNCT))
  const arr = cps(s)
  let lo = 0
  let hi = arr.length
  while (lo < hi && (arr[lo] === ' ' || arr[lo] === '\t' || arr[lo] === '\n' || arr[lo] === '\r' || set.has(arr[lo]!))) {
    lo++
  }
  while (hi > lo && (arr[hi - 1] === ' ' || arr[hi - 1] === '\t' || arr[hi - 1] === '\n' || arr[hi - 1] === '\r' || set.has(arr[hi - 1]!))) {
    hi--
  }
  return arr.slice(lo, hi).join('')
}

function truncatePill(full: string): Pick<OpSummaryPill, 'text' | 'full' | 'truncated'> {
  const arr = cps(full)
  const truncated = arr.length > PILL_MAX_CHARS
  return {
    full,
    truncated,
    text: truncated ? arr.slice(0, PILL_MAX_CHARS).join('') + '…' : full,
  }
}

function commonPrefixLen(a: string[], b: string[]): number {
  const n = Math.min(a.length, b.length)
  let i = 0
  while (i < n && a[i] === b[i]) i++
  return i
}

/** Suffix length with cap so prefix+suffix never exceeds either string. */
function commonSuffixLen(a: string[], b: string[], prefixLen: number): number {
  const max = Math.min(a.length, b.length) - prefixLen
  if (max <= 0) return 0
  let i = 0
  while (
    i < max &&
    a[a.length - 1 - i] === b[b.length - 1 - i]
  ) {
    i++
  }
  return i
}

function replacePills(oldRaw: string, newRaw: string): OpSummaryPill[] {
  const o = cps(oldRaw)
  const n = cps(newRaw)
  const prefix = commonPrefixLen(o, n)
  let suffix = commonSuffixLen(o, n, prefix)
  // Don't let suffix empty only one side (坛。→夜坛。 would otherwise
  // swallow 坛。 as suffix and leave only +夜). Shrink until both mids
  // non-empty, or suffix hits 0.
  while (suffix > 0) {
    const oLen = o.length - prefix - suffix
    const nLen = n.length - prefix - suffix
    if (oLen > 0 && nLen > 0) break
    if (oLen === 0 && nLen === 0) break
    suffix--
  }
  let oldMid = trimEnds(o.slice(prefix, o.length - suffix).join(''))
  let newMid = trimEnds(n.slice(prefix, n.length - suffix).join(''))
  // Identical mids after trim = punctuation-only / book-quote wrap change
  // (「夜坛」→夜坛) → suppress both pills; evidence still shows full text.
  if (oldMid === newMid) {
    oldMid = ''
    newMid = ''
  }
  const pills: OpSummaryPill[] = []
  if (oldMid !== '') {
    pills.push({ kind: 'del', ...truncatePill(oldMid) })
  }
  if (newMid !== '') {
    pills.push({ kind: 'ins', ...truncatePill(newMid) })
  }
  return pills
}

/**
 * Derive summary pills + expandability for an edit op (spec §3.1).
 * `finish_revision` returns empty / not expandable (routed elsewhere).
 */
export function summarizeOp(card: EditOpCard): OpSummary {
  if (card.tool === 'finish_revision') {
    return { pills: [], expandable: false }
  }

  if (card.tool === 'replace_range') {
    const oldS = card.oldSnippet ?? ''
    const newS = card.newSnippet ?? ''
    return {
      pills: replacePills(oldS, newS),
      expandable: true,
    }
  }

  if (card.tool === 'delete') {
    const full = card.oldSnippet ?? ''
    const t = truncatePill(full)
    return {
      pills: full === '' ? [] : [{ kind: 'del', ...t }],
      expandable: t.truncated || Boolean(card.error),
    }
  }

  // insert
  const full = card.newSnippet ?? ''
  const t = truncatePill(full)
  return {
    pills: full === '' ? [] : [{ kind: 'ins', ...t }],
    expandable: t.truncated || Boolean(card.error),
  }
}
