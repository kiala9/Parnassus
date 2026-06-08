import type { ChapterAudit } from '../../hooks/use-chapter-audit'

export type AuditCardTarget =
  | { kind: 'anchored'; line: number; issueIndex: number }
  | { kind: 'unplaced'; issueIndex: number }

export function buildAuditCardQueue(audit: Pick<ChapterAudit, 'anchored' | 'unplaced'>): AuditCardTarget[] {
  const queue: AuditCardTarget[] = []
  for (const row of audit.anchored) {
    for (let issueIndex = 0; issueIndex < row.issues.length; issueIndex += 1) {
      queue.push({ kind: 'anchored', line: row.line, issueIndex })
    }
  }
  for (let issueIndex = 0; issueIndex < audit.unplaced.length; issueIndex += 1) {
    queue.push({ kind: 'unplaced', issueIndex })
  }
  return queue
}

function targetsEqual(a: AuditCardTarget, b: AuditCardTarget): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'unplaced' && b.kind === 'unplaced') return a.issueIndex === b.issueIndex
  if (a.kind === 'anchored' && b.kind === 'anchored') {
    return a.line === b.line && a.issueIndex === b.issueIndex
  }
  return false
}

export function nextAuditCardTarget(
  queue: readonly AuditCardTarget[],
  current: AuditCardTarget | null,
): AuditCardTarget | null {
  if (queue.length === 0) return null
  if (!current) return queue[0] ?? null
  const idx = queue.findIndex((entry) => targetsEqual(entry, current))
  if (idx < 0) return queue[0] ?? null
  return queue[idx + 1] ?? null
}

export function lineStartOffset(text: string, line: number): number {
  if (line <= 1) return 0
  let current = 1
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\n') {
      current += 1
      if (current === line) return i + 1
    }
  }
  return text.length
}

export function issueForTarget(
  audit: Pick<ChapterAudit, 'anchored' | 'unplaced'>,
  target: AuditCardTarget,
) {
  if (target.kind === 'unplaced') {
    return audit.unplaced[target.issueIndex] ?? null
  }
  const row = audit.anchored.find((entry) => entry.line === target.line)
  return row?.issues[target.issueIndex] ?? null
}
