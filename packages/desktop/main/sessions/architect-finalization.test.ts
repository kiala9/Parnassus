import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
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
  encodeStoryFrameDocumentV2,
  serializeHookDocument,
  serializeVolumeMapDocument,
} from '@muses/writing-formats'
import { gateWorkshopBookBible } from '../ipc/bookbible-format-gate.js'
import { SynopsisStore } from '../book/synopsis-store.js'
import { BookBibleDraftStore } from './bookbible-draft-store.js'
import { finalizeArchitectDraft } from './architect-finalization.js'

const CREATED_AT = '2026-07-19T12:00:00.000Z'

const openingContractFixture = {
  schemaVersion: 1 as const,
  startChapter: 1 as const,
  endChapter: 3,
  promises: [
    {
      id: 'title',
      kind: 'title-explanation' as const,
      claim: '灰烬王冠的得名在开篇成立',
      architectureRefs: ['story_frame.cards[0].theme'],
      proofCriteria: ['正文把灰烬与王冠直接关联'],
      dueByChapter: 1,
      targetStatus: 'introduced' as const,
    },
    {
      id: 'crisis',
      kind: 'crisis' as const,
      claim: '下一场大火会吞没王城',
      architectureRefs: ['story_frame.cards[1].stakes'],
      proofCriteria: ['正文展示迫近的大火威胁'],
      dueByChapter: 1,
      targetStatus: 'demonstrated' as const,
    },
    {
      id: 'cheat',
      kind: 'cheat-mechanism' as const,
      claim: '读取遗物记忆会承受死者痛苦',
      architectureRefs: ['codex_entries[0]'],
      proofCriteria: ['正文演示一次读取及代价'],
      dueByChapter: 2,
      targetStatus: 'demonstrated' as const,
    },
    {
      id: 'hook',
      kind: 'serial-hook' as const,
      claim: '王冠等待继承人还是祭品',
      architectureRefs: ['pending_hooks.H001'],
      proofCriteria: ['正文留下王冠目的的疑问'],
      dueByChapter: 3,
      targetStatus: 'established' as const,
    },
  ],
}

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

