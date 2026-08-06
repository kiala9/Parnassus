import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type ChapterContentVersionStore,
  type CodexStore,
  type CodexProposalStore,
  type EditProposalStore,
  type OutlineSnapshotStore,
  PipelineAbortError,
  hashString,
} from '@muses/writing-core'
import {
  encodeStoryFrameDocumentV2,
  parseHookDocument,
  parseVolumeMapDocument,
  serializeHookDocument,
  serializeVolumeMapDocument,
} from '@muses/writing-formats'
import { ArchitectToolsUnsupportedError, compileSynopsisWorkset } from '@muses/writing-agents'
import type { ArchitectOutputV2 } from '@muses/writing-agents'
import { gateArchitectBookBible } from './bookbible-format-gate'
import { providerStore } from '../providers/provider-store'
import type {
  ArchitectOpeningContract,
  StoryFrameDocumentV2,
  SynopsisCandidateSetRead,
  SynopsisCandidateSetV3,
  SynopsisSubmission,
  SynopsisWorkset,
} from '@muses/writing-contracts'
import {
  ArchitectCodexEntriesSchema,
  normalizeSynopsisComparisonText,
  synopsisWorksetBinding,
} from '@muses/writing-contracts'
import { bookBibleDraftStore } from '../sessions/bookbible-draft-store'
import { SynopsisStore } from '../book/synopsis-store'
import type {
  BookBibleDraftContentV1,
  BookBibleDraftContentV2,
  BookBibleReviewResult,
  BookSummary,
  WorkshopSectionId,
} from '../../shared/ipc-contract'
import { registerPipelineHandlers } from './pipeline-handlers'

type RegisteredHandler = (
  event: unknown,
  input: unknown,
) => Promise<unknown> | unknown

type StreamCallbacks = {
  onOpeningContractComplete?: (contract: ArchitectOpeningContract) => void
  onSynopsisComplete?: (set: SynopsisCandidateSetV3) => void
  onSectionComplete: (checkpoint: {
    field: WorkshopSectionId
    content: string
    synopsisSubmission?: {
      text: string
      coverage: {
        titleExplanation: string
        crisis: string
        cheatMechanism: string
        hook: string
      }
    }
  }) => void
  onPartialUpdate: (field: WorkshopSectionId, buffer: string, _options?: { force?: boolean }) => void
  onSemanticCheckpoint?: (checkpoint: {
    field: 'storyFrame'
    target: {
      section: 'story_frame'
      cardId: 'theme_tone'
      field: 'theme'
    }
    value: string
    sectionBuffer: string
  }) => void
}

const electronState = vi.hoisted(() => ({
  ipcMain: {
    handle: vi.fn(),
  },
  browserWindow: {
    getAllWindows: vi.fn((): unknown[] => []),
    getFocusedWindow: vi.fn((): unknown | null => null),
  },
}))

const fakeCodexStore = {} as CodexStore
const fakeCodexProposalStore = {} as CodexProposalStore
const fakeOutlineSnapshotStore = {} as OutlineSnapshotStore
const fakeChapterContentVersionStore = {} as ChapterContentVersionStore
const fakeEditProposalStore = {} as EditProposalStore

vi.mock('electron', () => ({
  ipcMain: electronState.ipcMain,
  BrowserWindow: electronState.browserWindow,
}))

vi.mock('../book/book-manager', () => ({
  bookManager: {
    getCurrent: vi.fn(() => null),
    markRunInFlight: vi.fn(),
    isRunInFlight: vi.fn(() => false),
    // SP-K T3: terminal paths call releaseIfUnbound — no-op in this harness.
    releaseIfUnbound: vi.fn(),
    setRunBindingsProbe: vi.fn(),
  },
}))

vi.mock('../providers/provider-store', () => ({
  providerStore: {
    getActive: vi.fn(() => null),
    listWithKeys: vi.fn(() => []),
  },
}))

const handlers = new Map<string, RegisteredHandler>()
const fakeIpcMain = {
  handle: vi.fn((channel: string, fn: RegisteredHandler): void => {
    handlers.set(channel, fn)
  }),
}

const fakeBroadcast = vi.fn()

function mockReview(): BookBibleReviewResult {
  return {
    passed: true,
    totalScore: 88,
    dimensions: [{ name: '核心冲突', score: 88, feedback: 'OK' }],
    overallFeedback: 'audit ok',
  }
}

function makeBookSummary(
  bookId: string,
  root: string,
  foundationVersion?: 1 | 2,
  foundationContract?: BookSummary['foundationContract'],
): BookSummary {
  return {
    path: root,
    bookId,
    bookTitle: 'Test Book',
    genre: 'fantasy',
    platform: 'test',
    targetChapters: 120,
    chapterWordCount: 2000,
    lastOpenedAt: '2026-06-14T00:00:00.000Z',
    currentChapter: null,
    currentPhase: 'idle',
    totalChapters: 0,
    hasBookBible: false,
    ...(foundationVersion !== undefined ? { foundationVersion } : {}),
    ...(foundationContract !== undefined ? { foundationContract } : {}),
  }
}

function writeSynopsisSnapshot(root: string, versions: readonly string[]): void {
  const createdAt = '2026-06-14T00:00:00.000Z'
  mkdirSync(join(root, '.swarm'), { recursive: true })
  writeFileSync(join(root, '.swarm', 'book.json'), `${JSON.stringify({
    synopsis: versions.at(-1) ?? '',
    createdAt,
    synopsisState: {
      schemaVersion: 1,
      phase: 'pre-bible',
      activeVersion: versions.length,
      versions: versions.map((text, index) => ({
        version: index + 1,
        text,
        source: 'author',
        createdAt,
      })),
      pendingProposals: [],
    },
  }, null, 2)}\n`, 'utf-8')
}

function makeFoundationContract(): NonNullable<BookSummary['foundationContract']> {
  return {
    version: 1,
    canonicalDecisions: [],
    groundedSupplements: [],
    derivedSynthesis: {
      projectDefinition: { text: 'Project definition.', decisionRefs: [] },
      coherenceClaims: [],
      serializationLogic: {
        repeatableLoop: { text: 'Repeatable loop.', decisionRefs: [] },
        escalationPath: { text: 'Escalation path.', decisionRefs: [] },
      },
      terminalPromise: { text: 'Terminal promise.', decisionRefs: [] },
    },
    acceptedRisks: [],
    negativePreferences: [],
    unresolved: [],
    provenance: {
      briefId: 'brief-1',
      revision: 1,
      basisFingerprint: 'basis-1',
      contentHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      createdAt: '2026-08-02T00:00:00.000Z',
    },
  }
}

function completeOutput(): BookBibleDraftContentV1 {
  return {
    storyFrame: 'Frame',
    volumeMap: serializeVolumeMapDocument({
      volumes: Array.from({ length: 5 }, (_, index) => ({
        id: `V${String(index + 1).padStart(3, '0')}`,
        title: `第${index + 1}卷`,
        theme: `主题 ${index + 1}`,
        emotionalArc: `压抑 ${index + 1} → 反抗 ${index + 1}`,
        objective: `完成目标 ${index + 1}`,
        keyResults: [1, 2, 3].map((item) => `结果 ${index + 1}-${item}`),
        bridgePromise: `进入下一卷 ${index + 1}`,
        irreversibleEvent: `事件 ${index + 1} 不可逆`,
      })),
      pacingPrinciples: [1, 2, 3, 4, 5, 6].map((item) => `节奏 ${item}`),
    }),
    roles: 'Roles',
    bookRules: 'Rules',
    pendingHooks: serializeHookDocument(Array.from({ length: 3 }, (_, index) => ({
      id: `H${String(index + 1).padStart(3, '0')}`,
      description: `伏笔 ${index + 1}`,
      type: 'mystery',
      status: 'planted' as const,
      startChapter: 0,
      lastAdvancedChapter: 0,
      expectedPayoff: `回收 ${index + 1}`,
      payoffTiming: 'mid-arc' as const,
      coreHook: index === 0,
      notes: '',
    }))),
    rawResponse: 'raw',
  }
}

function completeV2Output(): ArchitectOutputV2 {
  const synopsisSubmission = {
    text: '《城门之外》写的是一个被封闭城邦抹去姓名的人，必须查清连续失踪案，才能证明自己曾经存在。旧盟约的掌权者正在重组权力，每靠近真相一步，他和盟友就更接近被永久逐出城市。主角唯一的依仗是一枚能让被篡改记录短暂复原的残印，它只能显出矛盾，不能替他判断谁在说谎，而且每次使用都会暴露位置。当城门上的失踪名单出现他的名字，他必须在黎明前公开证据；可真正等待他的，是名单为何早在多年前就写好了答案。',
    coverage: {
      titleExplanation: '封闭城门与城外被抹去的身份共同解释书名',
      crisis: '追查失踪案会让主角和盟友被永久逐出城市',
      cheatMechanism: '残印短暂复原被篡改记录，但会暴露位置',
      hook: '名单为何多年前已经写下主角的名字',
    },
  }
  const storyFrameDocument: StoryFrameDocumentV2 = {
    schemaVersion: 2 as const,
    cards: [
      {
        id: 'theme_tone' as const,
        theme: '选择与代价',
        tone: '克制而紧张',
        emotionalPromise: '从孤立走向共同承担',
        protagonistDirection: '主角逐步学会信任盟友',
      },
      {
        id: 'conflict_stakes' as const,
        coreConflict: '主角必须在真相与安全之间做出选择',
        stakes: '失败将使城市永久失去自由',
        protagonistEntryId: 'char-protagonist',
        opponentEntryIds: ['char-opponent-a', 'char-opponent-b'],
      },
      {
        id: 'stage_layers' as const,
        frontstage: '主角公开调查连续失踪案',
        backstage: '旧盟约正在暗中重组权力',
      },
      {
        id: 'ending_objective' as const,
        finalImage: '黎明中众人共同打开封闭城门',
        objective: '主角公开证据并让两名对手失去控制权',
      },
    ],
  }
  const storyFrame = encodeStoryFrameDocumentV2(storyFrameDocument)
  const legacy = completeOutput()
  const openingContract = {
    schemaVersion: 1 as const,
    startChapter: 1 as const,
    endChapter: 3,
    promises: [
      {
        id: 'title',
        kind: 'title-explanation' as const,
        claim: '城门内外的身份边界在开篇成立',
        architectureRefs: ['story_frame.cards[2].frontstage'],
        proofCriteria: ['正文出现城门与被抹去身份的直接关联'],
        dueByChapter: 1,
        targetStatus: 'introduced' as const,
      },
      {
        id: 'crisis',
        kind: 'crisis' as const,
        claim: '失踪案直接威胁主角与盟友',
        architectureRefs: ['story_frame.cards[1].stakes'],
        proofCriteria: ['正文让逐出城市成为现实压力'],
        dueByChapter: 1,
        targetStatus: 'demonstrated' as const,
      },
      {
        id: 'cheat',
        kind: 'cheat-mechanism' as const,
        claim: '残印能复原记录并暴露位置',
        architectureRefs: ['codex_entries.residual-seal'],
        proofCriteria: ['正文实际使用一次残印'],
        dueByChapter: 2,
        targetStatus: 'demonstrated' as const,
      },
      {
        id: 'hook',
        kind: 'serial-hook' as const,
        claim: '名单提前写有主角姓名',
        architectureRefs: ['pending_hooks.H001'],
        proofCriteria: ['正文展示名单上的姓名'],
        dueByChapter: 3,
        targetStatus: 'established' as const,
      },
    ],
  }
  const codexEntries = ArchitectCodexEntriesSchema.parse([{
    id: 'residual-seal',
    kind: 'cheat' as const,
    name: '残印',
    description: '能复原被抹去的记录，但会暴露持有者的位置',
    data: {
      cheatType: 'acquired' as const,
      maxLevel: 1,
      abilities: ['复原记录'],
      usageConstraints: ['每次使用都会暴露位置'],
      sideEffects: ['追兵会锁定主角'],
    },
  }])
  const draft: BookBibleDraftContentV2 = {
    schemaVersion: 2,
    synopsis: synopsisSubmission.text,
    opening_contract: openingContract,
    story_frame: storyFrame,
    volume_map: legacy.volumeMap,
    codex_entries: codexEntries,
    pending_hooks: legacy.pendingHooks,
  }
  return {
    foundationVersion: 2,
    synopsis: synopsisSubmission.text,
    synopsisCoverage: synopsisSubmission.coverage,
    storyFrame,
    volumeMap: legacy.volumeMap,
    pendingHooks: legacy.pendingHooks,
    codexEntries,
    storyFrameDocument,
    openingContract,
    draft,
    rawResponse: 'raw-v2',
  }
}

