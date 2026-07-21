import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ArchitectFinalizationReceiptStore,
  BookTransactionCoordinator,
  BookTransactionManifestStore,
  CodexProposalStore,
  CodexStore,
  EditProposalStore,
  FileSystemSnapshotStore,
  type Pipeline,
} from '@muses/writing-core'
import {
  emptyRuntimeState,
  type FoundationDraftV1,
  type FoundationDraftV2,
  type RuntimeState,
} from '@muses/writing-contracts'
import {
  serializeHookDocument,
  serializeVolumeMapDocument,
} from '@muses/writing-formats'
import { gateWorkshopBookBible } from '../ipc/bookbible-format-gate.js'
import { BookBibleDraftStore } from './bookbible-draft-store.js'
import { finalizeArchitectDraft } from './architect-finalization.js'

const CREATED_AT = '2026-07-19T12:00:00.000Z'

function foundation(overrides: Partial<FoundationDraftV1> = {}): FoundationDraftV1 {
  return {
    storyFrame: '旧城失火，沈砚追查真凶。',
    volumeMap: serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '追凶',
        emotionalArc: '压抑 → 反击',
        objective: '找到纵火者',
        keyResults: ['锁定嫌疑人'],
        bridgePromise: '真凶另有其人',
        irreversibleEvent: '旧城焚毁',
      }],
      pacingPrinciples: ['每三章推进一次线索'],
    }),
    roles: `---ROLE---
name: 沈砚
tier: major
---CONTENT---
冷静克制的追凶者。
`,
    bookRules: `protagonist:
  name: 沈砚
  behavioralConstraints: [不伤无辜]
genreLock:
  primary: 悬疑
`,
    pendingHooks: serializeHookDocument([{
      id: 'H001',
      description: '纵火者身份',
      type: 'mystery',
      status: 'planted',
      startChapter: 0,
      lastAdvancedChapter: 0,
      expectedPayoff: '揭晓真凶',
      payoffTiming: 'mid-arc',
      coreHook: true,
      notes: '',
    }]),
    ...overrides,
  }
}

/** Lightweight pipeline stub with real FileSystemSnapshotStore + pure bible methods. */
function realPipelineHarness(bookRoot: string, bookId: string, initial = emptyRuntimeState()): {
  pipeline: Pipeline
  snapshotStore: FileSystemSnapshotStore
  state: () => RuntimeState
} {
  // Dynamic import of a minimal stub: re-use FileSystemSnapshotStore + a thin
  // object that implements the methods finalizeArchitectDraft needs.
  const snapshotStore = new FileSystemSnapshotStore({
    rootDir: bookRoot,
    hydrate: true,
  })
  let state = structuredClone(initial)
  if (snapshotStore.get(0)) {
    state = structuredClone(snapshotStore.get(0)!.truth)
  }

  const pipeline = {
    chapter: () => state.worldClock.currentChapter,
    runtimeState: () => structuredClone(state),
    getChapterSnapshot: (ch: number) => snapshotStore.get(ch),
    previewBookBibleDraftState: (
      architectOutput: {
        storyFrame: string
        volumeMap: string
        roles: string
        bookRules: string
        pendingHooks: string
      },
      foundationVersion: 1 | 2 = 1,
      options: { createdAt?: string } = {},
    ) => {
      const isV2 = foundationVersion === 2
      const next: RuntimeState = {
        ...structuredClone(state),
        bookBible: {
          ...state.bookBible,
          storyFrame: architectOutput.storyFrame,
          volumeMap: architectOutput.volumeMap,
          roles: isV2 ? '' : architectOutput.roles,
          bookRules: isV2 ? '' : architectOutput.bookRules,
          rawPendingHooks: isV2 ? '' : architectOutput.pendingHooks,
          createdAt: options.createdAt ?? CREATED_AT,
        },
        // V1 seeds hooks from pendingHooks via real pipeline; for V1 tests we
        // only need bible fields for truth durability assertions.
        hooks: isV2 ? [] : state.hooks,
      }
      return next
    },
    acceptBookBibleDraftAfterDurableCommit: (truth: RuntimeState) => {
      state = structuredClone(truth)
    },
  } as unknown as Pipeline

  return {
    pipeline,
    snapshotStore,
    state: () => structuredClone(state),
  }
}

