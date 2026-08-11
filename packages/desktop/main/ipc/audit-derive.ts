import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  FsRunArchiveStore,
  type RunArchiveStore,
} from '@muses/writing-core'
import type { AuditReport, RunMeta } from '@muses/writing-contracts'

export interface DerivedChapterAudit {
  readonly report: AuditReport
  readonly sourceRunId: string
  readonly sourceRunEndedAt: string
  readonly sourceEventIndex: number
}

interface Candidate {
  readonly report: AuditReport
  readonly meta: RunMeta
  readonly sourceRunEndedAt: string
  readonly sourceEventIndex: number
}

function chapterAuditPath(bookRoot: string, chapter: number): string {
  return path.join(
    bookRoot,
    '.swarm',
    'chapters',
    String(chapter).padStart(4, '0'),
    'audit.json',
  )
}

function readCache(bookRoot: string, chapter: number): DerivedChapterAudit | null {
  const file = chapterAuditPath(bookRoot, chapter)
  if (!existsSync(file)) return null
  try {
    const value = JSON.parse(readFileSync(file, 'utf-8')) as Partial<DerivedChapterAudit>
    if (
      value.report &&
      typeof value.sourceRunId === 'string' &&
      typeof value.sourceRunEndedAt === 'string' &&
      typeof value.sourceEventIndex === 'number'
    ) {
      return value as DerivedChapterAudit
    }
  } catch {
    // Corrupt derived cache is not source of truth; re-derive from run archive.
  }
  return null
}

function writeCache(bookRoot: string, chapter: number, audit: DerivedChapterAudit): void {
  const file = chapterAuditPath(bookRoot, chapter)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(audit, null, 2), 'utf-8')
}

function runEndedKey(meta: RunMeta): number {
  return meta.endedAt ?? meta.startedAt
}

function findLatestCompletedAudit(store: RunArchiveStore, chapter: number): Candidate | null {
  let best: Candidate | null = null

  for (const entry of store.list()) {
    let meta: RunMeta
    try {
      meta = store.readMeta(entry.runId)
    } catch {
      continue
    }
    if (meta.status === 'running' || meta.endedAt == null) continue

    let candidateReport: AuditReport | null = null
    let candidateIndex = -1
    let events: ReturnType<RunArchiveStore['readEvents']>
    try {
      events = store.readEvents(meta.runId)
    } catch {
      continue
    }
    events.forEach((event, index) => {
      if (event.type === 'audit-report' && event.report.chapter === chapter) {
        candidateReport = event.report
        candidateIndex = index
      }
    })
    if (!candidateReport) continue

    const candidate: Candidate = {
      report: candidateReport,
      meta,
      sourceRunEndedAt: String(runEndedKey(meta)),
      sourceEventIndex: candidateIndex,
    }
    if (!best || runEndedKey(candidate.meta) > runEndedKey(best.meta)) {
      best = candidate
    }
  }

  return best
}

export function deriveChapterAudit(
  bookRoot: string,
  chapter: number,
  // Read-only reopen — never mint launch authority from the public surface.
  makeStore: (rootDir: string) => RunArchiveStore = (rootDir) =>
    new FsRunArchiveStore({ rootDir }),
): DerivedChapterAudit | null {
  const store = makeStore(bookRoot)
  const candidate = findLatestCompletedAudit(store, chapter)
  if (!candidate) return null

  const cached = readCache(bookRoot, chapter)
  if (
    cached?.sourceRunId === candidate.meta.runId &&
    cached.sourceRunEndedAt === candidate.sourceRunEndedAt &&
    cached.sourceEventIndex === candidate.sourceEventIndex
  ) {
    return cached
  }

  const derived: DerivedChapterAudit = {
    report: candidate.report,
    sourceRunId: candidate.meta.runId,
    sourceRunEndedAt: candidate.sourceRunEndedAt,
    sourceEventIndex: candidate.sourceEventIndex,
  }
  writeCache(bookRoot, chapter, derived)
  return derived
}