function emitCompleteOutput(callbacks: StreamCallbacks, output: BookBibleDraftContentV1): void {
  callbacks.onSectionComplete({ field: 'storyFrame', content: output.storyFrame })
  callbacks.onSectionComplete({ field: 'volumeMap', content: output.volumeMap })
  callbacks.onSectionComplete({ field: 'roles', content: output.roles })
  callbacks.onSectionComplete({ field: 'bookRules', content: output.bookRules })
  callbacks.onSectionComplete({ field: 'pendingHooks', content: output.pendingHooks })
}

function synopsisSubmissionFor(output: ArchitectOutputV2): SynopsisSubmission {
  if (!output.synopsis) throw new Error('fixture requires a synopsis')
  return {
    text: output.synopsis,
    coverage: output.synopsisCoverage ?? {
      titleExplanation: 'test',
      crisis: 'test',
      cheatMechanism: 'test',
      hook: 'test',
    },
  }
}

function synopsisCandidateSetFor(
  submission: SynopsisSubmission,
  workset?: SynopsisWorkset,
): SynopsisCandidateSetV3 {
  const refs = workset?.items.map((item) => item.ref) ?? [
    'fixture:title',
    'fixture:crisis',
    'fixture:cheat',
    'fixture:hook',
  ]
  const refAt = (index: number): string => refs[index % refs.length]!
  const refsFor = (basisIndex: number, focusIndex: number): string[] => {
    const basisRef = refAt(basisIndex)
    const focusRef = refAt(focusIndex)
    return basisRef === focusRef ? [basisRef] : [basisRef, focusRef]
  }
  const candidate = (id: 'A' | 'B' | 'C', index: number) => ({
    id,
    directionTitle: ({ A: '危机逼近', B: '代价反噬', C: '名字先现' } as const)[id],
    text: index === 0 ? submission.text : `${submission.text} ${id} 版。`,
    focusOrder: [refAt(index)],
    coverage: {
      titleExplanation: { quote: submission.coverage.titleExplanation, itemRefs: refsFor(0, index) },
      crisis: { quote: submission.coverage.crisis, itemRefs: refsFor(1, index) },
      cheatMechanism: { quote: submission.coverage.cheatMechanism, itemRefs: refsFor(2, index) },
      hook: { quote: submission.coverage.hook, itemRefs: refsFor(3, index) },
    },
  })
  return {
    schemaVersion: 3,
    worksetBinding: workset
      ? synopsisWorksetBinding(workset)
      : {
          compilerVersion: 'synopsis-workset@3.0.0',
          sourceRevisionRefs: ['fixture:book', 'fixture:draft'],
          worksetDigest: 'sha256:fixture',
        },
    candidates: [
      candidate('A', 0),
      candidate('B', 1),
      candidate('C', 2),
    ],
  }
}

function synopsisCandidateSetV2For(submission: SynopsisSubmission): SynopsisCandidateSetRead {
  return {
    schemaVersion: 2,
    candidates: [
      { ...submission, id: 'A', presentation: 'scene' },
      { ...submission, id: 'B', presentation: 'progression', text: `${submission.text} B 版。` },
      { ...submission, id: 'C', presentation: 'reaction', text: `${submission.text} C 版。` },
    ],
  }
}

function worksetForOutput(
  output: ArchitectOutputV2,
  options: {
    readonly draftRevision?: number
    readonly currentSynopsis?: string
    readonly synopsisVersion?: number
  } = {},
): SynopsisWorkset {
  const openingVolume = parseVolumeMapDocument(output.volumeMap).document.volumes[0]
  if (!openingVolume) throw new Error('fixture requires opening volume')
  const metadataDigest = hashString(JSON.stringify({
    bookTitle: normalizeSynopsisComparisonText('Test Book'),
    genre: normalizeSynopsisComparisonText('fantasy'),
    platform: normalizeSynopsisComparisonText('test'),
  }))
  return compileSynopsisWorkset({
    bookTitle: 'Test Book',
    ...(options.currentSynopsis ? { currentSynopsis: options.currentSynopsis } : {}),
    storyFrameDocument: output.storyFrameDocument,
    openingContract: output.openingContract,
    openingVolume,
    codexEntries: output.codexEntries,
    pendingHooks: parseHookDocument(output.pendingHooks).document,
    revisionRefs: {
      book: `book:book-1:metadata:sha256:${metadataDigest}`,
      draft: `draft:1:revision:${options.draftRevision ?? 1}`,
      ...(options.synopsisVersion
        ? { synopsis: `synopsis:book-1:version:${options.synopsisVersion}` }
        : {}),
    },
  })
}

function seedCompleteV2Progress(
  root: string,
  output: ArchitectOutputV2,
  candidateSet: SynopsisCandidateSetRead,
): void {
  bookBibleDraftStore.write(root, {
    index: 1,
    architectOutput: output.draft,
    auditReport: null,
    status: 'generating',
    createdAt: '2026-06-14T00:00:00.000Z',
  })
  bookBibleDraftStore.createProgress(root, 1, 'run-old', 2)
  bookBibleDraftStore.updateProgress(root, 1, {
    openingContract: output.openingContract,
    synopsisCandidateSet: candidateSet,
    sections: {
      storyFrame: { status: 'complete', content: output.storyFrame },
      volumeMap: { status: 'complete', content: output.volumeMap },
      codexEntries: {
        status: 'complete',
        content: JSON.stringify(output.codexEntries, null, 2),
      },
      pendingHooks: { status: 'complete', content: output.pendingHooks },
    },
    stalled: true,
  })
}

function emitCompleteV2Output(callbacks: StreamCallbacks, output: ArchitectOutputV2): void {
  callbacks.onSectionComplete({
    field: 'storyFrame',
    content: output.storyFrame,
  })
  callbacks.onSectionComplete({ field: 'volumeMap', content: output.volumeMap })
  callbacks.onSectionComplete({
    field: 'codexEntries',
    content: JSON.stringify(output.codexEntries, null, 2),
  })
  callbacks.onSectionComplete({ field: 'pendingHooks', content: output.pendingHooks })
}

function makePipeline(
  streamImpl?: (
    input: unknown,
    callbacks: StreamCallbacks,
    resume?: unknown,
  ) => Promise<unknown>,
  synopsisImpl?: (input: unknown) => Promise<unknown>,
) {
  const output = completeOutput()
  return {
    streamArchitect: vi.fn(async (
      input: unknown,
      callbacks: StreamCallbacks,
      resume?: unknown,
    ) => {
      const result = streamImpl
        ? await streamImpl(input, callbacks, resume)
        : (() => {
            emitCompleteOutput(callbacks, output)
            return output
          })()
      if (
        typeof result === 'object'
        && result !== null
        && 'openingContract' in result
        && result.openingContract
      ) {
        callbacks.onOpeningContractComplete?.(
          result.openingContract as ArchitectOpeningContract,
        )
      }
      return result
    }),
    generateSynopsis: vi.fn(async (input: unknown) => {
      if (synopsisImpl) return synopsisImpl(input)
      return synopsisCandidateSetFor(
        synopsisSubmissionFor(completeV2Output()),
        (input as { workset: SynopsisWorkset }).workset,
      )
    }),
    invokeFoundationReviewer: vi.fn(async () => mockReview()),
    // runWithActiveRun wires BookBible live stream hooks for quiet-timer UI.
    setStreamSink: vi.fn(),
    setActiveRunId: vi.fn(),
    router: {
      resolve: vi.fn(() => ({
        matched: false,
        provider: 'test-provider',
        model: 'test-model',
        temperature: 0.2,
      })),
    },
    dispatchStandalone: vi.fn(async () => []),
    resetAfterAbort: vi.fn(),
  }
}

function registerWithBook(
  bookId: string,
  root: string,
  pipeline: ReturnType<typeof makePipeline>,
  foundationVersion?: 1 | 2,
  foundationContract?: BookSummary['foundationContract'],
  summaryOverrides: Partial<BookSummary> = {},
): void {
  handlers.clear()
  fakeBroadcast.mockReset()
  registerPipelineHandlers(fakeIpcMain, {
    requireActiveBook: () => ({
      pipeline: pipeline as never,
      summary: {
        ...makeBookSummary(bookId, root, foundationVersion, foundationContract),
        ...summaryOverrides,
      },
      codexStore: fakeCodexStore,
      codexProposalStore: fakeCodexProposalStore,
      outlineSnapshotStore: fakeOutlineSnapshotStore,
      chapterContentVersionStore: fakeChapterContentVersionStore,
      editProposalStore: fakeEditProposalStore,
    }),
    broadcast: fakeBroadcast,
  })
}