function foundationV2(overrides: Partial<FoundationDraftV2> = {}): FoundationDraftV2 {
  return {
    schemaVersion: 2,
    synopsis: '《灰烬王冠》指向一顶只在王城焚毁后显形的王冠。沈砚必须在下一场大火吞没整座城前找出纵火者；他能读取遗物最后留下的记忆，却也会替死者承受最痛的一刻。所有线索最终都指向他被抹去的身世，而王冠究竟在等待继承人还是下一份祭品，仍无人知道。',
    opening_contract: openingContractFixture,
    story_frame: encodeStoryFrameDocumentV2({
      schemaVersion: 2,
      cards: [
        {
          id: 'theme_tone',
          theme: '记忆与责任',
          tone: '冷峻悬疑',
          emotionalPromise: '从独自背负到主动承担',
          protagonistDirection: '沈砚从旁观遗物记忆走向直面自己的身世',
        },
        {
          id: 'conflict_stakes',
          coreConflict: '沈砚必须赶在纵火者再次行动前解开王冠的秘密',
          stakes: '失败将令王城覆灭，也会让他彻底失去自我记忆',
          protagonistEntryId: 'codex:character:shen-yan',
          opponentEntryIds: [
            'codex:character:arsonist',
            'codex:faction:crown-council',
          ],
        },
        {
          id: 'stage_layers',
          frontstage: '追查连环纵火与遗物记忆',
          backstage: '王权借大火筛选王冠继承人',
        },
        {
          id: 'ending_objective',
          finalImage: '沈砚在灰烬中拒绝戴上王冠',
          objective: '阻止终局大火并决定被抹去记忆的归属',
        },
      ],
    }),
    volume_map: foundation().volumeMap,
    codex_entries: [{
      id: 'codex:glossary:memory-ash',
      kind: 'glossary',
      name: '记忆灰',
      data: { fields: { definition: '遗物最后一段记忆留下的灰色残影' } },
    }],
    pending_hooks: foundation().pendingHooks,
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

  function writeV2Candidate(
    content: FoundationDraftV2,
  ): ReturnType<typeof gateWorkshopBookBible> {
    draftStore.write(root, {
      index: 1,
      architectOutput: content,
      auditReport: null,
      status: 'pending',
      createdAt: CREATED_AT,
    })
    const gate = gateWorkshopBookBible(content)
    if (gate.status === 'invalid' || gate.status === 'needs_input') {
      throw new Error(
        `V2 test fixture failed gate: ${gate.status} ${JSON.stringify(gate.formatReport)}`,
      )
    }
    return gate
  }

  function writeBookMetadata(metadata: Record<string, unknown>): void {
    mkdirSync(join(root, '.swarm'), { recursive: true })
    writeFileSync(
      join(root, '.swarm', 'book.json'),
      `${JSON.stringify(metadata, null, 2)}\n`,
      'utf8',
    )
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

  it('binds finalization to the newer author synopsis without overwriting it from the draft', () => {
    const candidate = foundationV2()
    const gate = writeV2Candidate(candidate)
    writeBookMetadata({
      id: 'book-1',
      title: '灰烬王冠',
      synopsis: '作者种子',
      createdAt: '2026-07-01T00:00:00.000Z',
    })
    const runtime = realPipelineHarness(root, 'book-1')
    const transaction = makeTransaction(root, 'book-1', runtime.snapshotStore)

    const result = finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      revisionSource: 'manual',
      chapter: 0,
      expectedFoundationVersion: 2,
      expectedSynopsisVersion: 1,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: {
        storyFrame: candidate.story_frame,
        volumeMap: candidate.volume_map,
        roles: '',
        bookRules: '',
        pendingHooks: candidate.pending_hooks,
      },
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
      now: () => CREATED_AT,
    })

    const book = JSON.parse(
      readFileSync(join(root, '.swarm', 'book.json'), 'utf8'),
    ) as {
      synopsis: string
      synopsisState: {
        phase: string
        activeVersion: number
        versions: Array<Record<string, unknown>>
        openingContract?: {
          publishedWithSynopsisVersion: number
        }
      }
    }
    expect(result.mode).toBe('applied')
    expect(draftStore.read(root, 1)?.finalRevision).toBe(1)
    expect(book.synopsis).toBe('作者种子')
    expect(book.synopsisState).toMatchObject({
      phase: 'pre-chapter-one',
      activeVersion: 1,
      openingContract: {
        publishedWithSynopsisVersion: 1,
      },
    })
    expect(book.synopsisState.versions).toEqual([expect.objectContaining({
      version: 1,
      text: '作者种子',
      source: 'legacy',
    })])
  })

  it('falls back to the draft synopsis only when the independent store is empty', () => {
    const candidate = foundationV2()
    const gate = writeV2Candidate(candidate)
    writeBookMetadata({
      id: 'book-1',
      title: '灰烬王冠',
      synopsis: '',
      createdAt: '2026-07-01T00:00:00.000Z',
    })
    const runtime = realPipelineHarness(root, 'book-1')
    const transaction = makeTransaction(root, 'book-1', runtime.snapshotStore)

    finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      revisionSource: 'architect',
      chapter: 0,
      expectedFoundationVersion: 2,
      expectedSynopsisVersion: 0,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: {
        storyFrame: candidate.story_frame,
        volumeMap: candidate.volume_map,
        roles: '',
        bookRules: '',
        pendingHooks: candidate.pending_hooks,
      },
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
      now: () => CREATED_AT,
    })

    const snapshot = new SynopsisStore(root).read('pre-chapter-one')
    expect(snapshot).toMatchObject({
      text: candidate.synopsis,
      state: {
        phase: 'pre-chapter-one',
        activeVersion: 1,
        openingContract: { publishedWithSynopsisVersion: 1 },
      },
    })
    expect(snapshot.state.versions[0]).toMatchObject({
      source: 'synopsis',
      draftIndex: 1,
      draftRevision: 1,
    })
  })

  it('does not replace an intentionally blank author version with the draft fallback', () => {
    const candidate = foundationV2()
    const gate = writeV2Candidate(candidate)
    writeBookMetadata({
      id: 'book-1',
      title: '灰烬王冠',
      synopsis: '',
      createdAt: '2026-07-01T00:00:00.000Z',
      synopsisState: {
        schemaVersion: 1,
        phase: 'pre-bible',
        activeVersion: 1,
        versions: [{
          version: 1,
          text: '',
          source: 'author',
          createdAt: '2026-07-18T00:00:00.000Z',
          baseVersion: 0,
        }],
        pendingProposals: [],
      },
    })
    const before = readFileSync(join(root, '.swarm', 'book.json'), 'utf8')
    const runtime = realPipelineHarness(root, 'book-1')
    const transaction = makeTransaction(root, 'book-1', runtime.snapshotStore)
    const executeSpy = vi.spyOn(transaction.coordinator, 'execute')

    expect(() => finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      revisionSource: 'architect',
      chapter: 0,
      expectedFoundationVersion: 2,
      expectedSynopsisVersion: 1,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: {
        storyFrame: candidate.story_frame,
        volumeMap: candidate.volume_map,
        roles: '',
        bookRules: '',
        pendingHooks: candidate.pending_hooks,
      },
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
      now: () => CREATED_AT,
    })).toThrow(/non-empty synopsis is required/)

    expect(executeSpy).not.toHaveBeenCalled()
    expect(readFileSync(join(root, '.swarm', 'book.json'), 'utf8')).toBe(before)
    expect(draftStore.list(root).finalIndex).toBeNull()
  })

  it('keeps the V2 synopsis, active version, and final revision untouched when commit fails', () => {
    const candidate = foundationV2()
    const gate = writeV2Candidate(candidate)
    writeBookMetadata({
      id: 'book-1',
      title: '灰烬王冠',
      synopsis: '作者种子',
      createdAt: '2026-07-01T00:00:00.000Z',
    })
    const before = readFileSync(join(root, '.swarm', 'book.json'), 'utf8')
    const runtime = realPipelineHarness(root, 'book-1')
    const transaction = makeTransaction(root, 'book-1', runtime.snapshotStore)
    vi.spyOn(transaction.coordinator, 'execute').mockImplementationOnce(() => {
      throw new Error('injected synopsis commit failure')
    })

    expect(() => finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      revisionSource: 'architect',
      chapter: 0,
      expectedFoundationVersion: 2,
      expectedSynopsisVersion: 1,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: {
        storyFrame: candidate.story_frame,
        volumeMap: candidate.volume_map,
        roles: '',
        bookRules: '',
        pendingHooks: candidate.pending_hooks,
      },
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      transaction,
      now: () => CREATED_AT,
    })).toThrow(/injected synopsis commit failure/)

    expect(readFileSync(join(root, '.swarm', 'book.json'), 'utf8')).toBe(before)
    expect(draftStore.list(root).finalIndex).toBeNull()
    expect(draftStore.read(root, 1)?.finalRevision).toBeUndefined()
    expect(new ArchitectFinalizationReceiptStore(root).read()).toBeNull()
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
      synopsis: '灰烬中的王冠迫使沈砚追查灭门真相，而他能读取遗物残留的最后记忆。每一次追索都让凶手更接近他的身份。',
      opening_contract: openingContractFixture,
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
      expectedSynopsisVersion: 0,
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

  it('Chapter >= 1 keeps the canonical synopsis active and creates one pending proposal', () => {
    const currentSynopsis = '《灰烬王冠》是王城灾变留下的禁名。沈砚追查连环纵火，却只能从遗物残响中得到破碎线索；每次读取都会吞掉他自己的一段记忆。真正的纵火者为何始终领先一步，仍等待他亲手揭开。'
    const desired = foundationV2({
      synopsis: '《灰烬王冠》指向王城每次大火后才会显形的禁物。沈砚必须赶在下一场灾变前揪出纵火者；他能读取遗物最后留下的记忆，却会同步失去自己的过去。所有线索都在逼他承认：王冠等待的也许不是继承人，而是下一份祭品。真凶究竟为何总能预知他的选择，答案仍藏在灰烬里。',
    })
    const gate = writeV2Candidate(desired)
    writeBookMetadata({
      id: 'book-1',
      title: '灰烬王冠',
      synopsis: currentSynopsis,
      createdAt: CREATED_AT,
      synopsisState: {
        schemaVersion: 1,
        phase: 'canonical',
        activeVersion: 1,
        versions: [{
          version: 1,
          text: currentSynopsis,
          source: 'author',
          createdAt: CREATED_AT,
        }],
        pendingProposals: [],
      },
    })
    const runtime = realPipelineHarness(root, 'book-1')

    const result = finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 3,
      expectedFoundationVersion: 2,
      expectedSynopsisVersion: 1,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: {
        storyFrame: desired.story_frame,
        volumeMap: desired.volume_map,
        roles: '',
        bookRules: '',
        pendingHooks: desired.pending_hooks,
      },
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
      expect(result.synopsisProposalId).toBe(
        'architect:book-1:ch3:draft1:rev1:synopsis',
      )
    }
    const book = JSON.parse(
      readFileSync(join(root, '.swarm', 'book.json'), 'utf8'),
    ) as {
      synopsis: string
      synopsisState: {
        activeVersion: number
        pendingProposals: Array<{
          text: string
          baseVersion: number
        }>
      }
    }
    expect(book.synopsis).toBe(currentSynopsis)
    expect(book.synopsisState.activeVersion).toBe(1)
    expect(book.synopsisState.pendingProposals).toEqual([
      expect.objectContaining({
        text: desired.synopsis,
        baseVersion: 1,
      }),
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
