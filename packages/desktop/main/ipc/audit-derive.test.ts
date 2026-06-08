import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { InMemoryRunArchiveStore } from '@muses/writing-core'
import type { AuditReport, RunMeta } from '@muses/writing-contracts'
import { deriveChapterAudit, type DerivedChapterAudit } from './audit-derive.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tmpBookRoot(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'muses-audit-derive-'))
  roots.push(root)
  return root
}

function auditPath(root: string, chapter: number): string {
  return path.join(root, '.swarm', 'chapters', String(chapter).padStart(4, '0'), 'audit.json')
}

function writeAuditCache(root: string, chapter: number, audit: DerivedChapterAudit): void {
  const file = auditPath(root, chapter)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(audit, null, 2), 'utf-8')
}

function report(chapter: number, reportId: string, generatedAt = '2026-06-08T00:00:00.000Z'): AuditReport {
  return {
    reportId,
    generatedAt,
    chapter,
    passed: false,
    issues: [{
      id: `${reportId}-issue`,
      severity: 'warn',
      dimension: 'continuity',
      description: reportId,
      evidence: reportId,
    }],
    summary: reportId,
    generatedBy: {
      agent: { name: 'auditor', version: '0.0.1' },
      promptRef: {
        agent: 'auditor',
        version: '0.0.1',
        language: 'zh',
        domain: 'webnovel',
      },
      model: 'test-model',
      provider: 'test-provider',
    },
  }
}

function completedMeta(runId: string, startedAt: number, endedAt: number, chapter = 22): RunMeta {
  return {
    runId,
    chapter,
    bookId: 'book-1',
    startedAt,
    endedAt,
    status: 'completed',
    recordingComplete: true,
  }
}

function runningMeta(runId: string, startedAt: number, chapter = 22): RunMeta {
  return {
    runId,
    chapter,
    bookId: 'book-1',
    startedAt,
    status: 'running',
    recordingComplete: true,
  }
}

function abortedMeta(runId: string, startedAt: number, endedAt: number, chapter = 22): RunMeta {
  return {
    runId,
    chapter,
    bookId: 'book-1',
    startedAt,
    endedAt,
    status: 'aborted',
    recordingComplete: true,
  }
}

function seedRun(store: InMemoryRunArchiveStore, meta: RunMeta, reports: AuditReport[]): void {
  store.beginRun({ ...meta, status: 'running', endedAt: undefined })
  for (const audit of reports) store.appendEvent(meta.runId, { type: 'audit-report', t: 1, report: audit })
  store.finalizeRun(meta)
}

describe('deriveChapterAudit', () => {
  it('returns a fresh cache hit without rewriting from the archive', () => {
    const root = tmpBookRoot()
    const store = new InMemoryRunArchiveStore()
    seedRun(store, completedMeta('run-1', 1000, 2000), [report(22, 'source-report')])

    const cached: DerivedChapterAudit = {
      report: report(22, 'cached-report'),
      sourceRunId: 'run-1',
      sourceRunEndedAt: '2000',
      sourceEventIndex: 0,
    }
    const file = auditPath(root, 22)
    writeAuditCache(root, 22, cached)
    const before = readFileSync(file, 'utf-8')

    expect(deriveChapterAudit(root, 22, () => store)?.report.reportId).toBe('cached-report')
    expect(readFileSync(file, 'utf-8')).toBe(before)
  })

  it('uses the last audit-report for the chapter inside the selected completed run', () => {
    const root = tmpBookRoot()
    const store = new InMemoryRunArchiveStore()
    store.beginRun({ ...completedMeta('run-1', 1000, 2000), status: 'running', endedAt: undefined })
    store.appendEvent('run-1', { type: 'stage-entered', t: 0, stage: 'audit', agent: 'auditor' })
    store.appendEvent('run-1', { type: 'audit-report', t: 1, report: report(22, 'initial') })
    store.appendEvent('run-1', { type: 'audit-report', t: 2, report: report(23, 'other-chapter') })
    store.appendEvent('run-1', { type: 'audit-report', t: 3, report: report(22, 'final') })
    store.finalizeRun(completedMeta('run-1', 1000, 2000))

    const derived = deriveChapterAudit(root, 22, () => store)

    expect(derived?.report.reportId).toBe('final')
    expect(derived?.sourceEventIndex).toBe(3)
  })

  it('chooses the completed run with the newest endedAt', () => {
    const root = tmpBookRoot()
    const store = new InMemoryRunArchiveStore()
    seedRun(store, completedMeta('older', 1000, 3000), [report(22, 'older')])
    seedRun(store, completedMeta('newer', 2000, 4000), [report(22, 'newer')])

    const derived = deriveChapterAudit(root, 22, () => store)

    expect(derived?.sourceRunId).toBe('newer')
    expect(derived?.sourceRunEndedAt).toBe('4000')
    expect(derived?.report.reportId).toBe('newer')
  })

  it('excludes in-flight audit reports and does not write audit.json', () => {
    const root = tmpBookRoot()
    const store = new InMemoryRunArchiveStore()
    seedRun(store, runningMeta('running', 1000), [report(22, 'in-flight')])

    expect(deriveChapterAudit(root, 22, () => store)).toBeNull()
    expect(existsSync(auditPath(root, 22))).toBe(false)
  })

  it('surfaces an audited chapter from a finalized aborted run', () => {
    const root = tmpBookRoot()
    const store = new InMemoryRunArchiveStore()
    seedRun(store, abortedMeta('aborted', 1000, 2000), [report(22, 'aborted-report')])

    const derived = deriveChapterAudit(root, 22, () => store)

    expect(derived?.sourceRunId).toBe('aborted')
    expect(derived?.sourceRunEndedAt).toBe('2000')
    expect(derived?.report.reportId).toBe('aborted-report')
  })

  it('does not let a later generatedAt beat an older completed run endedAt', () => {
    const root = tmpBookRoot()
    const store = new InMemoryRunArchiveStore()
    seedRun(store, completedMeta('old-run', 1000, 2000), [
      report(22, 'old-run-late-generatedAt', '2099-01-01T00:00:00.000Z'),
    ])
    seedRun(store, completedMeta('new-run', 2000, 3000), [
      report(22, 'new-run-early-generatedAt', '2000-01-01T00:00:00.000Z'),
    ])

    expect(deriveChapterAudit(root, 22, () => store)?.report.reportId).toBe('new-run-early-generatedAt')
  })

  it('returns null when the chapter has never been audited', () => {
    const root = tmpBookRoot()
    const store = new InMemoryRunArchiveStore()
    seedRun(store, completedMeta('run-1', 1000, 2000), [report(21, 'different-chapter')])

    expect(deriveChapterAudit(root, 22, () => store)).toBeNull()
  })

  it('re-derives and overwrites stale cache when a newer completed run appears', () => {
    const root = tmpBookRoot()
    const store = new InMemoryRunArchiveStore()
    seedRun(store, completedMeta('run-1', 1000, 2000), [report(22, 'old')])
    seedRun(store, completedMeta('run-2', 2000, 3000), [report(22, 'new')])
    writeAuditCache(root, 22, {
      report: report(22, 'stale'),
      sourceRunId: 'run-1',
      sourceRunEndedAt: '2000',
      sourceEventIndex: 0,
    })

    const derived = deriveChapterAudit(root, 22, () => store)

    expect(derived?.report.reportId).toBe('new')
    expect(JSON.parse(readFileSync(auditPath(root, 22), 'utf-8')).sourceRunId).toBe('run-2')
  })
})