describe('pipeline:stream-architect-cycle', () => {
  let tmp: string

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-stream-architect-'))
    handlers.clear()
    fakeIpcMain.handle.mockClear()
    fakeBroadcast.mockReset()
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('creates generating draft + sidecar before streaming starts', async () => {
    const pipeline = makePipeline(async (_input, callbacks) => {
      expect(bookBibleDraftStore.list(tmp).drafts[0]?.status).toBe('generating')
      expect(bookBibleDraftStore.readProgress(tmp, 1)).not.toBeNull()
      const output = completeOutput()
      emitCompleteOutput(callbacks, output)
      return output
    })
    registerWithBook('book-1', tmp, pipeline)

    const handler = handlers.get('pipeline:stream-architect-cycle')
    expect(handler).toBeDefined()
    const result = await handler!(null, { bookId: 'book-1' })

    expect(result).toEqual({ draftIndex: 1 })
  })

  it('broadcasts section-completed events and audits completed draft', async () => {
    const pipeline = makePipeline()
    registerWithBook('book-1', tmp, pipeline)

    await handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' })

    expect(fakeBroadcast).toHaveBeenCalledWith(null, 'event:bookbible-section-completed', {
      bookId: 'book-1',
      index: 1,
      field: 'storyFrame',
      content: 'Frame',
    })
    const draft = bookBibleDraftStore.read(tmp, 1)
    expect(draft?.status).toBe('audited')
    expect(draft?.architectOutput.pendingHooks).toBe(completeOutput().pendingHooks)
    expect(draft?.auditReport?.totalScore).toBe(88)
    expect(pipeline.dispatchStandalone).toHaveBeenCalledWith(expect.objectContaining({
      agent: 'marker',
      input: expect.objectContaining({
        dimensions: [expect.objectContaining({ name: '核心冲突', feedback: 'OK' })],
      }),
    }))
    expect(bookBibleDraftStore.readProgress(tmp, 1)).toBeNull()
  })

  it('preserves generating draft and partial sidecar on abort', async () => {
    const pipeline = makePipeline(async (_input, callbacks) => {
      callbacks.onSectionComplete({ field: 'storyFrame', content: 'Frame' })
      callbacks.onPartialUpdate('volumeMap', 'Half map')
      throw new PipelineAbortError()
    })
    registerWithBook('book-1', tmp, pipeline)

    await expect(
      handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' }),
    ).rejects.toThrow(/Pipeline aborted/)

    const draft = bookBibleDraftStore.read(tmp, 1)
    const progress = bookBibleDraftStore.readProgress(tmp, 1)
    expect(draft?.status).toBe('generating')
    expect(draft?.stalled).toBe(true)
    expect(draft?.architectOutput.storyFrame).toBe('Frame')
    expect(progress?.sections.storyFrame.status).toBe('complete')
    expect(progress?.sections.volumeMap.status).toBe('partial')
    expect(progress?.rawPartial).toBe('Half map')
    expect(draft?.revisions?.[0]?.formatReport).toBeUndefined()
    expect(pipeline.invokeFoundationReviewer).not.toHaveBeenCalled()
    expect(pipeline.dispatchStandalone).not.toHaveBeenCalled()
    expect(fakeBroadcast).toHaveBeenCalledWith(null, 'event:bookbible-draft-created', {
      bookId: 'book-1',
      index: 1,
    })
  })

  it('keeps completed malformed output pending and skips Reviewer and Marker', async () => {
    const malformed = completeOutput()
    malformed.pendingHooks = malformed.pendingHooks.replace('H002', 'H001')
    const pipeline = makePipeline(async (_input, callbacks) => {
      emitCompleteOutput(callbacks, malformed)
      return malformed
    })
    registerWithBook('book-1', tmp, pipeline)

    await handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' })

    const draft = bookBibleDraftStore.read(tmp, 1)
    expect(draft?.status).toBe('pending')
    expect(draft?.architectOutput.pendingHooks).toBe(malformed.pendingHooks)
    expect(draft?.revisions?.[0]?.formatReport?.status).toBe('invalid')
    expect(draft?.revisions?.[0]?.formatReport?.pendingHooks).toEqual(expect.objectContaining({
      originalSource: malformed.pendingHooks,
      partialDocument: expect.any(Array),
    }))
    expect(pipeline.invokeFoundationReviewer).not.toHaveBeenCalled()
    expect(pipeline.dispatchStandalone).not.toHaveBeenCalled()
  })

  it('fails closed when durable checkpoints disagree with the returned output', async () => {
    const checkpointed = completeOutput()
    const pipeline = makePipeline(async (_input, callbacks) => {
      emitCompleteOutput(callbacks, checkpointed)
      return { ...checkpointed, roles: 'Different final roles' }
    })
    registerWithBook('book-1', tmp, pipeline)

    await expect(
      handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' }),
    ).rejects.toThrow(/checkpoints disagree/)

    expect(bookBibleDraftStore.readProgress(tmp, 1)).toEqual(expect.objectContaining({
      stalled: true,
    }))
    expect(bookBibleDraftStore.read(tmp, 1)).toEqual(expect.objectContaining({
      status: 'generating',
      stalled: true,
    }))
    expect(pipeline.invokeFoundationReviewer).not.toHaveBeenCalled()
    expect(pipeline.dispatchStandalone).not.toHaveBeenCalled()
  })

  it('canonicalizes deterministic repairs before Reviewer and persists the report', async () => {
    const canonical = completeOutput()
    const repairable = {
      ...canonical,
      volumeMap: canonical.volumeMap.replace('---VOLUME---', '---volume---'),
      pendingHooks: canonical.pendingHooks.replace('planted', 'PLANTED').replace('true', 'YES'),
    }
    const pipeline = makePipeline(async (_input, callbacks) => {
      emitCompleteOutput(callbacks, repairable)
      return repairable
    })
    registerWithBook('book-1', tmp, pipeline)

    await handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' })

    expect(pipeline.invokeFoundationReviewer).toHaveBeenCalledWith(
      expect.objectContaining({
        volumeMap: canonical.volumeMap,
        pendingHooks: canonical.pendingHooks,
      }),
      'original',
      expect.any(AbortSignal),
    )
    const draft = bookBibleDraftStore.read(tmp, 1)
    expect(draft?.status).toBe('audited')
    expect(draft?.architectOutput.volumeMap).toBe(canonical.volumeMap)
    expect(draft?.architectOutput.pendingHooks).toBe(canonical.pendingHooks)
    expect(draft?.revisions?.[0]?.formatReport?.status).toBe('repaired')
  })

  it('refuses when a generating draft already exists', async () => {
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: completeOutput(),
      auditReport: null,
      status: 'generating',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    const pipeline = makePipeline()
    registerWithBook('book-1', tmp, pipeline)

    await expect(
      handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' }),
    ).rejects.toThrow(/generating draft already exists/)
    expect(pipeline.streamArchitect).not.toHaveBeenCalled()
  })

  it('passes reviewFeedback into ArchitectInput', async () => {
    const pipeline = makePipeline()
    registerWithBook('book-1', tmp, pipeline)

    await handlers.get('pipeline:stream-architect-cycle')!(null, {
      bookId: 'book-1',
      reviewFeedback: 'make conflict sharper',
    })

    expect(pipeline.streamArchitect).toHaveBeenCalledWith(
      expect.objectContaining({ reviewFeedback: 'make conflict sharper' }),
      expect.anything(),
      undefined,
      expect.any(AbortSignal),
    )
  })

  it('passes the persisted Foundation contract into a new Architect stream', async () => {
    const foundationContract = makeFoundationContract()
    const pipeline = makePipeline()
    registerWithBook('book-1', tmp, pipeline, undefined, foundationContract)

    await handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' })

    expect(pipeline.streamArchitect).toHaveBeenCalledWith(
      expect.objectContaining({ foundationContract }),
      expect.anything(),
      undefined,
      expect.any(AbortSignal),
    )
  })

  it('persists and reviews a strict V2 four-section stream with semantic checkpoints', async () => {
    const output = completeV2Output()
    const pipeline = makePipeline(async (input, callbacks) => {
      expect(input).toEqual(expect.objectContaining({ foundationVersion: 2 }))
      callbacks.onSemanticCheckpoint?.({
        field: 'storyFrame',
        target: { section: 'story_frame', cardId: 'theme_tone', field: 'theme' },
        value: '选择与代价',
        sectionBuffer: output.storyFrame,
      })
      const progress = bookBibleDraftStore.readProgress(tmp, 1)
      expect(progress).toEqual(expect.objectContaining({
        schemaVersion: 2,
        semanticCheckpoints: [expect.objectContaining({ value: '选择与代价' })],
      }))
      emitCompleteV2Output(callbacks, output)
      return output
    })
    registerWithBook('book-1', tmp, pipeline, 2)

    await handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' })

    const draft = bookBibleDraftStore.read(tmp, 1)
    expect(draft?.architectOutput).toEqual(output.draft)
    expect(draft?.rawResponse).toBe('raw-v2')
    expect(draft?.status).toBe('audited')
    expect(pipeline.invokeFoundationReviewer).toHaveBeenCalledWith(
      expect.objectContaining({
        foundationVersion: 2,
        draft: output.draft,
        storyFrameDocument: output.storyFrameDocument,
      }),
      'original',
      expect.any(AbortSignal),
    )
    expect(bookBibleDraftStore.readProgress(tmp, 1)).toBeNull()
  })

  it('routes full V2 generation through Synopsis after Architect and ignores Architect copy', async () => {
    const architectOutput = completeV2Output()
    const independentSynopsisSubmission = {
      text: '独立 Synopsis Agent 生成的上架简介。',
      coverage: {
        titleExplanation: '独立 Synopsis Agent 生成的上架简介。',
        crisis: '独立 Synopsis Agent 生成的上架简介。',
        cheatMechanism: '独立 Synopsis Agent 生成的上架简介。',
        hook: '独立 Synopsis Agent 生成的上架简介。',
      },
    }
    let independentSynopsis: ReturnType<typeof synopsisCandidateSetFor> | undefined
    const pipeline = makePipeline(
      async (_input, callbacks) => {
        emitCompleteV2Output(callbacks, architectOutput)
        return architectOutput
      },
      async (input) => {
        expect(input).toEqual(expect.objectContaining({
          bookTitle: 'Test Book',
          outputSchemaVersion: 3,
          workset: expect.objectContaining({
            compilerVersion: 'synopsis-workset@3.1.0',
            sourceRevisionRefs: [
              expect.stringMatching(/^book:book-1:metadata:sha256:[a-f0-9]{16}$/),
              'draft:1:revision:1',
            ],
            worksetDigest: expect.stringMatching(/^sha256:[a-f0-9]{16}$/),
            items: expect.arrayContaining([
              expect.objectContaining({ source: 'story-frame', visibility: 'public' }),
              expect.objectContaining({ source: 'opening-volume', visibility: 'public' }),
            ]),
          }),
        }))
        expect(Object.isFrozen((input as { workset: unknown }).workset)).toBe(true)
        independentSynopsis = synopsisCandidateSetFor(
          independentSynopsisSubmission,
          (input as { workset: SynopsisWorkset }).workset,
        )
        return independentSynopsis
      },
    )
    registerWithBook('book-1', tmp, pipeline, 2)

    await handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' })

    expect(pipeline.streamArchitect).toHaveBeenCalledTimes(1)
    expect(pipeline.generateSynopsis).toHaveBeenCalledTimes(1)
    if (!independentSynopsis) throw new Error('Expected bound Synopsis candidate set')
    expect(bookBibleDraftStore.read(tmp, 1)?.architectOutput).toEqual({
      ...architectOutput.draft,
      synopsis: independentSynopsis.candidates[0].text,
    })
    expect(bookBibleDraftStore.read(tmp, 1)?.synopsisCandidates).toEqual(
      independentSynopsis,
    )
    expect(bookBibleDraftStore.read(tmp, 1)?.synopsisGeneration).toEqual({ status: 'ready' })
    expect(fakeBroadcast).toHaveBeenCalledWith(
      null,
      'event:bookbible-run-stage',
      expect.objectContaining({ bookId: 'book-1', stage: 'synopsis' }),
    )
    expect(fakeBroadcast).toHaveBeenCalledWith(null, 'event:bookbible-synopsis-status', {
      bookId: 'book-1',
      index: 1,
      state: { status: 'ready' },
    })
    expect(bookBibleDraftStore.read(tmp, 1)?.architectOutput).not.toEqual(
      expect.objectContaining({ synopsis: architectOutput.synopsis }),
    )
  })

  it('blocks a bare-title initial Workset before calling the Synopsis provider', async () => {
    const output = completeV2Output()
    const openingContract = {
      ...output.openingContract,
      promises: output.openingContract.promises.map((promise) =>
        promise.kind === 'title-explanation'
          ? { ...promise, claim: '   ' }
          : promise,
      ),
    }
    const invalidOutput: ArchitectOutputV2 = {
      ...output,
      openingContract,
      draft: { ...output.draft, opening_contract: openingContract },
    }
    const pipeline = makePipeline(async (_input, callbacks) => {
      emitCompleteV2Output(callbacks, invalidOutput)
      return invalidOutput
    })
    registerWithBook('book-1', tmp, pipeline, 2)

    await handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' })

    expect(pipeline.generateSynopsis).not.toHaveBeenCalled()
    expect(pipeline.streamArchitect).toHaveBeenCalledTimes(1)
    expect(pipeline.invokeFoundationReviewer).toHaveBeenCalledTimes(1)
    expect(bookBibleDraftStore.read(tmp, 1)).toEqual(expect.objectContaining({
      architectOutput: expect.objectContaining({
        schemaVersion: 2,
        story_frame: invalidOutput.draft.story_frame,
        volume_map: invalidOutput.draft.volume_map,
        codex_entries: invalidOutput.draft.codex_entries,
        pending_hooks: invalidOutput.draft.pending_hooks,
      }),
      status: 'audited',
      synopsisGeneration: {
        code: 'preflight-missing-bases',
        status: 'error',
        message: '生成前缺少依据：书名成立。请返回 Architect 补充结构。',
        missingBases: ['titleExplanation'],
      },
    }))
  })

  it('blocks a blank nonzero active synopsis on the shared initial/resume path', async () => {
    const output = completeV2Output()
    const pipeline = makePipeline(async (_input, callbacks) => {
      emitCompleteV2Output(callbacks, output)
      return output
    })
    registerWithBook('book-1', tmp, pipeline, 2, undefined, {
      synopsis: '   ',
      synopsisVersion: 1,
    })

    await handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' })

    expect(pipeline.generateSynopsis).not.toHaveBeenCalled()
  })

  it('registers an explicit proposal so it can be saved immediately and consumed', async () => {
    const current = completeV2Output()
    const activeSynopsis = '作者独立保存的第二版简介，必须覆盖陈旧 Bible 草稿中的简介。'
    const proposalText = '《城门之外》来自一座会抹去居民姓名的封闭城邦。主角必须在连续失踪案吞掉盟友之前找出改写名单的人；他手中的残印能短暂复原被篡改的记录，却会在每次使用时暴露位置。当名单提前出现他的名字，他必须决定公开真相还是保住仅剩的身份，而答案为何早在多年以前就被写下，仍藏在城门背后。'
    const proposalSubmission = {
      text: proposalText,
      coverage: {
        titleExplanation: '书名来自被封闭城邦抹去的身份',
        crisis: '连续失踪案将吞掉盟友',
        cheatMechanism: '残印复原记录但暴露位置',
        hook: '名字为何多年前已被写下',
      },
    }
    let proposal: ReturnType<typeof synopsisCandidateSetFor> | undefined
    const pipeline = makePipeline(undefined, async (input) => {
      expect(input).toEqual(expect.objectContaining({
        bookTitle: 'Test Book',
        outputSchemaVersion: 3,
        workset: expect.objectContaining({
          sourceRevisionRefs: expect.arrayContaining([
            expect.stringMatching(/^book:book-1:metadata:sha256:[a-f0-9]{16}$/),
            'draft:1:revision:3',
            'synopsis:book-1:version:2',
            expect.stringMatching(/^instruction:sha256:[a-f0-9]{16}$/),
          ]),
          items: expect.arrayContaining([
            expect.objectContaining({
              kind: 'current-synopsis',
              text: activeSynopsis,
              visibility: 'public',
            }),
            expect.objectContaining({
              kind: 'author-instruction',
              text: 'Must：突出追杀；Avoid：不要剧透。',
              visibility: 'public',
            }),
          ]),
        }),
      }))
      expect(input).not.toEqual(expect.objectContaining({
        brief: expect.anything(),
        reviewFeedback: expect.anything(),
        foundationVersion: expect.anything(),
      }))
      proposal = synopsisCandidateSetFor(
        proposalSubmission,
        (input as { workset: SynopsisWorkset }).workset,
      )
      return proposal
    })
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: current.draft,
      auditReport: mockReview(),
      status: 'audited',
      createdAt: '2026-06-14T00:00:00.000Z',
      activeRevision: 3,
      revisions: [{
        version: 3,
        label: 'Revision 3',
        content: current.draft,
        createdAt: '2026-06-14T00:00:00.000Z',
        source: 'manual',
      }],
    })
    writeSynopsisSnapshot(tmp, ['第一版简介', activeSynopsis])
    registerWithBook('book-1', tmp, pipeline, 2)

    const result = await handlers.get('pipeline:revise-book-synopsis')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 3,
      instruction: 'Must：突出追杀；Avoid：不要剧透。',
    })

    expect(result).toEqual({
      candidateSet: proposal,
      workset: expect.objectContaining({
        worksetDigest: proposal!.worksetBinding.worksetDigest,
      }),
    })
    expect(pipeline.generateSynopsis).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(AbortSignal),
    )
    expect(pipeline.streamArchitect).not.toHaveBeenCalled()
    expect(bookBibleDraftStore.read(tmp, 1)?.architectOutput).toEqual(current.draft)
    expect(bookBibleDraftStore.read(tmp, 1)?.synopsisCandidates).toEqual(proposal)

    const selected = proposal!.candidates[1]
    const saved = await handlers.get('pipeline:save-author-synopsis')!(null, {
      bookId: 'book-1',
      text: selected.text,
      expectedVersion: 2,
      source: 'synopsis',
      draftIndex: 1,
      draftRevision: 3,
      candidateProvenance: {
        schemaVersion: 3,
        candidateId: selected.id,
        worksetBinding: proposal!.worksetBinding,
      },
    })

    expect(saved).toMatchObject({
      synopsis: {
        text: selected.text,
        activeVersion: 3,
      },
      generation: { status: 'ready' },
    })
    expect(bookBibleDraftStore.read(tmp, 1)?.synopsisCandidates).toBeUndefined()
    expect(bookBibleDraftStore.read(tmp, 1)?.revisions).toHaveLength(1)
  })

  it('rejects Synopsis generation from an older draft before calling the provider', async () => {
    const current = completeV2Output()
    const pipeline = makePipeline()
    const writeDraft = (index: number) => bookBibleDraftStore.write(tmp, {
      index,
      architectOutput: current.draft,
      auditReport: mockReview(),
      status: 'audited',
      createdAt: `2026-06-14T00:0${index}:00.000Z`,
      activeRevision: 1,
      revisions: [{
        version: 1,
        label: `Draft ${index}`,
        content: current.draft,
        createdAt: `2026-06-14T00:0${index}:00.000Z`,
        source: 'architect',
      }],
    })
    writeDraft(1)
    writeDraft(2)
    writeSynopsisSnapshot(tmp, [])
    registerWithBook('book-1', tmp, pipeline, 2)

    await expect(handlers.get('pipeline:revise-book-synopsis')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
    })).rejects.toThrow(/Synopsis draft stale/)

    expect(pipeline.generateSynopsis).not.toHaveBeenCalled()
  })

  it('rejects a previously generated candidate after a newer draft becomes current', async () => {
    const current = completeV2Output()
    let generatedSet: ReturnType<typeof synopsisCandidateSetFor> | undefined
    const pipeline = makePipeline(undefined, async (input) => {
      generatedSet = synopsisCandidateSetFor(
        synopsisSubmissionFor(current),
        (input as { workset: SynopsisWorkset }).workset,
      )
      return generatedSet
    })
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: current.draft,
      auditReport: mockReview(),
      status: 'audited',
      createdAt: '2026-06-14T00:01:00.000Z',
      activeRevision: 1,
      revisions: [{
        version: 1,
        label: 'Draft 1',
        content: current.draft,
        createdAt: '2026-06-14T00:01:00.000Z',
        source: 'architect',
      }],
    })
    writeSynopsisSnapshot(tmp, [])
    registerWithBook('book-1', tmp, pipeline, 2)

    await handlers.get('pipeline:revise-book-synopsis')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
    })
    bookBibleDraftStore.write(tmp, {
      index: 2,
      architectOutput: current.draft,
      auditReport: mockReview(),
      status: 'audited',
      createdAt: '2026-06-14T00:02:00.000Z',
      activeRevision: 1,
      revisions: [{
        version: 1,
        label: 'Draft 2',
        content: current.draft,
        createdAt: '2026-06-14T00:02:00.000Z',
        source: 'architect',
      }],
    })
    const selected = generatedSet!.candidates[0]

    await expect(handlers.get('pipeline:save-author-synopsis')!(null, {
      bookId: 'book-1',
      text: selected.text,
      expectedVersion: 0,
      source: 'synopsis',
      draftIndex: 1,
      draftRevision: 1,
      candidateProvenance: {
        schemaVersion: 3,
        candidateId: selected.id,
        worksetBinding: generatedSet!.worksetBinding,
      },
    })).rejects.toThrow(/Synopsis draft stale/)

    expect(new SynopsisStore(tmp).read('pre-bible').state.activeVersion).toBe(0)
  })

  it('uses an unsaved manual synopsis as the authoritative V3 polish baseline', async () => {
    const current = completeV2Output()
    const storedSynopsis = '已经保存的旧简介。'
    const manualIntent = '作者手改后的简介：保留祭炉追杀与未完成神胎，不要改成另一条故事线。'
    let proposal: ReturnType<typeof synopsisCandidateSetFor> | undefined
    const pipeline = makePipeline(undefined, async (input) => {
      const workset = (input as { workset: SynopsisWorkset }).workset
      expect(workset.sourceRevisionRefs).toEqual(expect.arrayContaining([
        expect.stringMatching(/^synopsis:book-1:intent:sha256:[a-f0-9]{16}$/),
      ]))
      expect(workset.sourceRevisionRefs).not.toContain('synopsis:book-1:version:2')
      expect(workset.items).toEqual(expect.arrayContaining([
        expect.objectContaining({
          kind: 'current-synopsis',
          text: manualIntent,
          visibility: 'public',
        }),
      ]))
      proposal = synopsisCandidateSetFor(
        synopsisSubmissionFor(current),
        workset,
      )
      return proposal
    })
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: current.draft,
      auditReport: mockReview(),
      status: 'audited',
      createdAt: '2026-06-14T00:00:00.000Z',
      activeRevision: 3,
      revisions: [{
        version: 3,
        label: 'Revision 3',
        content: current.draft,
        createdAt: '2026-06-14T00:00:00.000Z',
        source: 'manual',
      }],
    })
    writeSynopsisSnapshot(tmp, ['第一版简介', storedSynopsis])
    registerWithBook('book-1', tmp, pipeline, 2)

    const result = await handlers.get('pipeline:revise-book-synopsis')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 3,
      intentText: manualIntent,
    })

    expect(result).toEqual({
      candidateSet: proposal,
      workset: expect.objectContaining({
        worksetDigest: proposal!.worksetBinding.worksetDigest,
      }),
    })

    const selected = proposal!.candidates[0]
    const saved = await handlers.get('pipeline:save-author-synopsis')!(null, {
      bookId: 'book-1',
      text: selected.text,
      expectedVersion: 2,
      source: 'synopsis',
      draftIndex: 1,
      draftRevision: 3,
      candidateProvenance: {
        schemaVersion: 3,
        candidateId: selected.id,
        worksetBinding: proposal!.worksetBinding,
      },
    })
    expect(saved).toMatchObject({
      synopsis: { text: selected.text, activeVersion: 3 },
      generation: { status: 'ready' },
    })
  })

  it('retries only Synopsis against one frozen current Workset and persists ready state', async () => {
    const current = completeV2Output()
    const oldCandidates = synopsisCandidateSetFor(
      synopsisSubmissionFor(current),
      worksetForOutput(current),
    )
    let nextCandidates: ReturnType<typeof synopsisCandidateSetFor> | undefined
    const pipeline = makePipeline(undefined, async (input) => {
      const workset = (input as { workset: SynopsisWorkset }).workset
      expect(Object.isFrozen(workset)).toBe(true)
      nextCandidates = synopsisCandidateSetFor({
        ...synopsisSubmissionFor(current),
        text: '只重试 Synopsis 后的新候选。',
      }, workset)
      return nextCandidates
    })
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: current.draft,
      auditReport: mockReview(),
      status: 'audited',
      createdAt: '2026-06-14T00:00:00.000Z',
      synopsisCandidates: oldCandidates,
      synopsisGeneration: {
        status: 'error',
        message: '简介生成失败，设定稿已保留。请重试。',
      },
    })
    writeSynopsisSnapshot(tmp, [])
    registerWithBook('book-1', tmp, pipeline, 2)

    const result = await handlers.get('pipeline:retry-book-synopsis')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
    })

    expect(result).toEqual({
      candidateSet: nextCandidates,
      workset: expect.objectContaining({
        worksetDigest: nextCandidates!.worksetBinding.worksetDigest,
      }),
    })
    expect(pipeline.generateSynopsis).toHaveBeenCalledTimes(1)
    expect(pipeline.streamArchitect).not.toHaveBeenCalled()
    expect(pipeline.invokeFoundationReviewer).not.toHaveBeenCalled()
    expect(bookBibleDraftStore.read(tmp, 1)).toEqual(expect.objectContaining({
      architectOutput: current.draft,
      synopsisCandidates: nextCandidates,
      synopsisGeneration: { status: 'ready' },
    }))
    const synopsisStates = fakeBroadcast.mock.calls
      .filter((call) => call[1] === 'event:bookbible-synopsis-status')
      .map((call) => call[2])
    expect(synopsisStates).toEqual([
      { bookId: 'book-1', index: 1, state: { status: 'generating' } },
      { bookId: 'book-1', index: 1, state: { status: 'ready' } },
    ])
  })

  it('keeps Architect structure but clears previous candidates when retry-only Synopsis fails', async () => {
    const current = completeV2Output()
    const oldCandidates = synopsisCandidateSetFor(
      synopsisSubmissionFor(current),
      worksetForOutput(current),
    )
    const pipeline = makePipeline(undefined, async () => {
      throw new Error('provider secret: unavailable')
    })
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: current.draft,
      auditReport: mockReview(),
      status: 'audited',
      createdAt: '2026-06-14T00:00:00.000Z',
      synopsisCandidates: oldCandidates,
      synopsisGeneration: { status: 'ready' },
    })
    writeSynopsisSnapshot(tmp, [])
    registerWithBook('book-1', tmp, pipeline, 2)

    await expect(handlers.get('pipeline:retry-book-synopsis')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
    })).rejects.toThrow('provider secret')

    expect(pipeline.generateSynopsis).toHaveBeenCalledTimes(1)
    expect(pipeline.streamArchitect).not.toHaveBeenCalled()
    expect(bookBibleDraftStore.read(tmp, 1)).toEqual(expect.objectContaining({
      architectOutput: current.draft,
      synopsisGeneration: {
        status: 'error',
        code: 'generation-failed',
        message: '简介生成失败，设定稿已保留。请重试。',
      },
    }))
    expect(bookBibleDraftStore.read(tmp, 1)?.synopsisCandidates).toBeUndefined()
    const synopsisStates = fakeBroadcast.mock.calls
      .filter((call) => call[1] === 'event:bookbible-synopsis-status')
      .map((call) => call[2])
    expect(synopsisStates).toEqual([
      { bookId: 'book-1', index: 1, state: { status: 'generating' } },
      {
        bookId: 'book-1',
        index: 1,
        state: {
          status: 'error',
          code: 'generation-failed',
          message: '简介生成失败，设定稿已保留。请重试。',
        },
      },
    ])
  })

  it('fails closed when an explicit Synopsis producer returns a legacy V2 set', async () => {
    const current = completeV2Output()
    const pipeline = makePipeline(undefined, async () =>
      synopsisCandidateSetV2For(synopsisSubmissionFor(current)))
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: current.draft,
      auditReport: mockReview(),
      status: 'audited',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    writeSynopsisSnapshot(tmp, [])
    registerWithBook('book-1', tmp, pipeline, 2)

    await expect(handlers.get('pipeline:revise-book-synopsis')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
    })).rejects.toThrow()

    expect(pipeline.generateSynopsis).toHaveBeenCalledTimes(1)
  })

  it('rejects a fresh V3 provider response whose binding does not match the submitted Workset without restoring old candidates', async () => {
    const current = completeV2Output()
    const oldCandidates = synopsisCandidateSetFor(
      synopsisSubmissionFor(current),
      worksetForOutput(current),
    )
    const pipeline = makePipeline(undefined, async (input) => {
      const candidateSet = synopsisCandidateSetFor(
        synopsisSubmissionFor(current),
        (input as { workset: SynopsisWorkset }).workset,
      )
      return {
        ...candidateSet,
        worksetBinding: {
          ...candidateSet.worksetBinding,
          worksetDigest: 'sha256:provider-mismatch',
        },
      }
    })
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: current.draft,
      auditReport: mockReview(),
      status: 'audited',
      createdAt: '2026-06-14T00:00:00.000Z',
      synopsisCandidates: oldCandidates,
    })
    writeSynopsisSnapshot(tmp, [])
    registerWithBook('book-1', tmp, pipeline, 2)

    await expect(handlers.get('pipeline:revise-book-synopsis')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
    })).rejects.toThrow(/mismatched Workset binding/)

    expect(pipeline.generateSynopsis).toHaveBeenCalledTimes(1)
    expect(bookBibleDraftStore.read(tmp, 1)).toEqual(expect.objectContaining({
      synopsisGeneration: expect.objectContaining({ status: 'error' }),
    }))
    expect(bookBibleDraftStore.read(tmp, 1)?.synopsisCandidates).toBeUndefined()
  })

  it('rejects a post-provider SynopsisStore drift after clearing the older candidate set', async () => {
    const current = completeV2Output()
    const oldCandidates = synopsisCandidateSetFor(
      synopsisSubmissionFor(current),
      worksetForOutput(current),
    )
    let submittedWorkset: SynopsisWorkset | undefined
    let providerStartedResolve!: () => void
    const providerStarted = new Promise<void>((resolve) => {
      providerStartedResolve = resolve
    })
    let providerResolve!: (value: SynopsisCandidateSetV3) => void
    const providerResult = new Promise<SynopsisCandidateSetV3>((resolve) => {
      providerResolve = resolve
    })
    const pipeline = makePipeline(undefined, async (input) => {
      submittedWorkset = (input as { workset: SynopsisWorkset }).workset
      providerStartedResolve()
      return providerResult
    })
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: current.draft,
      auditReport: mockReview(),
      status: 'audited',
      createdAt: '2026-06-14T00:00:00.000Z',
      synopsisCandidates: oldCandidates,
    })
    writeSynopsisSnapshot(tmp, [])
    registerWithBook('book-1', tmp, pipeline, 2)

    const pending = handlers.get('pipeline:revise-book-synopsis')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
    }) as Promise<unknown>
    await providerStarted
    writeSynopsisSnapshot(tmp, ['A newer independently saved synopsis'])
    bookBibleDraftStore.updateSynopsisGeneration(tmp, 1, { status: 'ready' })
    providerResolve(synopsisCandidateSetFor(
      synopsisSubmissionFor(current),
      submittedWorkset!,
    ))

    await expect(pending).rejects.toThrow(/active synopsis context changed/)
    expect(bookBibleDraftStore.read(tmp, 1)).toEqual(expect.objectContaining({
      synopsisGeneration: { status: 'pending' },
    }))
    expect(bookBibleDraftStore.read(tmp, 1)?.synopsisCandidates).toBeUndefined()
    const synopsisStates = fakeBroadcast.mock.calls
      .filter((call) => call[1] === 'event:bookbible-synopsis-status')
      .map((call) => call[2])
    expect(synopsisStates).toEqual([
      { bookId: 'book-1', index: 1, state: { status: 'generating' } },
    ])
  })

  it('does not publish a stale error after the active draft revision changes', async () => {
    const current = completeV2Output()
    const oldCandidates = synopsisCandidateSetFor(
      synopsisSubmissionFor(current),
      worksetForOutput(current),
    )
    let submittedWorkset: SynopsisWorkset | undefined
    let providerStartedResolve!: () => void
    const providerStarted = new Promise<void>((resolve) => {
      providerStartedResolve = resolve
    })
    let providerResolve!: (value: SynopsisCandidateSetV3) => void
    const providerResult = new Promise<SynopsisCandidateSetV3>((resolve) => {
      providerResolve = resolve
    })
    const pipeline = makePipeline(undefined, async (input) => {
      submittedWorkset = (input as { workset: SynopsisWorkset }).workset
      providerStartedResolve()
      return providerResult
    })
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: current.draft,
      auditReport: mockReview(),
      status: 'audited',
      createdAt: '2026-06-14T00:00:00.000Z',
      synopsisCandidates: oldCandidates,
    })
    writeSynopsisSnapshot(tmp, [])
    registerWithBook('book-1', tmp, pipeline, 2)

    const pending = handlers.get('pipeline:revise-book-synopsis')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
    }) as Promise<unknown>
    await providerStarted
    const latestDraft = bookBibleDraftStore.read(tmp, 1)!
    bookBibleDraftStore.appendRevision(tmp, 1, {
      version: 2,
      label: 'Concurrent revision',
      content: latestDraft.architectOutput as never,
      createdAt: '2026-08-05T00:00:00.000Z',
      source: 'manual',
      baseRevision: 1,
    })
    bookBibleDraftStore.updateSynopsisGeneration(tmp, 1, { status: 'ready' })
    providerResolve(synopsisCandidateSetFor(
      synopsisSubmissionFor(current),
      submittedWorkset!,
    ))

    await expect(pending).rejects.toThrow(/expected draft revision 1, current 2/)
    expect(bookBibleDraftStore.read(tmp, 1)).toEqual(expect.objectContaining({
      activeRevision: 2,
      synopsisGeneration: { status: 'pending' },
    }))
    expect(bookBibleDraftStore.read(tmp, 1)?.synopsisCandidates).toBeUndefined()
    const synopsisStates = fakeBroadcast.mock.calls
      .filter((call) => call[1] === 'event:bookbible-synopsis-status')
      .map((call) => call[2])
    expect(synopsisStates).toEqual([
      { bookId: 'book-1', index: 1, state: { status: 'generating' } },
    ])
  })

  it('preserves a blank independent active synopsis and never falls back to the draft', async () => {
    const current = completeV2Output()
    const pipeline = makePipeline()
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: current.draft,
      auditReport: mockReview(),
      status: 'audited',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    writeSynopsisSnapshot(tmp, [''])
    registerWithBook('book-1', tmp, pipeline, 2)

    await expect(handlers.get('pipeline:revise-book-synopsis')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
    })).rejects.toThrow(/non-empty synopsis/)

    expect(pipeline.generateSynopsis).not.toHaveBeenCalled()
  })

  it('changes the book-metadata source ref when mutable metadata changes', async () => {
    const current = completeV2Output()
    const metadataRefs: string[] = []
    const pipeline = makePipeline(undefined, async (input) => {
      const refs = (input as {
        workset: { sourceRevisionRefs: readonly string[] }
      }).workset.sourceRevisionRefs
      const metadataRef = refs.find((ref) => ref.startsWith('book:book-1:metadata:'))
      if (!metadataRef) throw new Error('missing book metadata ref')
      metadataRefs.push(metadataRef)
      return synopsisCandidateSetFor(
        synopsisSubmissionFor(current),
        (input as { workset: SynopsisWorkset }).workset,
      )
    })
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: current.draft,
      auditReport: mockReview(),
      status: 'audited',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    writeSynopsisSnapshot(tmp, [])

    registerWithBook('book-1', tmp, pipeline, 2, undefined, { bookTitle: 'Title A' })
    await handlers.get('pipeline:revise-book-synopsis')!(null, {
      bookId: 'book-1', draftIndex: 1, baseRevision: 1,
    })
    registerWithBook('book-1', tmp, pipeline, 2, undefined, { bookTitle: 'Title B' })
    await handlers.get('pipeline:revise-book-synopsis')!(null, {
      bookId: 'book-1', draftIndex: 1, baseRevision: 1,
    })

    expect(metadataRefs).toHaveLength(2)
    expect(metadataRefs[0]).toMatch(/^book:book-1:metadata:sha256:[a-f0-9]{16}$/)
    expect(metadataRefs[1]).not.toBe(metadataRefs[0])
  })

  it('rejects an old V2 revision with a missing legal basis before calling Synopsis', async () => {
    const current = completeV2Output()
    const {
      synopsis: _missingSynopsis,
      opening_contract: _missingOpeningContract,
      ...legacyDraft
    } = current.draft
    const pipeline = makePipeline()
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: legacyDraft,
      auditReport: mockReview(),
      status: 'audited',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    writeSynopsisSnapshot(tmp, [])
    registerWithBook('book-1', tmp, pipeline, 2)

    await expect(handlers.get('pipeline:revise-book-synopsis')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
    })).rejects.toMatchObject({
      code: 'SYNOPSIS_WORKSET_MISSING_BASES',
      missingBases: ['titleExplanation'],
    })

    expect(pipeline.generateSynopsis).not.toHaveBeenCalled()
    expect(pipeline.streamArchitect).not.toHaveBeenCalled()
    expect(bookBibleDraftStore.read(tmp, 1)?.architectOutput).toEqual(legacyDraft)
  })

  it('stalls a malformed V2 returned output while keeping complete checkpoints resumable', async () => {
    const output = completeV2Output()
    const pipeline = makePipeline(async (_input, callbacks) => {
      emitCompleteV2Output(callbacks, output)
      return { foundationVersion: 2, draft: output.draft }
    })
    registerWithBook('book-1', tmp, pipeline, 2)

    await expect(
      handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' }),
    ).rejects.toThrow(/rawResponse/)

    const progress = bookBibleDraftStore.readProgress(tmp, 1)
    expect(progress).toEqual(expect.objectContaining({
      schemaVersion: 2,
      stalled: true,
      sections: expect.objectContaining({
        storyFrame: expect.objectContaining({ status: 'complete' }),
        volumeMap: expect.objectContaining({ status: 'complete' }),
        codexEntries: expect.objectContaining({ status: 'complete' }),
        pendingHooks: expect.objectContaining({ status: 'complete' }),
      }),
    }))
    expect(bookBibleDraftStore.read(tmp, 1)).toEqual(expect.objectContaining({
      status: 'generating',
      stalled: true,
    }))
    expect(pipeline.generateSynopsis).not.toHaveBeenCalled()
    expect(pipeline.invokeFoundationReviewer).not.toHaveBeenCalled()
  })

  it('validates V2 checkpoint candidate before fold and preserves semantic progress on mismatch', async () => {
    const checkpointed = completeV2Output()
    const returnedVolumeMap = checkpointed.volumeMap.replace(
      'title: 第1卷',
      'title: 返回版第一卷',
    )
    const pipeline = makePipeline(async (_input, callbacks) => {
      callbacks.onSemanticCheckpoint?.({
        field: 'storyFrame',
        target: { section: 'story_frame', cardId: 'theme_tone', field: 'theme' },
        value: '选择与代价',
        sectionBuffer: checkpointed.storyFrame,
      })
      emitCompleteV2Output(callbacks, checkpointed)
      return {
        ...checkpointed,
        volumeMap: returnedVolumeMap,
        draft: { ...checkpointed.draft, volume_map: returnedVolumeMap },
      }
    })
    registerWithBook('book-1', tmp, pipeline, 2)

    await expect(
      handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' }),
    ).rejects.toThrow(/checkpoints disagree/)

    const progress = bookBibleDraftStore.readProgress(tmp, 1)
    expect(progress).toEqual(expect.objectContaining({
      schemaVersion: 2,
      stalled: true,
      semanticCheckpoints: [expect.objectContaining({
        value: '选择与代价',
      })],
    }))
    expect(bookBibleDraftStore.read(tmp, 1)).toEqual(expect.objectContaining({
      status: 'generating',
      stalled: true,
    }))
    expect(pipeline.generateSynopsis).not.toHaveBeenCalled()
    expect(pipeline.invokeFoundationReviewer).not.toHaveBeenCalled()
  })

  it('V2 padded volumeMap checkpoint matches canonical returned draft (no false disagree)', async () => {
    const checkpointed = completeV2Output()
    const paddedVolumeMap = `${checkpointed.volumeMap.trimEnd()}\n\n`
    expect(paddedVolumeMap).not.toBe(checkpointed.volumeMap)
    const pipeline = makePipeline(async (_input, callbacks) => {
      callbacks.onSectionComplete({
        field: 'storyFrame',
        content: checkpointed.storyFrame,
        synopsisSubmission: synopsisSubmissionFor(checkpointed),
      })
      callbacks.onSectionComplete({ field: 'volumeMap', content: paddedVolumeMap })
      callbacks.onSectionComplete({
        field: 'codexEntries',
        content: JSON.stringify(checkpointed.codexEntries, null, 2),
      })
      callbacks.onSectionComplete({ field: 'pendingHooks', content: checkpointed.pendingHooks })
      return checkpointed
    })
    registerWithBook('book-1', tmp, pipeline, 2)

    await handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' })

    const draft = bookBibleDraftStore.read(tmp, 1)
    expect(draft?.status).toBe('audited')
    expect(draft?.architectOutput).toEqual(expect.objectContaining({
      schemaVersion: 2,
      volume_map: checkpointed.volumeMap,
    }))
    expect(bookBibleDraftStore.readProgress(tmp, 1)).toBeNull()
    expect(pipeline.invokeFoundationReviewer).toHaveBeenCalled()
  })

  it('resume-architect: durable padded volumeMap matches canonical V2 return (no false disagree)', async () => {
    // User-reported path: completed volumeMap on disk has codec-equivalent trailing
    // padding; final return is canonical. Must fold/audit via resume, not stall.
    const output = completeV2Output()
    const paddedVolumeMap = `${output.volumeMap.trimEnd()}\n\n`
    expect(paddedVolumeMap).not.toBe(output.volumeMap)

    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: {
        schemaVersion: 2,
        story_frame: output.storyFrame,
        volume_map: paddedVolumeMap,
        codex_entries: output.codexEntries,
        pending_hooks: '',
      },
      auditReport: null,
      status: 'generating',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    bookBibleDraftStore.createProgress(tmp, 1, 'run-old', 2)
    bookBibleDraftStore.updateProgress(tmp, 1, {
      synopsisSubmission: synopsisSubmissionFor(output),
      activeField: 'pendingHooks',
      rawPartial: '',
      trimmedPartial: '',
      sections: {
        storyFrame: {
          status: 'complete',
          content: output.storyFrame,
          completedAt: '2026-06-14T00:00:00Z',
        },
        volumeMap: {
          status: 'complete',
          content: paddedVolumeMap,
          completedAt: '2026-06-14T00:00:01Z',
        },
        codexEntries: {
          status: 'complete',
          content: JSON.stringify(output.codexEntries, null, 2),
          completedAt: '2026-06-14T00:00:02Z',
        },
        pendingHooks: { status: 'empty', content: '' },
      },
      stalled: true,
    })
    const pipeline = makePipeline(async (_input, callbacks, resume) => {
      // V2 hands over the completed slice of progress.sections verbatim —
      // no prefill text, no renaming (tool-result replay, plan C Task 3).
      expect(resume).toEqual({
        completedSections: {
          storyFrame: output.storyFrame,
          volumeMap: paddedVolumeMap,
          codexEntries: JSON.stringify(output.codexEntries, null, 2),
        },
        synopsisSubmission: synopsisSubmissionFor(output),
      })
      expect(resume).not.toHaveProperty('prefill')
      // volumeMap stays durable (skipFields) — padded bytes are not re-emitted.
      callbacks.onSectionComplete({ field: 'pendingHooks', content: output.pendingHooks })
      return output
    })
    registerWithBook('book-1', tmp, pipeline, 2)

    const result = await handlers.get('pipeline:resume-architect')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
    })

    expect(result).toEqual({ draftIndex: 1 })
    const draft = bookBibleDraftStore.read(tmp, 1)
    expect(draft?.status).toBe('audited')
    expect(draft?.architectOutput).toEqual(output.draft)
    expect(bookBibleDraftStore.readProgress(tmp, 1)).toBeNull()
    expect(pipeline.invokeFoundationReviewer).toHaveBeenCalled()
  })

  it('resume-architect: durable padded storyFrame matches trim-equal V1 return (no false disagree)', async () => {
    const output = completeOutput()
    const paddedStoryFrame = `${output.storyFrame.trimEnd()}\n\n`
    expect(paddedStoryFrame).not.toBe(output.storyFrame)

    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: {
        ...output,
        storyFrame: paddedStoryFrame,
        pendingHooks: '',
      },
      auditReport: null,
      status: 'generating',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    bookBibleDraftStore.createProgress(tmp, 1, 'run-old')
    bookBibleDraftStore.updateProgress(tmp, 1, {
      activeField: 'pendingHooks',
      rawPartial: '',
      trimmedPartial: '',
      sections: {
        storyFrame: {
          status: 'complete',
          content: paddedStoryFrame,
          completedAt: '2026-06-14T00:00:00Z',
        },
        volumeMap: {
          status: 'complete',
          content: output.volumeMap,
          completedAt: '2026-06-14T00:00:01Z',
        },
        roles: {
          status: 'complete',
          content: output.roles,
          completedAt: '2026-06-14T00:00:02Z',
        },
        bookRules: {
          status: 'complete',
          content: output.bookRules,
          completedAt: '2026-06-14T00:00:03Z',
        },
        pendingHooks: { status: 'empty', content: '' },
      },
      stalled: true,
    })
    const pipeline = makePipeline(async (_input, callbacks, resume) => {
      expect(resume).toEqual(expect.objectContaining({
        resumeState: expect.objectContaining({
          alreadyComplete: ['storyFrame', 'volumeMap', 'roles', 'bookRules'],
        }),
      }))
      // storyFrame stays durable (skipFields) — padded bytes are not re-emitted.
      callbacks.onSectionComplete({ field: 'pendingHooks', content: output.pendingHooks })
      return output
    })
    registerWithBook('book-1', tmp, pipeline)

    const result = await handlers.get('pipeline:resume-architect')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
    })

    expect(result).toEqual({ draftIndex: 1 })
    const draft = bookBibleDraftStore.read(tmp, 1)
    expect(draft?.status).toBe('audited')
    expect(
      draft && 'storyFrame' in draft.architectOutput
        ? draft.architectOutput.storyFrame.trim()
        : undefined,
    ).toBe(output.storyFrame)
    expect(bookBibleDraftStore.readProgress(tmp, 1)).toBeNull()
    expect(pipeline.invokeFoundationReviewer).toHaveBeenCalled()
  })

  it('resume-architect: V1 alreadyComplete fields keep durable checkpoint under provider full-replay rewrites', async () => {
    // Resume started with storyFrame/volumeMap/roles/bookRules already complete.
    // Provider full-replays the whole draft and rewrites roles + storyFrame;
    // durable checkpoint bytes must win (immutable SSOT). pendingHooks is new
    // this resume and still fail-closed via onSectionComplete + compare.
    const output = completeOutput()
    const durableRoles = output.roles
    const durableStoryFrame = output.storyFrame
    const rewritten = {
      ...output,
      storyFrame: 'Frame rewritten by provider full-replay',
      roles: 'Roles rewritten by provider full-replay',
      rawResponse: 'provider-raw-full-replay-with-tweaked-roles',
    }
    expect(rewritten.roles).not.toBe(durableRoles)
    expect(rewritten.storyFrame).not.toBe(durableStoryFrame)

    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: {
        ...output,
        pendingHooks: '',
      },
      auditReport: null,
      status: 'generating',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    bookBibleDraftStore.createProgress(tmp, 1, 'run-old')
    bookBibleDraftStore.updateProgress(tmp, 1, {
      activeField: 'pendingHooks',
      rawPartial: '',
      trimmedPartial: '',
      sections: {
        storyFrame: {
          status: 'complete',
          content: durableStoryFrame,
          completedAt: '2026-06-14T00:00:00Z',
        },
        volumeMap: {
          status: 'complete',
          content: output.volumeMap,
          completedAt: '2026-06-14T00:00:01Z',
        },
        roles: {
          status: 'complete',
          content: durableRoles,
          completedAt: '2026-06-14T00:00:02Z',
        },
        bookRules: {
          status: 'complete',
          content: output.bookRules,
          completedAt: '2026-06-14T00:00:03Z',
        },
        pendingHooks: { status: 'empty', content: '' },
      },
      stalled: true,
    })
    const pipeline = makePipeline(async (_input, callbacks, resume) => {
      expect(resume).toEqual(expect.objectContaining({
        resumeState: expect.objectContaining({
          alreadyComplete: ['storyFrame', 'volumeMap', 'roles', 'bookRules'],
        }),
      }))
      callbacks.onSectionComplete({ field: 'pendingHooks', content: output.pendingHooks })
      return rewritten
    })
    registerWithBook('book-1', tmp, pipeline)

    const result = await handlers.get('pipeline:resume-architect')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
    })

    expect(result).toEqual({ draftIndex: 1 })
    const draft = bookBibleDraftStore.read(tmp, 1)
    expect(draft?.status).toBe('audited')
    expect(bookBibleDraftStore.readProgress(tmp, 1)).toBeNull()
    expect(pipeline.invokeFoundationReviewer).toHaveBeenCalled()
    expect(
      draft && 'roles' in draft.architectOutput
        ? draft.architectOutput.roles
        : undefined,
    ).toBe(durableRoles)
    expect(
      draft && 'storyFrame' in draft.architectOutput
        ? draft.architectOutput.storyFrame
        : undefined,
    ).toBe(durableStoryFrame)
    // rawResponse may keep provider forensics
    expect(
      draft && 'rawResponse' in draft.architectOutput
        ? draft.architectOutput.rawResponse
        : draft?.rawResponse,
    ).toBe('provider-raw-full-replay-with-tweaked-roles')
  })

  it('fresh stream-architect still fail-closes when durable storyFrame disagrees with final return', async () => {
    // Immutable overlay is resume-only; fresh cycle keeps assert fail-closed.
    const output = completeOutput()
    const pipeline = makePipeline(async (_input, callbacks) => {
      callbacks.onSectionComplete({ field: 'storyFrame', content: output.storyFrame })
      callbacks.onSectionComplete({ field: 'volumeMap', content: output.volumeMap })
      callbacks.onSectionComplete({ field: 'roles', content: output.roles })
      callbacks.onSectionComplete({ field: 'bookRules', content: output.bookRules })
      callbacks.onSectionComplete({ field: 'pendingHooks', content: output.pendingHooks })
      return { ...output, storyFrame: 'Frame rewritten after checkpoint' }
    })
    registerWithBook('book-1', tmp, pipeline)

    await expect(
      handlers.get('pipeline:stream-architect-cycle')!(null, {
        bookId: 'book-1',
      }),
    ).rejects.toThrow(/checkpoints disagree/)

    expect(pipeline.invokeFoundationReviewer).not.toHaveBeenCalled()
  })

  it('resume-architect: field completed this resume still fail-closes when callback ≠ returned', async () => {
    // Immutable prefix (storyFrame) + this-resume field (volumeMap): callback
    // writes one volumeMap checkpoint, provider returns a different body.
    // Overlay must NOT relax the newly completed field — assert stalls.
    const output = completeOutput()
    const checkpointVolume = output.volumeMap
    const returnedVolume = serializeVolumeMapDocument({
      volumes: Array.from({ length: 5 }, (_, index) => ({
        id: `V${String(index + 1).padStart(3, '0')}`,
        title: `改写卷 ${index + 1}`,
        theme: `改写主题 ${index + 1}`,
        emotionalArc: `弧 ${index + 1}`,
        objective: `目标 ${index + 1}`,
        keyResults: [1, 2, 3].map((item) => `KR ${index + 1}-${item}`),
        bridgePromise: `桥 ${index + 1}`,
        irreversibleEvent: `不可逆 ${index + 1}`,
      })),
      pacingPrinciples: [1, 2, 3, 4, 5, 6].map((item) => `节奏改 ${item}`),
    })
    expect(returnedVolume).not.toBe(checkpointVolume)

    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: {
        ...output,
        volumeMap: '',
        roles: '',
        bookRules: '',
        pendingHooks: '',
      },
      auditReport: null,
      status: 'generating',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    bookBibleDraftStore.createProgress(tmp, 1, 'run-old')
    bookBibleDraftStore.updateProgress(tmp, 1, {
      activeField: 'volumeMap',
      rawPartial: '',
      trimmedPartial: '',
      sections: {
        storyFrame: {
          status: 'complete',
          content: output.storyFrame,
          completedAt: '2026-06-14T00:00:00Z',
        },
        volumeMap: { status: 'empty', content: '' },
        roles: { status: 'empty', content: '' },
        bookRules: { status: 'empty', content: '' },
        pendingHooks: { status: 'empty', content: '' },
      },
      stalled: true,
    })
    const pipeline = makePipeline(async (_input, callbacks, resume) => {
      expect(resume).toEqual(expect.objectContaining({
        resumeState: expect.objectContaining({
          alreadyComplete: ['storyFrame'],
        }),
      }))
      callbacks.onSectionComplete({ field: 'volumeMap', content: checkpointVolume })
      callbacks.onSectionComplete({ field: 'roles', content: output.roles })
      callbacks.onSectionComplete({ field: 'bookRules', content: output.bookRules })
      callbacks.onSectionComplete({ field: 'pendingHooks', content: output.pendingHooks })
      return {
        ...output,
        volumeMap: returnedVolume,
      }
    })
    registerWithBook('book-1', tmp, pipeline)

    await expect(
      handlers.get('pipeline:resume-architect')!(null, {
        bookId: 'book-1',
        draftIndex: 1,
      }),
    ).rejects.toThrow(/checkpoints disagree/)

    expect(bookBibleDraftStore.readProgress(tmp, 1)).toEqual(expect.objectContaining({
      stalled: true,
    }))
    expect(bookBibleDraftStore.read(tmp, 1)).toEqual(expect.objectContaining({
      status: 'generating',
      stalled: true,
    }))
    expect(pipeline.invokeFoundationReviewer).not.toHaveBeenCalled()
  })

  it('resume-architect builds explicit resume input and completes the draft', async () => {
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: completeOutput(),
      auditReport: null,
      status: 'generating',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    bookBibleDraftStore.createProgress(tmp, 1, 'run-old')
    bookBibleDraftStore.updateProgress(tmp, 1, {
      activeField: 'volumeMap',
      rawPartial: 'Map paragraph one.\n\nMap paragraph two unfinished',
      trimmedPartial: 'Map paragraph one.',
      sections: {
        storyFrame: { status: 'complete', content: 'Frame', completedAt: '2026-06-14T00:00:00Z' },
        volumeMap: { status: 'partial', content: 'Map paragraph one.\n\nMap paragraph two unfinished' },
        roles: { status: 'empty', content: '' },
        bookRules: { status: 'empty', content: '' },
        pendingHooks: { status: 'empty', content: '' },
      },
      stalled: true,
    })
    const pipeline = makePipeline(async (_input, callbacks) => {
      const output = completeOutput()
      callbacks.onSectionComplete({ field: 'volumeMap', content: output.volumeMap })
      callbacks.onSectionComplete({ field: 'roles', content: 'Roles' })
      callbacks.onSectionComplete({ field: 'bookRules', content: 'Rules' })
      callbacks.onSectionComplete({ field: 'pendingHooks', content: output.pendingHooks })
      return {
        storyFrame: 'Frame',
        volumeMap: output.volumeMap,
        roles: 'Roles',
        bookRules: 'Rules',
        pendingHooks: output.pendingHooks,
        rawResponse: 'raw',
      }
    })
    const foundationContract = makeFoundationContract()
    registerWithBook('book-1', tmp, pipeline, undefined, foundationContract)

    const result = await handlers.get('pipeline:resume-architect')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
    })

    expect(result).toEqual({ draftIndex: 1 })
    expect(pipeline.streamArchitect).toHaveBeenCalledWith(
      expect.objectContaining({ foundationContract }),
      expect.anything(),
      {
        prefill: expect.stringMatching(/=== SECTION: story_frame ===[\s\S]*Map paragraph one\./),
        resumeState: {
          alreadyComplete: ['storyFrame'],
          activeField: 'volumeMap',
          activeBuffer: 'Map paragraph one.',
        },
      },
      expect.any(AbortSignal),
    )
    expect(bookBibleDraftStore.read(tmp, 1)?.status).toBe('audited')
    expect(bookBibleDraftStore.readProgress(tmp, 1)).toBeNull()
  })

  it('marks a resumed draft stalled on an ordinary non-abort streaming error', async () => {
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: completeOutput(),
      auditReport: null,
      status: 'generating',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    bookBibleDraftStore.createProgress(tmp, 1, 'run-old')
    bookBibleDraftStore.updateProgress(tmp, 1, {
      activeField: 'volumeMap',
      rawPartial: 'Map paragraph unfinished',
      trimmedPartial: '',
      sections: {
        storyFrame: {
          status: 'complete',
          content: 'Frame',
          completedAt: '2026-06-14T00:00:00Z',
        },
        volumeMap: { status: 'partial', content: 'Map paragraph unfinished' },
        roles: { status: 'empty', content: '' },
        bookRules: { status: 'empty', content: '' },
        pendingHooks: { status: 'empty', content: '' },
      },
    })
    const pipeline = makePipeline(async () => {
      throw new Error('provider protocol failure')
    })
    registerWithBook('book-1', tmp, pipeline)

    await expect(handlers.get('pipeline:resume-architect')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
    })).rejects.toThrow(/provider protocol failure/)

    expect(bookBibleDraftStore.readProgress(tmp, 1)).toEqual(expect.objectContaining({
      stalled: true,
      rawPartial: 'Map paragraph unfinished',
    }))
    expect(bookBibleDraftStore.read(tmp, 1)).toEqual(expect.objectContaining({
      status: 'generating',
      stalled: true,
    }))
  })

  it('V2 resume drops half JSON and derives state from the canonical prefill', async () => {
    const output = completeV2Output()
    const emptyDraft: BookBibleDraftContentV2 = {
      schemaVersion: 2,
      story_frame: '',
      volume_map: '',
      codex_entries: [],
      pending_hooks: '',
    }
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: emptyDraft,
      auditReport: null,
      status: 'generating',
      createdAt: '2026-06-14T00:00:00.000Z',
      activeRevision: 3,
      revisions: [{
        version: 3,
        label: 'Resumable revision 3',
        content: emptyDraft,
        createdAt: '2026-06-14T00:00:00.000Z',
        source: 'architect',
      }],
    })
    bookBibleDraftStore.createProgress(tmp, 1, 'run-old', 2)
    bookBibleDraftStore.updateProgress(tmp, 1, {
      synopsisSubmission: synopsisSubmissionFor(output),
      activeField: 'codexEntries',
      rawPartial: '[{"id":"half"',
      trimmedPartial: '',
      sections: {
        storyFrame: {
          status: 'complete',
          content: output.storyFrame,
          completedAt: '2026-06-14T00:00:00Z',
        },
        volumeMap: {
          status: 'complete',
          content: output.volumeMap,
          completedAt: '2026-06-14T00:00:01Z',
        },
        codexEntries: { status: 'partial', content: '[{"id":"half"' },
        pendingHooks: { status: 'empty', content: '' },
      },
      stalled: true,
    })
    const pipeline = makePipeline(async (_input, callbacks, resume) => {
      // Old-format in-flight draft (sentinel text on disk, written by the
      // pre-tool path): complete sections ride through, the half-JSON partial
      // is dropped so the section is regenerated whole.
      expect(resume).toEqual({
        completedSections: {
          storyFrame: output.storyFrame,
          volumeMap: output.volumeMap,
        },
        synopsisSubmission: synopsisSubmissionFor(output),
      })
      expect(resume).not.toHaveProperty('prefill')
      expect(JSON.stringify(resume)).not.toContain('half')
      callbacks.onSectionComplete({
        field: 'codexEntries',
        content: JSON.stringify(output.codexEntries, null, 2),
      })
      callbacks.onSectionComplete({ field: 'pendingHooks', content: output.pendingHooks })
      return output
    }, async (input) => {
      expect((input as {
        workset: { sourceRevisionRefs: readonly string[] }
      }).workset.sourceRevisionRefs).toContain('draft:1:revision:3')
      return synopsisCandidateSetFor(
        synopsisSubmissionFor(output),
        (input as { workset: SynopsisWorkset }).workset,
      )
    })
    registerWithBook('book-1', tmp, pipeline, 2)

    await handlers.get('pipeline:resume-architect')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
    })

    expect(bookBibleDraftStore.read(tmp, 1)?.architectOutput).toEqual(output.draft)
    expect(bookBibleDraftStore.readProgress(tmp, 1)).toBeNull()
  })

  it('reuses a stalled V3 checkpoint only when its full Workset binding matches', async () => {
    const output = completeV2Output()
    const checkpoint = synopsisCandidateSetFor(
      synopsisSubmissionFor(output),
      worksetForOutput(output),
    )
    seedCompleteV2Progress(tmp, output, checkpoint)
    const pipeline = makePipeline(async (_input, _callbacks, resume) => {
      expect(resume).toEqual(expect.objectContaining({
        completedSections: expect.objectContaining({
          storyFrame: output.storyFrame,
          volumeMap: output.volumeMap,
        }),
        openingContract: output.openingContract,
      }))
      return output
    }, async () => {
      throw new Error('matching V3 checkpoint must not regenerate')
    })
    registerWithBook('book-1', tmp, pipeline, 2)

    await handlers.get('pipeline:resume-architect')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
    })

    expect(pipeline.generateSynopsis).not.toHaveBeenCalled()
    expect(bookBibleDraftStore.read(tmp, 1)).toEqual(expect.objectContaining({
      synopsisCandidates: checkpoint,
      architectOutput: expect.objectContaining({
        synopsis: checkpoint.candidates[0].text,
      }),
    }))
  })

  it('regenerates when a stalled V3 checkpoint binding differs from the freshly compiled Workset', async () => {
    const output = completeV2Output()
    const staleCheckpoint = {
      ...synopsisCandidateSetFor(synopsisSubmissionFor(output), worksetForOutput(output)),
      worksetBinding: {
        ...synopsisWorksetBinding(worksetForOutput(output)),
        sourceRevisionRefs: ['book:stale', 'draft:1:revision:1'],
      },
    }
    seedCompleteV2Progress(tmp, output, staleCheckpoint)
    const pipeline = makePipeline(async () => output, async (input) => {
      const typed = input as { outputSchemaVersion: number; workset: SynopsisWorkset }
      expect(typed.outputSchemaVersion).toBe(3)
      return synopsisCandidateSetFor(synopsisSubmissionFor(output), typed.workset)
    })
    registerWithBook('book-1', tmp, pipeline, 2)

    await handlers.get('pipeline:resume-architect')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
    })

    expect(pipeline.generateSynopsis).toHaveBeenCalledTimes(1)
    const persisted = bookBibleDraftStore.read(tmp, 1)?.synopsisCandidates
    expect(persisted?.schemaVersion).toBe(3)
    if (persisted?.schemaVersion !== 3) throw new Error('expected V3 checkpoint')
    expect(persisted.worksetBinding.sourceRevisionRefs).not.toContain('book:stale')
  })

  it('reads but regenerates a stalled V2 checkpoint instead of treating it as V3-grounded', async () => {
    const output = completeV2Output()
    seedCompleteV2Progress(
      tmp,
      output,
      synopsisCandidateSetV2For(synopsisSubmissionFor(output)),
    )
    const pipeline = makePipeline(async () => output, async (input) => {
      const typed = input as { outputSchemaVersion: number; workset: SynopsisWorkset }
      expect(typed.outputSchemaVersion).toBe(3)
      return synopsisCandidateSetFor(synopsisSubmissionFor(output), typed.workset)
    })
    registerWithBook('book-1', tmp, pipeline, 2)

    await handlers.get('pipeline:resume-architect')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
    })

    expect(pipeline.generateSynopsis).toHaveBeenCalledTimes(1)
    expect(bookBibleDraftStore.read(tmp, 1)?.synopsisCandidates?.schemaVersion).toBe(3)
  })

  it('blocks a bare-title resume Workset before calling the Synopsis provider', async () => {
    const output = completeV2Output()
    const openingContract = {
      ...output.openingContract,
      promises: output.openingContract.promises.map((promise) =>
        promise.kind === 'title-explanation'
          ? { ...promise, claim: '   ' }
          : promise,
      ),
    }
    const invalidOutput: ArchitectOutputV2 = {
      ...output,
      openingContract,
      draft: { ...output.draft, opening_contract: openingContract },
    }
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: invalidOutput.draft,
      auditReport: null,
      status: 'generating',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    bookBibleDraftStore.createProgress(tmp, 1, 'run-old', 2)
    bookBibleDraftStore.updateProgress(tmp, 1, {
      openingContract,
      sections: {
        storyFrame: {
          status: 'complete', content: output.storyFrame,
          completedAt: '2026-06-14T00:00:00Z',
        },
        volumeMap: {
          status: 'complete', content: output.volumeMap,
          completedAt: '2026-06-14T00:00:01Z',
        },
        codexEntries: {
          status: 'complete', content: JSON.stringify(output.codexEntries, null, 2),
          completedAt: '2026-06-14T00:00:02Z',
        },
        pendingHooks: {
          status: 'complete', content: output.pendingHooks,
          completedAt: '2026-06-14T00:00:03Z',
        },
      },
      stalled: true,
    })
    const pipeline = makePipeline(async () => invalidOutput)
    registerWithBook('book-1', tmp, pipeline, 2)

    await handlers.get('pipeline:resume-architect')!(null, {
      bookId: 'book-1', draftIndex: 1,
    })

    expect(pipeline.generateSynopsis).not.toHaveBeenCalled()
    expect(pipeline.streamArchitect).toHaveBeenCalledTimes(1)
    expect(pipeline.invokeFoundationReviewer).toHaveBeenCalledTimes(1)
    expect(bookBibleDraftStore.read(tmp, 1)).toEqual(expect.objectContaining({
      status: 'audited',
      synopsisGeneration: {
        status: 'error',
        message: '简介生成失败，设定稿已保留。请重试。',
      },
    }))
  })

  /**
   * Plan C Task 5 — the tool path's desktop wiring. The pipeline is faked, so
   * these pin the checkpoint -> progress.json contract, not the agent itself.
   */
  describe('tool-path progress wiring', () => {
    function toolPathPipeline(output: ArchitectOutputV2) {
      return makePipeline(async (_input, callbacks) => {
        // story_frame streams field by field: readable accumulation, never a
        // canonical encode (a half-built document cannot be encoded at all).
        let buffer = ''
        for (const [field, value] of [
          ['theme', '选择与代价'],
          ['tone', '克制而紧张'],
        ] as const) {
          buffer += `${field}: ${value}\n`
          callbacks.onSemanticCheckpoint?.({
            field: 'storyFrame',
            target: { section: 'story_frame', cardId: 'theme_tone', field: 'theme' },
            value,
            sectionBuffer: buffer,
          })
          callbacks.onPartialUpdate('storyFrame', buffer, { force: true })
        }
        callbacks.onSectionComplete({
          field: 'storyFrame',
          content: output.storyFrame,
          synopsisSubmission: synopsisSubmissionFor(output),
        })
        callbacks.onSectionComplete({ field: 'volumeMap', content: output.volumeMap })
        callbacks.onSectionComplete({
          field: 'codexEntries',
          content: JSON.stringify(output.codexEntries, null, 2),
        })
        callbacks.onSectionComplete({ field: 'pendingHooks', content: output.pendingHooks })
        return output
      })
    }

    it('lands four complete sections with no active field and an empty trimmedPartial', async () => {
      const output = completeV2Output()
      const pipeline = toolPathPipeline(output)
      registerWithBook('book-1', tmp, pipeline, 2)

      const patches: Array<Record<string, unknown>> = []
      const originalUpdate = bookBibleDraftStore.updateProgress.bind(bookBibleDraftStore)
      const spy = vi
        .spyOn(bookBibleDraftStore, 'updateProgress')
        .mockImplementation((root, index, patch) => {
          patches.push(patch as Record<string, unknown>)
          return originalUpdate(root, index, patch)
        })

      await handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' })
      spy.mockRestore()

      // trimmedPartial has no reader on the tool path; every write must pin it
      // to '' rather than leave a prefix nobody validates. Checking only the
      // final patch would pass even if the partial writes kept computing one.
      const partialWrites = patches.filter((patch) => patch['activeField'] === 'storyFrame')
      expect(partialWrites.length).toBeGreaterThan(0)
      for (const patch of partialWrites) {
        expect(patch['trimmedPartial']).toBe('')
      }
      expect(patches.at(-1)).toEqual(expect.objectContaining({
        activeField: null,
        trimmedPartial: '',
      }))
      expect(bookBibleDraftStore.read(tmp, 1)?.architectOutput).toEqual(output.draft)
    })

    it('broadcasts mid-section progress so the viewer can grow field by field', async () => {
      // Before this, partial/semantic checkpoints only hit progress.json and the
      // renderer had no event to re-read on — content could only appear one whole
      // section at a time.
      const output = completeV2Output()
      registerWithBook('book-1', tmp, toolPathPipeline(output), 2)

      await handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' })

      const progressEvents = fakeBroadcast.mock.calls.filter(
        (call) => call[1] === 'event:bookbible-section-progress',
      )
      expect(progressEvents.length).toBeGreaterThan(0)
      const payloads = progressEvents.map((call) => call[2] as {
        bookId: string
        index: number
        field: string
        buffer: string
        target?: { field: string }
      })
      expect(payloads.every((p) => p.bookId === 'book-1' && p.index === 1)).toBe(true)
      expect(payloads.every((p) => p.field === 'storyFrame')).toBe(true)
      // Semantic checkpoints carry their target and are not throttled, so the
      // buffer must be observably growing across events.
      expect(payloads.some((p) => p.target?.field === 'theme')).toBe(true)
      expect(payloads.at(-1)!.buffer.length).toBeGreaterThan(payloads[0]!.buffer.length)
      // Progress always precedes the completed event for the same field.
      const order = fakeBroadcast.mock.calls
        .filter((call) =>
          call[1] === 'event:bookbible-section-progress'
          || call[1] === 'event:bookbible-section-completed')
        .map((call) => call[1])
      expect(order[0]).toBe('event:bookbible-section-progress')
      expect(order).toContain('event:bookbible-section-completed')
    })

    it('keeps completed sections resumable when the run dies mid-way', async () => {
      const output = completeV2Output()
      const pipeline = makePipeline(async (_input, callbacks) => {
        callbacks.onSectionComplete({
          field: 'storyFrame',
          content: output.storyFrame,
          synopsisSubmission: synopsisSubmissionFor(output),
        })
        throw new Error('provider exploded')
      })
      registerWithBook('book-1', tmp, pipeline, 2)

      await expect(
        handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' }),
      ).rejects.toThrow(/provider exploded/)

      const progress = bookBibleDraftStore.readProgress(tmp, 1)
      expect(progress).toEqual(expect.objectContaining({ stalled: true }))
      expect(progress?.sections.storyFrame).toEqual(
        expect.objectContaining({ status: 'complete', content: output.storyFrame }),
      )
    })

    it('produces a draft the format gate accepts with zero repairs', async () => {
      // The only automated check that the serializers agree with the codecs:
      // any disagreement shows up here as a repair record.
      const output = completeV2Output()
      registerWithBook('book-1', tmp, toolPathPipeline(output), 2)

      await handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' })

      const stored = bookBibleDraftStore.read(tmp, 1)?.architectOutput
      const gated = gateArchitectBookBible(stored!)
      expect(gated.status).toBe('valid')
      expect(gated.content).toEqual(stored)
      const repaired = Object.values(gated.formatReport).filter(
        (entry) => typeof entry === 'object' && entry !== null && 'originalSource' in entry,
      )
      expect(repaired).toEqual([])
    })

    it('names the enabled tool-capable models when the model cannot call tools', async () => {
      const pipeline = makePipeline(async () => {
        // writing-agents cannot see the provider store, so it throws with an
        // empty candidate list and desktop fills it in.
        throw new ArchitectToolsUnsupportedError('some-text-api', [])
      })
      vi.mocked(providerStore.listWithKeys).mockReturnValue([
        {
          id: 'p1',
          label: 'Anthropic',
          kind: 'custom',
          baseURL: 'https://api.anthropic.com',
          apiKeySource: 'manual',
          apiKey: 'k',
          models: [
            { slug: 'claude-opus-4-6', name: 'Opus', enabled: true },
            { slug: 'disabled-model', name: 'Off', enabled: false },
          ],
          temperature: 0.7,
          isEnabled: true,
        },
        {
          id: 'p2',
          label: 'Disabled Provider',
          kind: 'custom',
          baseURL: 'https://example.invalid',
          apiKeySource: 'manual',
          apiKey: 'k',
          models: [{ slug: 'never-listed', name: 'Nope', enabled: true }],
          temperature: 0.7,
          isEnabled: false,
        },
      ] as never)
      registerWithBook('book-1', tmp, pipeline, 2)

      const error = await Promise.resolve(
        handlers.get('pipeline:stream-architect-cycle')!(null, { bookId: 'book-1' }),
      ).catch((e: unknown) => e)

      expect(error).toBeInstanceOf(ArchitectToolsUnsupportedError)
      const message = (error as Error).message
      expect(message).toContain('some-text-api')
      expect(message).toContain('claude-opus-4-6')
      expect(message).not.toContain('disabled-model')
      expect(message).not.toContain('never-listed')
    })
  })

  it('discard-generating-draft removes draft + sidecar and broadcasts deletion', async () => {
    bookBibleDraftStore.write(tmp, {
      index: 1,
      architectOutput: completeOutput(),
      auditReport: null,
      status: 'generating',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    bookBibleDraftStore.createProgress(tmp, 1, 'run-old')
    const pipeline = makePipeline()
    registerWithBook('book-1', tmp, pipeline)

    await handlers.get('pipeline:discard-generating-draft')!(null, {
      bookId: 'book-1',
      draftIndex: 1,
    })

    expect(bookBibleDraftStore.read(tmp, 1)).toBeNull()
    expect(bookBibleDraftStore.readProgress(tmp, 1)).toBeNull()
    expect(fakeBroadcast).toHaveBeenCalledWith(null, 'event:bookbible-draft-deleted', {
      bookId: 'book-1',
      index: 1,
    })
  })
})
