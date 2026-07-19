import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BookBibleDraftStore, type BookBibleDraft } from '../bookbible-draft-store.js'
import type { DraftRevision, MarkerResult, WorkingSidecar } from '../../../shared/ipc-contract.js'
import type { BookBibleFormatReport } from '@muses/writing-contracts'

const sampleContent = {
  storyFrame: 'story',
  volumeMap: 'volumes',
  roles: 'roles',
  bookRules: 'rules',
  pendingHooks: 'hooks',
}

const makeDraft = (index: number, overrides: Partial<BookBibleDraft> = {}): BookBibleDraft => ({
  index,
  architectOutput: sampleContent,
  auditReport: null,
  status: 'pending',
  createdAt: '2026-06-14T00:00:00Z',
  ...overrides,
})

const makeSidecar = (overrides: Partial<WorkingSidecar> = {}): WorkingSidecar => ({
  baseRevision: 1,
  content: { ...sampleContent, storyFrame: 'working story' },
  dirtyFields: ['storyFrame'],
  updatedAt: '2026-06-14T01:00:00Z',
  clientSessionId: 'client-a',
  saveSeq: 1,
  ...overrides,
})

const sampleFormatReport: BookBibleFormatReport = {
  status: 'invalid',
  pendingHooks: {
    section: 'pending_hooks',
    status: 'invalid',
    diagnostics: [{ code: 'hook.duplicate_id', message: 'duplicate H001' }],
    sourceMap: { contentHash: 'hooks-hash', entries: [] },
    operations: [],
    beforeHash: 'hooks-hash',
    afterHash: 'hooks-hash',
    originalSource: 'hooks',
  },
  volumeMap: {
    section: 'volume_map',
    status: 'invalid',
    diagnostics: [{ code: 'volume.unmarked_prose', message: 'unknown prose' }],
    sourceMap: { contentHash: 'volume-hash', entries: [] },
    operations: [],
    beforeHash: 'volume-hash',
    afterHash: 'volume-hash',
    originalSource: 'volumes',
  },
}

