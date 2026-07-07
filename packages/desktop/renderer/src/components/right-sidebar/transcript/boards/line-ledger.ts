/**
 * RX-E11 (boss 拍板 2026-07-07): baseline line-number ledger — the revise
 * presentation pins its line numbers to the PARENT draft's coordinate system.
 * 纯演出层: draft.md / editor / archives are untouched.
 *
 * Built from a line-level LCS diff of (parent lines, displayed lines) — NOT
 * from op ranges, which are scratch-time coordinates that drift as ops stack
 * (the reason op-anchors.ts needle-searches instead of trusting ranges).
 *
 * Numbering rules:
 * - line in both            → its parent number (unchanged, stable)
 * - modified block (delete-run adjacent to insert-run) → new lines consume
 *   the old numbers 1:1; surplus new lines become .x of the last consumed
 *   number; surplus old lines become reserved delete rows
 * - pure insert run         → `上邻原行号.x` (230.1, 230.2 …; top-of-file → 0.1)
 * - pure delete run         → the parent number is RESERVED: a between-lines
 *   ink row rendered at the exact diff position, carrying the deleted text
 */

export interface LedgerDeleteRow {
  /** Reserved parent line number (label). */
  label: string
  oldLine: number
  /** The deleted line's text (from the parent snapshot — no op needed). */
  text: string
  /** Display line this row renders AFTER (0 ⇒ before the first line). */
  afterDisplayLine: number
}

export interface LineLedger {
  /** Display-line (1-based) → presentation label ("231" / "230.1"). */
  labels: string[]
  deleteRows: LedgerDeleteRow[]
}

/** Guard: past this cost the DP table isn't worth it — fall back to default
 *  numbering (chapter drafts are hundreds of lines, nowhere near this). */
const MAX_DP_CELLS = 4_000_000

export function buildLineLedger(
  oldLines: readonly string[],
  newLines: readonly string[],
): LineLedger | null {
  // Trim the common prefix/suffix before the DP — typical revise touches a
  // handful of spots in an otherwise identical chapter.
  let pre = 0
  while (
    pre < oldLines.length &&
    pre < newLines.length &&
    oldLines[pre] === newLines[pre]
  ) pre += 1
  let suf = 0
  while (
    suf < oldLines.length - pre &&
    suf < newLines.length - pre &&
    oldLines[oldLines.length - 1 - suf] === newLines[newLines.length - 1 - suf]
  ) suf += 1

  const oldMid = oldLines.slice(pre, oldLines.length - suf)
  const newMid = newLines.slice(pre, newLines.length - suf)
  if (oldMid.length * newMid.length > MAX_DP_CELLS) return null

  // LCS DP over the middle window.
  const n = oldMid.length
  const m = newMid.length
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i]![j] = oldMid[i] === newMid[j]
        ? dp[i + 1]![j + 1]! + 1
        : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
    }
  }

  // Walk the DP into diff runs, then group adjacent delete+insert as modified.
  type Run = { kind: 'same' | 'del' | 'ins'; oldStart: number; newStart: number; len: number }
  const runs: Run[] = []
  const push = (kind: Run['kind'], oldStart: number, newStart: number): void => {
    const last = runs[runs.length - 1]
    if (last && last.kind === kind) last.len += 1
    else runs.push({ kind, oldStart, newStart, len: 1 })
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (oldMid[i] === newMid[j]) { push('same', i, j); i += 1; j += 1 }
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) { push('del', i, j); i += 1 }
    else { push('ins', i, j); j += 1 }
  }
  while (i < n) { push('del', i, j); i += 1 }
  while (j < m) { push('ins', i, j); j += 1 }

  const labels: string[] = []
  const deleteRows: LedgerDeleteRow[] = []
  // Common prefix: identity numbering.
  for (let k = 0; k < pre; k += 1) labels.push(String(k + 1))

  let lastOldNo = pre // last parent number consumed (0 ⇒ top of file)
  // Blank lines and === SENTINEL === frames are stream scaffolding, not
  // narrative — a "deleted" one carries zero information and renders as a
  // baffling empty ink row (boss 实机 2026-07-07: two bars past the chapter
  // end, both stream artifacts from the buffered parent text).
  const SENTINEL = /^===\s*[A-Z][A-Z0-9_]*\s*===$/i
  const emitDelete = (oldIdx: number): void => {
    const text = oldMid[oldIdx] ?? ''
    const trimmed = text.trim()
    if (trimmed === '' || SENTINEL.test(trimmed)) return
    const oldLine = pre + oldIdx + 1
    deleteRows.push({
      label: String(oldLine),
      oldLine,
      text,
      afterDisplayLine: labels.length,
    })
  }

  for (let r = 0; r < runs.length; r += 1) {
    const run = runs[r]!
    if (run.kind === 'same') {
      for (let k = 0; k < run.len; k += 1) {
        lastOldNo = pre + run.oldStart + k + 1
        labels.push(String(lastOldNo))
      }
      continue
    }
    if (run.kind === 'del') {
      const next = runs[r + 1]
      if (next && next.kind === 'ins') {
        // Modified block: pair 1:1, surplus on either side spills per rule.
        const paired = Math.min(run.len, next.len)
        for (let k = 0; k < paired; k += 1) {
          lastOldNo = pre + run.oldStart + k + 1
          labels.push(String(lastOldNo))
        }
        for (let k = paired; k < next.len; k += 1) {
          labels.push(`${lastOldNo}.${k - paired + 1}`)
        }
        for (let k = paired; k < run.len; k += 1) emitDelete(run.oldStart + k)
        lastOldNo = pre + run.oldStart + run.len // numbers up to the block's end are consumed
        r += 1 // consumed the insert run
        continue
      }
      for (let k = 0; k < run.len; k += 1) emitDelete(run.oldStart + k)
      lastOldNo = pre + run.oldStart + run.len
      continue
    }
    // pure insert run
    for (let k = 0; k < run.len; k += 1) {
      labels.push(`${lastOldNo}.${k + 1}`)
    }
  }

  // Common suffix: identity numbering continues from the old side.
  for (let k = 0; k < suf; k += 1) {
    labels.push(String(oldLines.length - suf + k + 1))
  }

  return { labels, deleteRows }
}