function makeTransaction(bookRoot: string, bookId: string, snapshotStore: FileSystemSnapshotStore) {
  const manifestStore = new BookTransactionManifestStore({
    bookRoot,
    expectedBookId: bookId,
  })
  const coordinator = new BookTransactionCoordinator(manifestStore)
  return {
    coordinator,
    manifestStore,
    reloadSnapshotFromDisk: () => {
      snapshotStore.reloadFromDisk()
    },
  }
}

describe('finalizeArchitectDraft (durable Chapter-0 UoW)', () => {
  let root: string
  let draftStore: BookBibleDraftStore
  let codexStore: CodexStore
  let codexProposalStore: CodexProposalStore
  let editProposalStore: EditProposalStore

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'muses-architect-finalize-'))
    draftStore = new BookBibleDraftStore()
    codexStore = CodexStore.load(root)
    codexProposalStore = CodexProposalStore.load(root)
    editProposalStore = EditProposalStore.load(root)
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  function writeCandidate(content: FoundationDraftV1): ReturnType<typeof gateWorkshopBookBible> {
    draftStore.write(root, {
      index: 1,
      architectOutput: content,
      auditReport: null,
      status: 'pending',
      createdAt: CREATED_AT,
    })
    const gate = gateWorkshopBookBible(content)
    if (gate.status === 'invalid' || gate.status === 'needs_input') {
      throw new Error(`test fixture failed gate: ${gate.status}`)
    }
    return gate
  }

  it('commits Chapter 0 Codex, runtime truth, final marker, and ownership receipt', () => {
    const candidate = foundation()
    const gate = writeCandidate(candidate)
    const runtime = realPipelineHarness(root, 'book-1')
    const transaction = makeTransaction(root, 'book-1', runtime.snapshotStore)

    const result = finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 0,
      expectedFoundationVersion: 1,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: candidate,
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
      now: () => CREATED_AT,
    })

    expect(result.mode).toBe('applied')
    expect(codexStore.list().map((entry) => entry.kind)).toEqual(
      expect.arrayContaining(['character', 'world_rule', 'hook']),
    )
    expect(draftStore.list(root).finalIndex).toBe(1)
    expect(draftStore.read(root, 1)?.finalRevision).toBe(1)
    const receipt = new ArchitectFinalizationReceiptStore(root).read()
    expect(receipt?.foundationVersion).toBe(1)
    expect(Object.keys(receipt?.entryVersions ?? {})).toEqual(
      expect.arrayContaining(codexStore.list().map((entry) => entry.id)),
    )
    expect(existsSync(join(root, '.swarm', 'chapters', '0000', 'truth.json'))).toBe(true)
    const truth = JSON.parse(
      readFileSync(join(root, '.swarm', 'chapters', '0000', 'truth.json'), 'utf8'),
    ) as RuntimeState
    expect(truth.bookBible.storyFrame).toContain('沈砚')
    expect(runtime.state().bookBible.storyFrame).toContain('沈砚')
  })

  it('treats an exact Chapter 0 finalization retry as a durable no-op', () => {
    const candidate = foundation()
    const gate = writeCandidate(candidate)
    const runtime = realPipelineHarness(root, 'book-1')
    const transaction = makeTransaction(root, 'book-1', runtime.snapshotStore)
    const args = {
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 0,
      expectedFoundationVersion: 1 as const,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: candidate,
    }
    const deps = {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
      now: () => CREATED_AT,
    }

    const executeSpy = vi.spyOn(transaction.coordinator, 'execute')
    finalizeArchitectDraft(args, deps)
    expect(executeSpy).toHaveBeenCalledTimes(1)
    const receiptBefore = new ArchitectFinalizationReceiptStore(root).read()
    const codexBefore = codexStore.list()
    const runtimeBefore = runtime.state()
    const finalBefore = draftStore.read(root, 1)

    const retry = finalizeArchitectDraft(args, {
      ...deps,
      now: () => '2026-07-19T13:00:00.000Z',
    })

    expect(retry).toEqual({ mode: 'applied', changedIds: [], conflicts: [] })
    expect(executeSpy).toHaveBeenCalledTimes(1)
    expect(new ArchitectFinalizationReceiptStore(root).read()).toEqual(receiptBefore)
    expect(codexStore.list()).toEqual(codexBefore)
    expect(runtime.state()).toEqual(runtimeBefore)
    expect(draftStore.read(root, 1)).toEqual(finalBefore)
  })

  it('fault before commit leaves Codex/runtime/draft/receipt untouched and is retryable', () => {
    const candidate = foundation()
    const gate = writeCandidate(candidate)
    const runtime = realPipelineHarness(root, 'book-1')
    const transaction = makeTransaction(root, 'book-1', runtime.snapshotStore)
    const failOnce = vi.spyOn(transaction.coordinator, 'execute').mockImplementationOnce(() => {
      throw new Error('injected coordinator failure')
    })

    expect(() => finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 0,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: candidate,
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
      now: () => CREATED_AT,
    })).toThrow(/injected coordinator failure/)

    expect(codexStore.list()).toEqual([])
    expect(runtime.state()).toEqual(emptyRuntimeState())
    expect(draftStore.list(root).finalIndex).toBeNull()
    expect(new ArchitectFinalizationReceiptStore(root).read()).toBeNull()
    expect(existsSync(join(root, '.swarm', 'chapters', '0000', 'truth.json'))).toBe(false)

    failOnce.mockRestore()
    const result = finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 0,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: candidate,
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
      now: () => CREATED_AT,
    })
    expect(result.mode).toBe('applied')
    expect(codexStore.list().length).toBeGreaterThan(0)
    expect(new ArchitectFinalizationReceiptStore(root).read()).not.toBeNull()
  })

  it('mid-commit fault + cold recoverAll yields no mixed Codex/runtime/draft/receipt', () => {
    const candidate = foundation()
    const gate = writeCandidate(candidate)
    const runtime = realPipelineHarness(root, 'book-1')
    let phaseHits = 0
    const manifestStore = new BookTransactionManifestStore({
      bookRoot: root,
      expectedBookId: 'book-1',
      onFault: ({ phase }) => {
        // Fail once on first target so staged work is incomplete mid-commit.
        if (phase === 'before_target' && phaseHits === 0) {
          phaseHits += 1
          throw new Error('injected target apply fault')
        }
      },
    })
    const coordinator = new BookTransactionCoordinator(manifestStore)
    const transaction = {
      coordinator,
      manifestStore,
      reloadSnapshotFromDisk: () => runtime.snapshotStore.reloadFromDisk(),
    }

    expect(() => finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 0,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: candidate,
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
      now: () => CREATED_AT,
    })).toThrow(/injected target apply fault/)

    // In-memory must be unchanged (no mixed half-state).
    expect(codexStore.list()).toEqual([])
    expect(runtime.state().bookBible.storyFrame).toBe('')
    expect(draftStore.list(root).finalIndex).toBeNull()
    expect(new ArchitectFinalizationReceiptStore(root).read()).toBeNull()

    // Cold recover: complete or roll back the interrupted tx.
    const recoveredStore = new BookTransactionManifestStore({
      bookRoot: root,
      expectedBookId: 'book-1',
    })
    recoveredStore.recoverAll()

    // After recover, either fully applied or fully absent — not mixed.
    const hasReceipt = new ArchitectFinalizationReceiptStore(root).read() !== null
    const hasTruth = existsSync(join(root, '.swarm', 'chapters', '0000', 'truth.json'))
    const reloadedCodex = CodexStore.load(root)
    const hasCodex = reloadedCodex.list().length > 0
    const finalIndex = draftStore.list(root).finalIndex

    if (hasReceipt || hasTruth || hasCodex || finalIndex !== null) {
      // All durable faces present together
      expect(hasReceipt).toBe(true)
      expect(hasTruth).toBe(true)
      expect(hasCodex).toBe(true)
      expect(finalIndex).toBe(1)
    } else {
      // Fully rolled back
      expect(hasReceipt).toBe(false)
      expect(hasTruth).toBe(false)
      expect(hasCodex).toBe(false)
      expect(finalIndex).toBeNull()
    }
  })

  it('rejects an unapproved V2 secret before any Chapter 0 store is mutated', () => {
    const fallbackReport = gateWorkshopBookBible(foundation())
    if (fallbackReport.status === 'invalid' || fallbackReport.status === 'needs_input') {
      throw new Error('fallback format report fixture is invalid')
    }
    const content: FoundationDraftV2 = {
      schemaVersion: 2,
      story_frame: '四卡 Story Frame',
      volume_map: foundation().volumeMap,
      codex_entries: [{
        id: 'codex:secret:pending',
        kind: 'secret',
        name: '尚未确认的真相',
        data: {
          text: '沈砚是失踪皇子',
          secretKind: 'identity',
          status: 'hidden',
          clues: [],
          authorApproved: false,
        },
      }],
      pending_hooks: foundation().pendingHooks,
    }
    draftStore.write(root, {
      index: 1,
      architectOutput: content,
      auditReport: null,
      status: 'pending',
      createdAt: CREATED_AT,
    })
    const runtime = realPipelineHarness(root, 'book-1')
    const transaction = makeTransaction(root, 'book-1', runtime.snapshotStore)
    const executeSpy = vi.spyOn(transaction.coordinator, 'execute')

    expect(() => finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 0,
      expectedFoundationVersion: 2,
      content,
      formatReport: fallbackReport.formatReport,
      runtimeProjection: {
        storyFrame: content.story_frame,
        volumeMap: content.volume_map,
        roles: '',
        bookRules: '',
        pendingHooks: content.pending_hooks,
      },
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
    })).toThrow(/secret|authorApproved|revealSchedule/i)

    expect(executeSpy).not.toHaveBeenCalled()
    expect(codexStore.list()).toEqual([])
    expect(draftStore.list(root).finalIndex).toBeNull()
    expect(new ArchitectFinalizationReceiptStore(root).read()).toBeNull()
  })

  it('Chapter >= 1 persists nonblocking Codex + narrative proposals only', () => {
    const desired = foundation({
      storyFrame: '新故事框架',
      volumeMap: foundation().volumeMap.replace('追凶', '追凶与反转'),
    })
    const gate = writeCandidate(desired)
    const initial = emptyRuntimeState()
    initial.bookBible.storyFrame = '旧故事框架'
    initial.bookBible.volumeMap = foundation().volumeMap
    initial.bookBible.roles = '旧角色投影'
    initial.bookBible.bookRules = '旧规则投影'
    initial.bookBible.rawPendingHooks = foundation().pendingHooks
    const runtime = realPipelineHarness(root, 'book-1', initial)
    const before = runtime.state()

    const result = finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 3,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: desired,
      baseBibleRevision: 7,
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
    })

    expect(result.mode).toBe('proposed')
    if (result.mode === 'proposed') {
      expect(result.codexProposalId).toBeDefined()
      expect(result.bibleProposalIds).toHaveLength(2)
    }
    expect(codexStore.list()).toEqual([])
    expect(runtime.state()).toEqual(before)
    expect(draftStore.list(root).finalIndex).toBeNull()
    expect(new ArchitectFinalizationReceiptStore(root).read()).toBeNull()
    expect(codexProposalStore.list()).toHaveLength(1)
    expect(editProposalStore.list().map((proposal) => proposal.target)).toEqual([
      { kind: 'bible', section: 'storyFrame' },
      { kind: 'bible', section: 'volumeMap' },
    ])
  })

  it('retry after committing/before_target fault freezes createdAt with no checksum mismatch', () => {
    const candidate = foundation()
    const gate = writeCandidate(candidate)
    const runtime = realPipelineHarness(root, 'book-1')
    let beforeTargetHits = 0
    let frozenCreatedAt: string | undefined
    const manifestStore = new BookTransactionManifestStore({
      bookRoot: root,
      expectedBookId: 'book-1',
      onFault: ({ phase, txId }) => {
        if (phase === 'before_target' && beforeTargetHits === 0) {
          beforeTargetHits += 1
          const m = manifestStore.readManifest(txId)
          expect(m?.status).toBe('committing')
          frozenCreatedAt = m?.createdAt
          throw new Error('injected before_target committing fault')
        }
      },
    })
    const coordinator = new BookTransactionCoordinator(manifestStore)
    const transaction = {
      coordinator,
      manifestStore,
      reloadSnapshotFromDisk: () => runtime.snapshotStore.reloadFromDisk(),
    }

    const firstNow = '2026-07-19T12:00:00.000Z'
    const secondNow = '2026-07-20T09:15:00.000Z'
    const args = {
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 0 as const,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: candidate,
    }

    expect(() => finalizeArchitectDraft(args, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
      now: () => firstNow,
    })).toThrow(/injected before_target committing fault/)

    expect(frozenCreatedAt).toBe(firstNow)
    // Receipt not adopted into memory yet; disk may be partial — retry must resume.
    expect(new ArchitectFinalizationReceiptStore(root).read()).toBeNull()

    const result = finalizeArchitectDraft(args, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
      now: () => secondNow,
    })

    expect(result.mode).toBe('applied')
    expect(codexStore.list().length).toBeGreaterThan(0)
    const receipt = new ArchitectFinalizationReceiptStore(root).read()
    expect(receipt?.committedAt).toBe(firstNow)
    for (const entry of codexStore.list()) {
      expect(entry.createdAt).toBe(firstNow)
      expect(entry.updatedAt).toBe(firstNow)
    }
    const truth = JSON.parse(
      readFileSync(join(root, '.swarm', 'chapters', '0000', 'truth.json'), 'utf8'),
    ) as RuntimeState
    expect(truth.bookBible.createdAt).toBe(firstNow)
  })

  it('retry after prepared fault freezes createdAt so same txId resumes without checksum mismatch', () => {
    const candidate = foundation()
    const gate = writeCandidate(candidate)
    const runtime = realPipelineHarness(root, 'book-1')
    let preparedHits = 0
    const manifestStore = new BookTransactionManifestStore({
      bookRoot: root,
      expectedBookId: 'book-1',
      onFault: ({ phase }) => {
        if (phase === 'after_prepared' && preparedHits === 0) {
          preparedHits += 1
          throw new Error('injected after_prepared fault')
        }
      },
    })
    const coordinator = new BookTransactionCoordinator(manifestStore)
    const transaction = {
      coordinator,
      manifestStore,
      reloadSnapshotFromDisk: () => runtime.snapshotStore.reloadFromDisk(),
    }

    const firstNow = '2026-07-19T12:00:00.000Z'
    const secondNow = '2026-07-19T18:30:00.000Z'
    const args = {
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 0 as const,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: candidate,
    }

    expect(() => finalizeArchitectDraft(args, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
      now: () => firstNow,
    })).toThrow(/injected after_prepared fault/)

    // Prepared manifest exists; targets not applied yet.
    expect(codexStore.list()).toEqual([])
    expect(new ArchitectFinalizationReceiptStore(root).read()).toBeNull()

    // Retry with a later clock must freeze firstNow from the existing manifest.
    const result = finalizeArchitectDraft(args, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
      now: () => secondNow,
    })

    expect(result.mode).toBe('applied')
    expect(codexStore.list().length).toBeGreaterThan(0)
    const receipt = new ArchitectFinalizationReceiptStore(root).read()
    expect(receipt?.committedAt).toBe(firstNow)
    // Codex stamps must match frozen first clock, not the retry clock.
    for (const entry of codexStore.list()) {
      expect(entry.createdAt).toBe(firstNow)
      expect(entry.updatedAt).toBe(firstNow)
    }
    const truth = JSON.parse(
      readFileSync(join(root, '.swarm', 'chapters', '0000', 'truth.json'), 'utf8'),
    ) as RuntimeState
    expect(truth.bookBible.createdAt).toBe(firstNow)
  })

  it('preview does not mutate pipeline memory before coordinator success', () => {
    const candidate = foundation()
    const gate = writeCandidate(candidate)
    const runtime = realPipelineHarness(root, 'book-1')
    const before = runtime.state()
    const transaction = makeTransaction(root, 'book-1', runtime.snapshotStore)
    vi.spyOn(transaction.coordinator, 'execute').mockImplementation(() => {
      // Memory must still match pre-commit at the moment of execute.
      expect(runtime.state()).toEqual(before)
      throw new Error('stop-before-commit')
    })

    expect(() => finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 0,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: candidate,
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
      now: () => CREATED_AT,
    })).toThrow(/stop-before-commit/)

    expect(runtime.state()).toEqual(before)
    expect(codexStore.list()).toEqual([])
  })
})
