/** Line-level LCS diff for attempt-vs-parent comparison (boss 2026-06-10:
 *  the prose board's one job is "这一稿对比上一稿改了哪些"). Chapter texts
 *  are a few hundred lines, so O(n·m) is fine; a guard caps degenerate input. */

export interface DiffRow {
  kind: 'same' | 'add' | 'del'
  text: string
}

const MAX_LCS_LINES = 4000

export function diffLines(oldLines: readonly string[], newLines: readonly string[]): DiffRow[] {
  if (oldLines.length > MAX_LCS_LINES || newLines.length > MAX_LCS_LINES) {
    // degenerate fallback: whole-text replace
    return [
      ...oldLines.map((text): DiffRow => ({ kind: 'del', text })),
      ...newLines.map((text): DiffRow => ({ kind: 'add', text })),
    ]
  }
  const n = oldLines.length
  const m = newLines.length
  // LCS length table
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = oldLines[i] === newLines[j]
        ? dp[i + 1]![j + 1]! + 1
        : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
    }
  }
  const rows: DiffRow[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      rows.push({ kind: 'same', text: oldLines[i]! })
      i++; j++
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      rows.push({ kind: 'del', text: oldLines[i]! })
      i++
    } else {
      rows.push({ kind: 'add', text: newLines[j]! })
      j++
    }
  }
  for (; i < n; i++) rows.push({ kind: 'del', text: oldLines[i]! })
  for (; j < m; j++) rows.push({ kind: 'add', text: newLines[j]! })
  return rows
}