describe('BookBibleDraftStore revision operations', () => {
  let tmp: string
  let store: BookBibleDraftStore

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-bbds-rev-'))
    store = new BookBibleDraftStore()
    store.write(tmp, makeDraft(1))
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('appendRevision adds a revision and updates active projection', () => {
    const revision: DraftRevision = {
      version: 2,
      label: '修改版',
      content: { ...sampleContent, storyFrame: 'revised story' },
      createdAt: '2026-06-14T01:00:00Z',
      source: 'manual',
      baseRevision: 1,
    }

    store.appendRevision(tmp, 1, revision)

    const draft = store.read(tmp, 1)
    expect(draft?.revisions).toHaveLength(2)
    expect(draft?.activeRevision).toBe(2)
    expect(draft?.architectOutput.storyFrame).toBe('revised story')
  })

  it('readWorkingSidecar returns null when no sidecar exists', () => {
    expect(store.readWorkingSidecar(tmp, 1)).toBeNull()
  })

  it('writeWorkingSidecar writes draft working sidecar atomically', () => {
    store.writeWorkingSidecar(tmp, 1, makeSidecar())

    expect(store.readWorkingSidecar(tmp, 1)?.content.storyFrame).toBe('working story')
    const draftDir = join(tmp, '.swarm', 'bookbible-drafts')
    expect(existsSync(join(draftDir, 'draft-1.working.json'))).toBe(true)
    expect(readdirSync(draftDir).some((file) => file.endsWith('.tmp'))).toBe(false)
  })

  it('writeWorkingSidecar rejects baseRevision that does not match activeRevision', () => {
    expect(() => store.writeWorkingSidecar(tmp, 1, makeSidecar({ baseRevision: 99 })))
      .toThrow(/baseRevision mismatch/)
  })

  it('writeWorkingSidecar rejects non-incrementing saveSeq', () => {
    store.writeWorkingSidecar(tmp, 1, makeSidecar({ saveSeq: 2 }))

    expect(() => store.writeWorkingSidecar(tmp, 1, makeSidecar({ saveSeq: 2 })))
      .toThrow(/saveSeq/)
  })

  it('writeWorkingSidecar rejects saveSeq that is not newer than the committed sidecar seq', () => {
    store.writeWorkingSidecar(tmp, 1, makeSidecar({ saveSeq: 5 }))
    store.commitSidecar(tmp, 1, '手动修改', 'manual')

    expect(() => store.writeWorkingSidecar(tmp, 1, makeSidecar({ baseRevision: 2, saveSeq: 5 })))
      .toThrow(/committedSeq/)
  })

  it('deleteWorkingSidecar removes the sidecar file', () => {
    store.writeWorkingSidecar(tmp, 1, makeSidecar())

    store.deleteWorkingSidecar(tmp, 1)

    expect(store.readWorkingSidecar(tmp, 1)).toBeNull()
  })

  it('commitSidecar promotes sidecar to a new revision and deletes sidecar', () => {
    store.writeWorkingSidecar(tmp, 1, makeSidecar())

    const version = store.commitSidecar(tmp, 1, '手动修改', 'manual')

    const draft = store.read(tmp, 1)
    expect(version).toBe(2)
    expect(draft?.activeRevision).toBe(2)
    expect(draft?.architectOutput.storyFrame).toBe('working story')
    expect(draft?.revisions?.[1]?.source).toBe('manual')
    expect(draft?.revisions?.[1]?.diffStats).toEqual({ added: 8, removed: 0 })
    expect(draft?.committedSeq).toBe(1)
    expect(store.readWorkingSidecar(tmp, 1)).toBeNull()
  })

  it('commitSidecar accepts user-live-edit source and persists it', () => {
    store.writeWorkingSidecar(tmp, 1, makeSidecar())

    const version = store.commitSidecar(tmp, 1, '实时编辑', 'user-live-edit')
    const reloaded = new BookBibleDraftStore().read(tmp, 1)

    expect(version).toBe(2)
    expect(reloaded?.revisions?.[1]?.source).toBe('user-live-edit')
  })

  it('markRevisionFinal sets finalRevision, updates index finalIndex, and demotes prior final draft', () => {
    store.appendRevision(tmp, 1, {
      version: 2,
      label: 'AI 修改',
      content: { ...sampleContent, storyFrame: 'ai story' },
      createdAt: '2026-06-14T01:00:00Z',
      source: 'ai-revise',
      baseRevision: 1,
    })
    store.write(tmp, makeDraft(2, { status: 'final', finalRevision: 1 }))
    store.markRevisionFinal(tmp, 2, 1)
    expect(store.list(tmp).finalIndex).toBe(2)

    store.writeWorkingSidecar(tmp, 1, makeSidecar({ baseRevision: 2 }))

    expect(() => store.markRevisionFinal(tmp, 1, 2)).toThrow(/working sidecar/)

    store.deleteWorkingSidecar(tmp, 1)
    store.markRevisionFinal(tmp, 1, 2)
    expect(store.read(tmp, 1)?.finalRevision).toBe(2)
    expect(store.read(tmp, 1)?.status).toBe('final')
    expect(store.list(tmp).finalIndex).toBe(1)
    expect(store.read(tmp, 2)?.finalRevision).toBeUndefined()
    expect(store.read(tmp, 2)?.status).toBe('superseded')
  })

  it('markRevisionFinalTransaction restores the prior final and tracker on undo', () => {
    store.write(tmp, makeDraft(2, { status: 'final', finalRevision: 1 }))
    store.markRevisionFinal(tmp, 2, 1)
    const beforeIndex = store.list(tmp)
    const beforeOne = store.read(tmp, 1)
    const beforeTwo = store.read(tmp, 2)

    const transaction = store.markRevisionFinalTransaction(tmp, 1, 1)
    expect(store.list(tmp).finalIndex).toBe(1)
    expect(store.read(tmp, 2)?.status).toBe('superseded')

    transaction.undo()
    transaction.undo()
    expect(store.list(tmp)).toEqual(beforeIndex)
    expect(store.read(tmp, 1)).toEqual(beforeOne)
    expect(store.read(tmp, 2)).toEqual(beforeTwo)
  })

  it('markRevisionFinalTransaction includes repaired revision content in its undo boundary', () => {
    store.write(tmp, makeDraft(2, { status: 'final', finalRevision: 1 }))
    store.markRevisionFinal(tmp, 2, 1)
    const before = store.read(tmp, 1)
    const repaired = { ...sampleContent, storyFrame: '格式修复后的故事框架' }

    const transaction = store.markRevisionFinalTransaction(tmp, 1, 1, {
      content: repaired,
    })
    expect(store.read(tmp, 1)?.architectOutput).toEqual(repaired)

    transaction.undo()
    expect(store.read(tmp, 1)).toEqual(before)
  })

  it('updateRevisionMarkerResult writes markerResult to the target revision', () => {
    const markerResult: MarkerResult = {
      issues: [{
        id: 'issue-1',
        dimension: '核心冲突',
        severity: 'warn',
        section: 'storyFrame',
        evidence: 'story',
        description: 'too thin',
        suggestion: 'add stakes',
        anchor: { matchQuality: 'exact', line: 1 },
      }],
      runId: 'marker-run-1',
      generatedAt: '2026-06-14T01:00:00Z',
      model: 'flash',
      provider: 'test',
      promptRef: 'marker-v1',
      markerStatus: 'complete',
    }

    store.updateRevisionMarkerResult(tmp, 1, 1, markerResult)

    expect(store.read(tmp, 1)?.revisions?.[0]?.markerResult?.issues).toHaveLength(1)
  })

  it('updateRevisionMarkerResult preserves existing marker issue states by stable issue id', () => {
    store.update(tmp, 1, {
      revisionStates: {
        1: {
          markerIssueStates: {
            'issue-keep': 'accepted',
            'issue-drop': 'dismissed',
          },
        },
      },
    })

    store.updateRevisionMarkerResult(tmp, 1, 1, {
      issues: [{
        id: 'issue-keep',
        dimension: '核心冲突',
        severity: 'warn',
        section: 'storyFrame',
        evidence: 'story',
        description: 'still valid',
        suggestion: 'keep',
        anchor: { matchQuality: 'exact', line: 1 },
      }],
      runId: 'marker-run-state',
      generatedAt: '2026-06-14T01:00:00Z',
      model: 'flash',
      provider: 'test',
      promptRef: 'marker-v1',
      markerStatus: 'complete',
    })

    expect(store.read(tmp, 1)?.revisionStates?.[1]?.markerIssueStates).toEqual({
      'issue-keep': 'accepted',
    })
  })

  it('updateRevisionAuditReport writes auditReport to the target revision', () => {
    store.updateRevisionAuditReport(tmp, 1, 1, {
      passed: true,
      totalScore: 91,
      dimensions: [],
      overallFeedback: 'good',
    })

    const draft = store.read(tmp, 1)
    expect(draft?.revisions?.[0]?.auditReport?.totalScore).toBe(91)
    expect(draft?.auditReport?.totalScore).toBe(91)
    expect(draft?.status).toBe('audited')
  })

  it('updateRevisionFormatReport persists the gate report on the target revision', () => {
    store.updateRevisionFormatReport(tmp, 1, 1, sampleFormatReport)

    const reloaded = new BookBibleDraftStore().read(tmp, 1)
    expect(reloaded?.revisions?.[0]?.formatReport).toEqual(sampleFormatReport)
    expect(reloaded?.status).toBe('pending')
  })

  it('index entry reflects revision and working sidecar fields', () => {
    store.appendRevision(tmp, 1, {
      version: 2,
      label: '修改版',
      content: { ...sampleContent, storyFrame: 'revised story' },
      createdAt: '2026-06-14T01:00:00Z',
      source: 'manual',
      baseRevision: 1,
    })
    store.updateRevisionMarkerResult(tmp, 1, 2, {
      issues: [{
        id: 'issue-open',
        dimension: '核心冲突',
        severity: 'block',
        section: 'storyFrame',
        evidence: 'revised',
        description: 'needs work',
        suggestion: 'tighten conflict',
        anchor: { matchQuality: 'exact', line: 1 },
      }],
      runId: 'marker-run-2',
      generatedAt: '2026-06-14T01:00:00Z',
      model: 'flash',
      provider: 'test',
      promptRef: 'marker-v1',
      markerStatus: 'complete',
    })
    store.writeWorkingSidecar(tmp, 1, makeSidecar({ baseRevision: 2, saveSeq: 1 }))
    store.deleteWorkingSidecar(tmp, 1)
    store.markRevisionFinal(tmp, 1, 2)
    store.writeWorkingSidecar(tmp, 1, makeSidecar({ baseRevision: 2, saveSeq: 1 }))

    const entry = store.list(tmp).drafts[0]
    expect(entry).toMatchObject({
      activeRevision: 2,
      revisionCount: 2,
      finalRevision: 2,
      hasWorkingDraft: true,
      openMarkerCount: 1,
    })
  })
})
