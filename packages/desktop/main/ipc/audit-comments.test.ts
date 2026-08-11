import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { auditIssueFingerprint } from '@muses/writing-core'
import type { AuditIssue, AuditReport, RunMeta } from '@muses/writing-contracts'
import {
  handleAuditReadChapter,
  handleAuditResolveIssue,
  registerAuditCommentHandlers,
} from './audit-comments.js'
import { setResolvedFingerprint } from './audit-resolved.js'
import { createPipelineOwnedArchiveForTests } from './pipeline-owned-archive-test-util'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tmpBookRoot(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'muses-audit-comments-'))
  roots.push(root)
  return root
}

function issue(overrides: Partial<AuditIssue>): AuditIssue {
  return {
    id: 'issue-1',
    severity: 'warn',
    dimension: 'continuity',
    description: 'issue description',
    evidence: 'issue evidence',
    module: 'continuity',
    ...overrides,
  } as AuditIssue
}

function report(chapter: number, issues: AuditIssue[] = [issue({})]): AuditReport {
  return {
    reportId: `audit-${chapter}`,
    generatedAt: '2026-06-08T00:00:00.000Z',
    chapter,
    passed: issues.every((i) => i.severity !== 'block'),
    issues,
    summary: 'audit summary',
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

function meta(runId: string, chapter = 22): RunMeta {
  return {
    runId,
    chapter,
    bookId: 'book-1',
    startedAt: 1000,
    endedAt: 2000,
    status: 'completed',
    recordingComplete: true,
  }
}

function seedArchive(root: string, audit: AuditReport): void {
  const store = createPipelineOwnedArchiveForTests(root)
  const runMeta = meta('run-1', audit.chapter)
  store.beginRun({ ...runMeta, status: 'running', endedAt: undefined })
  store.appendEvent(runMeta.runId, { type: 'audit-report', t: 1, report: audit })
  store.finalizeRun(runMeta)
}

function depsFor(root: string) {
  return {
    resolveBookRoot: (bookId: string) => (bookId === 'book-1' ? root : null),
    nowIso: () => '2026-06-08T02:00:00.000Z',
  }
}

describe('audit comment handlers', () => {
  it('reads the chapter audit report from a resolved book root', () => {
    const root = tmpBookRoot()
    const audit = report(22, [issue({ id: 'issue-a' })])
    seedArchive(root, audit)

    expect(handleAuditReadChapter(depsFor(root), { bookId: 'book-1', chapter: 22 })).toEqual({
      report: audit,
      resolvedIds: [],
    })
  })

  it('maps stored resolved fingerprints back to current issue ids', () => {
    const root = tmpBookRoot()
    const audit = report(22, [
      issue({ id: 'old-a', evidence: 'same A' }),
      issue({ id: 'old-b', evidence: 'same B' }),
    ])
    seedArchive(root, audit)
    setResolvedFingerprint(
      root,
      22,
      auditIssueFingerprint(audit.issues[1]!, 22),
      true,
      '2026-06-08T01:00:00.000Z',
    )

    expect(handleAuditReadChapter(depsFor(root), { bookId: 'book-1', chapter: 22 }).resolvedIds)
      .toEqual(['old-b'])
  })

  it('resolves and unresolves issues by current issue id while persisting fingerprint state', () => {
    const root = tmpBookRoot()
    seedArchive(root, report(22, [issue({ id: 'issue-a' })]))
    const deps = depsFor(root)

    expect(handleAuditResolveIssue(deps, {
      bookId: 'book-1',
      chapter: 22,
      issueId: 'issue-a',
      resolved: true,
    })).toEqual({ resolvedIds: ['issue-a'] })
    expect(handleAuditReadChapter(deps, { bookId: 'book-1', chapter: 22 }).resolvedIds).toEqual(['issue-a'])
    expect(handleAuditResolveIssue(deps, {
      bookId: 'book-1',
      chapter: 22,
      issueId: 'issue-a',
      resolved: false,
    })).toEqual({ resolvedIds: [] })
  })

  it('returns empty results for unknown book ids', () => {
    const root = tmpBookRoot()
    seedArchive(root, report(22))
    const deps = depsFor(root)

    expect(handleAuditReadChapter(deps, { bookId: 'missing', chapter: 22 })).toEqual({
      report: null,
      resolvedIds: [],
    })
    expect(handleAuditResolveIssue(deps, {
      bookId: 'missing',
      chapter: 22,
      issueId: 'issue-a',
      resolved: true,
    })).toEqual({ resolvedIds: [] })
  })

  it('does not throw when resolving an issue id outside the current report', () => {
    const root = tmpBookRoot()
    const audit = report(22, [issue({ id: 'issue-a' })])
    seedArchive(root, audit)
    setResolvedFingerprint(root, 22, auditIssueFingerprint(audit.issues[0]!, 22), true, '2026-06-08T01:00:00.000Z')

    expect(handleAuditResolveIssue(depsFor(root), {
      bookId: 'book-1',
      chapter: 22,
      issueId: 'missing-issue',
      resolved: true,
    })).toEqual({ resolvedIds: ['issue-a'] })
  })

  it('degrades corrupt audit.json with no source report to an empty read result', () => {
    const root = tmpBookRoot()
    const file = path.join(root, '.swarm', 'chapters', '0022', 'audit.json')
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, '{not-json', 'utf-8')

    expect(handleAuditReadChapter(depsFor(root), { bookId: 'book-1', chapter: 22 })).toEqual({
      report: null,
      resolvedIds: [],
    })
  })

  it('registers the two audit IPC channels', async () => {
    const root = tmpBookRoot()
    seedArchive(root, report(22))
    const handles = new Map<string, (_event: unknown, input: unknown) => unknown>()
    const fakeIpcMain = {
      handle: vi.fn((channel: string, cb: (_event: unknown, input: unknown) => unknown) => {
        handles.set(channel, cb)
      }),
    }

    registerAuditCommentHandlers(fakeIpcMain, depsFor(root))

    expect(fakeIpcMain.handle).toHaveBeenCalledWith('audit:read-chapter', expect.any(Function))
    expect(fakeIpcMain.handle).toHaveBeenCalledWith('audit:resolve-issue', expect.any(Function))
    await expect(handles.get('audit:read-chapter')?.(null, { bookId: 'book-1', chapter: 22 }))
      .resolves.toMatchObject({ report: { reportId: 'audit-22' }, resolvedIds: [] })
  })
})
