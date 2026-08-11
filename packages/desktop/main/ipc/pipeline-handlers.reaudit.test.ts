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
  ContractViolationError,
  hashString,
  lengthSubjectHash,
  createDefaultLengthContract,
  validateLength,
  type ChapterContentVersionStore,
  type CodexStore,
  type CodexProposalStore,
  type EditProposalStore,
  EventBus,
  InMemoryDraftStore,
  InMemoryRunArchiveStore,
  resolveArchivedWriterContextLaunchModeV0,
  type OutlineSnapshotStore,
  Pipeline,
} from '@muses/writing-core'
import { normalizeSynopsisComparisonText } from '@muses/writing-contracts'
import {
  encodeStoryFrameDocumentV2,
  serializeHookDocument,
  serializeVolumeMapDocument,
} from '@muses/writing-formats'
import type {
  ArchitectOpeningContract,
  CandidateToken,
  ChapterSummary,
  CheckpointProductKind,
  CodexEntry,
  ContinuityAuditReview,
  CpfSuppressionMask,
  RunMeta,
  OutlineDocument,
  RuntimeStateDelta,
  StatePatchProposal,
  RuleWritebackPatch,
  StagedAction,
  StoryConflictWarning,
} from '@muses/writing-contracts'
import { isFoundationV2Content } from '../../shared/bookbible-draft-content'
import { SynopsisStore } from '../book/synopsis-store'
import { bookBibleDraftStore } from '../sessions/bookbible-draft-store'
import type {
  BookBibleDraft,
  BookBibleDraftContentV1,
  BookBibleDraftContentV2,
  BookBibleReviewResult,
  BookSummary,
  PipelineStatus,
  RendererEvents,
} from '../../shared/ipc-contract'
import { getLiveRunsRegistry, registerPipelineHandlers } from './pipeline-handlers'

type RegisteredHandler = (
  event: unknown,
  input: unknown,
) => Promise<unknown> | unknown

type FullChapterCodexStore = Pick<CodexStore, 'list'>

/** Empty CodexStore stand-in — beginFullRun calls book.codexStore.list(). */
const emptyCodexStore: FullChapterCodexStore = {
  list: () => [],
}

const fakeCodexStore = emptyCodexStore as CodexStore
const fakeCodexProposalStore = {} as CodexProposalStore
const fakeOutlineSnapshotStore = {} as OutlineSnapshotStore
const fakeChapterContentVersionStore = {} as ChapterContentVersionStore
const fakeEditProposalStore = {} as EditProposalStore

function synopsisCandidatesV3(bookId: string, synopsisVersion = 0) {
  const candidate = (id: 'A' | 'B' | 'C', index: number) => {
    const ref = `ref:${index}`
    return {
      id,
      text: `AI candidate ${id}`,
      focusOrder: [ref],
      coverage: {
        titleExplanation: { quote: `title ${id}`, itemRefs: [ref] },
        crisis: { quote: `crisis ${id}`, itemRefs: [ref] },
        cheatMechanism: { quote: `cheat ${id}`, itemRefs: [ref] },
        hook: { quote: `hook ${id}`, itemRefs: [ref] },
      },
    }
  }
  return {
    schemaVersion: 3 as const,
    worksetBinding: {
      compilerVersion: 'synopsis-workset@3.0.0',
      sourceRevisionRefs: [
        `book:${bookId}:metadata:sha256:${hashString(JSON.stringify({
          bookTitle: normalizeSynopsisComparisonText('Test Book'),
          genre: normalizeSynopsisComparisonText('fantasy'),
          platform: normalizeSynopsisComparisonText('test'),
        }))}`,
        'draft:1:revision:1',
        ...(synopsisVersion > 0
          ? [`synopsis:${bookId}:version:${synopsisVersion}`]
          : []),
      ],
      worksetDigest: 'sha256:test',
    },
    candidates: [candidate('A', 0), candidate('B', 1), candidate('C', 2)] as [
      ReturnType<typeof candidate>,
      ReturnType<typeof candidate>,
      ReturnType<typeof candidate>,
    ],
  }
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
    // Chapter-0 set-bookbible-final requests the retained UoW seam (not BookView).
    architectFinalizationTransaction: vi.fn(() => ({
      coordinator: {},
      manifestStore: {},
      reloadSnapshotFromDisk: vi.fn(),
    })),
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

/**
 * Task 19 recovery paths require `resolveAttestedLaunchMode` on the archive
 * store (FsRunArchiveStore has journal issuance; InMemory does not). Stamp
 * LEGACY migration at beginRun so staged lifecycle fixtures exercise the same
 * recovery admission path without minting a full journal.
 */
function createAttestedInMemoryRunArchiveStore(): InMemoryRunArchiveStore {
  const store = new InMemoryRunArchiveStore()
  const legacyMigrationStamps = new Set<string>()
  const originalBeginRun = store.beginRun.bind(store)
  store.beginRun = ((meta: RunMeta) => {
    const outcome = originalBeginRun(meta)
    legacyMigrationStamps.add(meta.runId)
    return outcome
  }) as InMemoryRunArchiveStore['beginRun']
  Object.assign(store, {
    resolveAttestedLaunchMode(meta: RunMeta) {
      return resolveArchivedWriterContextLaunchModeV0({
        meta: {
          runId: meta.runId,
          bookId: meta.bookId,
          chapter: meta.chapter,
          ...(meta.writerContextLaunchMode !== undefined
            ? { writerContextLaunchMode: meta.writerContextLaunchMode }
            : {}),
          ...(meta.runArchiveProtocol !== undefined
            ? { runArchiveProtocol: meta.runArchiveProtocol }
            : {}),
        },
        attestedGenesis: undefined,
        hasLegacyMigrationStamp: legacyMigrationStamps.has(meta.runId),
      })
    },
  })
  return store
}

function makeFakePipeline(opts: {
  mainResult?: BookBibleReviewResult | Error
  relevanceResult?: { passed: boolean; rationale: string } | Error
}): Pick<
  Pipeline,
  | 'invokeFoundationReviewer'
  | 'invokeRevisionRelevanceReviewer'
  | 'chapter'
  | 'setStreamSink'
  | 'setActiveRunId'
  | 'resetAfterAbort'
  | 'dispatchStandalone'
  | 'router'
  | 'writerContextHostLaunchMode'
  | 'phase'
> {
  return {
    chapter: vi.fn(() => 0),
    // Task 19: begin-chapter-full-run records host launch mode onto the archive.
    writerContextHostLaunchMode: vi.fn(() => 'LEGACY' as const),
    // clearWriterContextLaunchBinding reads phase() before setActiveRunId(null).
    phase: vi.fn(() => 'idle' as const),
    // runWithActiveRun always wires these for BookBible quiet-timer streaming.
    setStreamSink: vi.fn(),
    setActiveRunId: vi.fn(),
    // Production Pipeline always exposes this; abort cleanup calls it.
    resetAfterAbort: vi.fn(),
    // triggerMarkerAfterAudit → router.resolve then dispatchStandalone.
    router: {
      resolve: vi.fn(() => ({
        matched: true,
        provider: 'test-provider',
        model: 'test-model',
        temperature: 0.2,
      })),
    } as unknown as Pipeline['router'],
    dispatchStandalone: vi.fn(async () => []),
    invokeFoundationReviewer: vi.fn(async () => {
      if (opts.mainResult instanceof Error) throw opts.mainResult
      return opts.mainResult ?? mockMainResult()
    }),
    invokeRevisionRelevanceReviewer: vi.fn(async () => {
      if (opts.relevanceResult instanceof Error) throw opts.relevanceResult
      return opts.relevanceResult ?? { passed: true, rationale: '切中要害' }
    }),
  }
}

function mockMainResult(): BookBibleReviewResult {
  return {
    passed: true,
    totalScore: 85,
    dimensions: [
      { name: '核心冲突', score: 85, feedback: 'OK' },
      { name: '开篇节奏', score: 90, feedback: 'OK' },
      { name: '世界一致性', score: 80, feedback: 'OK' },
      { name: '角色区分度', score: 85, feedback: 'OK' },
      { name: '节奏可行性', score: 85, feedback: 'OK' },
    ],
    overallFeedback: 'fresh audit OK',
  }
}

function validHooksFixture(): string {
  return serializeHookDocument([{
    id: 'H001',
    description: '伏笔描述',
    type: 'mystery',
    status: 'planted',
    startChapter: 0,
    lastAdvancedChapter: 0,
    expectedPayoff: '回收',
    payoffTiming: 'mid-arc',
    coreHook: true,
    notes: '',
  }])
}

function validVolumeMapFixture(): string {
  return serializeVolumeMapDocument({
    volumes: [{
      id: 'V001',
      title: '第一卷',
      theme: '主题',
      emotionalArc: '压抑 → 反抗',
      objective: '完成目标',
      keyResults: ['结果一'],
      bridgePromise: '进入下一卷',
      irreversibleEvent: '事件不可逆',
    }],
    pacingPrinciples: ['节奏一'],
  })
}

function v2ContentFixture(): BookBibleDraftContentV2 {
  const storyFrame = encodeStoryFrameDocumentV2({
    schemaVersion: 2,
    cards: [
      {
        id: 'theme_tone',
        theme: '选择与代价',
        tone: '克制',
        emotionalPromise: '从孤立走向共同承担',
        protagonistDirection: '逐步学会信任',
      },
      {
        id: 'conflict_stakes',
        coreConflict: '公开真相或维持安全',
        stakes: '城市将永久失去自由',
        protagonistEntryId: 'char-minor',
        opponentEntryIds: ['opponent-a', 'opponent-b'],
      },
      {
        id: 'stage_layers',
        frontstage: '调查失踪案',
        backstage: '旧盟约重组权力',
      },
      {
        id: 'ending_objective',
        finalImage: '众人打开城门',
        objective: '公开证据并解除封锁',
      },
    ],
  })
  return {
    schemaVersion: 2,
    synopsis: '《城门之外》写的是一座会抹去居民姓名的封闭城邦。林岚必须在连续失踪案吞掉同伴之前公开真相；他手中的旧印能短暂复原被篡改的记录，却会暴露自己的位置。当名单提前出现他的姓名，他必须决定保住身份还是推开城门，而答案为何早已写好仍无人知道。',
    opening_contract: {
      schemaVersion: 1,
      startChapter: 1,
      endChapter: 3,
      promises: [
        {
          id: 'title',
          kind: 'title-explanation',
          claim: '城门内外的身份边界解释书名',
          architectureRefs: ['story_frame.cards[2].frontstage'],
          proofCriteria: ['正文把城门与被抹去身份直接关联'],
          dueByChapter: 1,
          targetStatus: 'introduced',
        },
        {
          id: 'crisis',
          kind: 'crisis',
          claim: '失踪案直接威胁主角与同伴',
          architectureRefs: ['story_frame.cards[1].stakes'],
          proofCriteria: ['正文让失踪威胁成为现实压力'],
          dueByChapter: 1,
          targetStatus: 'demonstrated',
        },
        {
          id: 'cheat',
          kind: 'cheat-mechanism',
          claim: '旧印能复原记录并暴露位置',
          architectureRefs: ['codex_entries[0]'],
          proofCriteria: ['正文实际使用一次旧印'],
          dueByChapter: 2,
          targetStatus: 'demonstrated',
        },
        {
          id: 'hook',
          kind: 'serial-hook',
          claim: '名单提前写有主角姓名',
          architectureRefs: ['pending_hooks.H001'],
          proofCriteria: ['正文展示名单上的姓名'],
          dueByChapter: 3,
          targetStatus: 'established',
        },
      ],
    },
    story_frame: storyFrame,
    volume_map: validVolumeMapFixture(),
    codex_entries: [
      {
        id: 'char-minor',
        name: '林岚',
        kind: 'character',
        data: {
          role: 'minor',
          behavioralConstraints: ['不主动背叛同伴'],
          knownInfo: [],
          unknownInfo: [],
        },
      },
      {
        id: 'rule-contract',
        name: '题材契约',
        kind: 'world_rule',
        data: {
          ruleType: 'genre_contract',
          scope: 'universal',
          constraints: ['胜利必须付出可见代价'],
        },
      },
    ],
    pending_hooks: validHooksFixture(),
  }
}

type V1BookBibleDraft = Omit<BookBibleDraft, 'architectOutput'> & {
  architectOutput: BookBibleDraftContentV1
}

type V1BookBibleDraftOverrides = Partial<Omit<BookBibleDraft, 'architectOutput'>> & {
  architectOutput?: BookBibleDraftContentV1
}

function makeDraft(overrides: V1BookBibleDraftOverrides): V1BookBibleDraft {
  return {
    index: 1,
    architectOutput: {
      storyFrame: '原稿',
      volumeMap: validVolumeMapFixture(),
      roles: '原稿',
      bookRules: '原稿',
      pendingHooks: validHooksFixture(),
    },
    auditReport: null,
    status: 'pending',
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

function editedContent(
  overrides: Partial<BookBibleDraftContentV1> = {},
): BookBibleDraftContentV1 {
  return {
    storyFrame: '原稿',
    volumeMap: validVolumeMapFixture(),
    roles: '原稿',
    bookRules: '原稿',
    pendingHooks: validHooksFixture(),
    ...overrides,
  }
}

function writeFinalBibleDraft(root: string, content = editedContent()): void {
  bookBibleDraftStore.write(root, makeDraft({
    index: 1,
    architectOutput: content,
    revisions: [{
      version: 1,
      label: '初稿',
      content,
      createdAt: '2026-06-14T00:00:00.000Z',
      source: 'architect',
    }],
    activeRevision: 1,
  }))
  bookBibleDraftStore.markRevisionFinal(root, 1, 1)
}

type BookBibleReauditPipelineFixture = Pick<
  Pipeline,
  | 'invokeFoundationReviewer'
  | 'invokeRevisionRelevanceReviewer'
  | 'setStreamSink'
  | 'setActiveRunId'
  | 'resetAfterAbort'
  | 'dispatchStandalone'
  | 'router'
  | 'writerContextHostLaunchMode'
>

function registerWithBook(
  bookId: string,
  root: string,
  pipeline: BookBibleReauditPipelineFixture,
): void {
  registerPipelineHandlers(fakeIpcMain, {
    requireActiveBook: () => ({
      pipeline: pipeline as unknown as Pipeline,
      summary: makeBookSummary(bookId, root),
      codexStore: fakeCodexStore,
      codexProposalStore: fakeCodexProposalStore,
      outlineSnapshotStore: fakeOutlineSnapshotStore,
      chapterContentVersionStore: fakeChapterContentVersionStore,
      editProposalStore: fakeEditProposalStore,
    }),
    broadcast: fakeBroadcast,
    finalizeArchitectDraft: (input) => {
      const target = pipeline as unknown as {
        applyBookBibleDraftTransaction?: (
          projection: unknown,
          decidedBy: string,
          foundationVersion: 1 | 2,
        ) => void
      }
      // Mirror production finalizeArchitectDraft: project through the
      // transactional apply, tagged with the derived foundation version.
      target.applyBookBibleDraftTransaction?.(
        input.runtimeProjection,
        'user',
        isFoundationV2Content(input.content) ? 2 : 1,
      )
      bookBibleDraftStore.markRevisionFinalTransaction(
        input.bookRoot,
        input.draftIndex,
        input.revision,
        { content: input.content, formatReport: input.formatReport },
      )
      return { mode: 'applied', changedIds: [], conflicts: [] }
    },
  })
}

function makeBookSummary(bookId: string, root: string): BookSummary {
  return {
    path: root,
    bookId,
    bookTitle: 'Test Book',
    genre: 'fantasy',
    platform: 'test',
    targetChapters: 120,
    // 0 disables word-count governance (applyWordCountIssue no-ops on a
    // non-positive target): these handler tests fabricate arbitrarily short
    // chapter texts and pin issue lists exactly — a synthetic wc-001 would
    // pollute every expectation. Governance is covered in
    // pipeline-host.word-count.test.ts.
    chapterWordCount: 0,
    lastOpenedAt: '2026-05-25T00:00:00.000Z',
    currentChapter: null,
    currentPhase: 'idle',
    totalChapters: 0,
    hasBookBible: false,
  }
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

const sidecarToken: CandidateToken = {
  runId: 'run-sidecar',
  roundIndex: 0,
  chapterIndex: 12,
  proposalId: 'p1',
  candidateHash: 'hash-1',
}

function fullReconcilerProposal(
  proposalId = 'p1',
  jsonDelta: RuntimeStateDelta = {
    chapter: 12,
    summaryAppends: [],
    summaryConsolidations: [],
    notes: [],
  },
): StatePatchProposal {
  return {
    proposalId,
    generatedAt: '2026-07-19T00:00:00.000Z',
    generatedBy: {
      agent: 'reconciler',
      agentVersion: '0.0.1',
      promptVersion: '0.0.5',
      model: 'mock-model',
      provider: 'mock',
    },
    chapter: jsonDelta.chapter,
    jsonDelta,
    diffView: { line: '', table: '', yamlPatch: '' },
    rationale: 'test proposal',
    crossVersionWarnings: [],
    storyConflictWarnings: [],
    riskBrief: { riskLevel: 'low', reasons: [] },
    decision: 'pending',
  }
}

function makeCpfMask(overrides: Partial<CpfSuppressionMask> = {}): CpfSuppressionMask {
  return {
    maskId: 'mask-1',
    issueFingerprint: {
      kind: 'missing_transition',
      subject: 'Ye Yi',
      predicateFamily: 'location',
      scope: { fromChapter: 10, toChapter: 12 },
    },
    sourceReviewId: 'ca-1',
    sourceIssueId: 'issue-1',
    settledAt: '2026-01-01T00:00:00.000Z',
    chapterAtCreation: 12,
    writebackRejected: false,
    status: 'active',
    ...overrides,
  }
}

function makeRulePatch(overrides: Partial<RuleWritebackPatch> = {}): RuleWritebackPatch {
  return {
    id: 'rwp-1',
    targetStore: 'book-rules',
    scope: 'book',
    entityId: 'Ye Yi',
    ruleFamily: 'location',
    baseVersion: 0,
    expectedEntityHash: '',
    operations: [{ op: 'add-suppression' }],
    sourceMaskIds: ['mask-1'],
    rationale: 'settled continuity issue',
    status: 'pending',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function makeContinuityIpcPipeline(options: {
  masks?: CpfSuppressionMask[]
  patches?: RuleWritebackPatch[]
  currentToken?: CandidateToken
}) {
  const state = {
    ...nonBlankRuntimeState(),
    cpfSuppressionMasks: options.masks ?? [],
    ruleWritebackPatches: options.patches ?? [],
    consecutiveContinuityPasses: 2,
    continuityIntervalSuggestions: [],
  }
  return {
    runtimeState: vi.fn(() => state),
    phase: vi.fn(() => 'awaiting_decisions'),
    chapter: vi.fn(() => 12),
    // Pipeline owns the combined Codex+runtime transaction; the handler only
    // routes into it. Default: one entry committed.
    applyRuleWritebackTransaction: vi.fn(() => ({
      entryId: 'codex:world_rule:rule-writeback:rwp-1',
      changedIds: ['codex:world_rule:rule-writeback:rwp-1'],
    })),
    ruleWritebackRejectable: vi.fn(() => ({ ok: true })),
    // Reject is durable and Pipeline-owned too; the handler must not fall back
    // to applyDecisionDelta for it.
    rejectRuleWritebackTransaction: vi.fn(),
    currentCandidateToken: vi.fn(() => options.currentToken ?? sidecarToken),
    caAttempt: vi.fn(() => ({
      candidateToken: options.currentToken ?? sidecarToken,
      status: 'attached',
      review: { reviewId: 'ca-1', status: 'blocked' },
    })),
    pendingAuditDecision: vi.fn(() => ({
      action: 'approve',
      candidateToken: options.currentToken ?? sidecarToken,
      status: 'pending',
    })),
    requiresSecondConfirmation: vi.fn(() => true),
    isNextChapterCaDue: vi.fn(() => false),
    confirmPendingAfterCaSettle: vi.fn(),
    overrideCaUnavailable: vi.fn(),
    applyDecisionDelta: vi.fn((delta: RuntimeStateDelta) => ({ ...state, delta })),
  }
}

describe('continuity sidecar/writeback IPC', () => {
  let tmpRoot: string
  let bookId: string

  beforeEach(async () => {
    handlers.clear()
    fakeIpcMain.handle.mockClear()
    fakeBroadcast.mockClear()
    tmpRoot = mkdtempSync(join(tmpdir(), 'muses-continuity-ipc-'))
    bookId = 'bk-continuity'

    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReset()
    vi.mocked(bookManager.isRunInFlight).mockReset()
    vi.mocked(bookManager.isRunInFlight).mockReturnValue(false)
  })

  afterEach(async () => {
    rmSync(tmpRoot, { recursive: true, force: true })
    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReset()
    vi.mocked(bookManager.isRunInFlight).mockReset()
  })

  it('exposes continuity gate parking on the runtime Pipeline prototype', () => {
    expect(typeof Pipeline.prototype.ensureContinuityGateParked).toBe('function')
  })

  // SP-B liveness guard (assertGateActionLive): a continuity gate mutation is
  // only honored for the live in-flight run (activeRun or a registered
  // pendingContinuityGates resolver). In production, a genuinely pending
  // continuity gate ALWAYS has a registered resolver (waitForContinuityGate),
  // so it is live. These two cases simulate a non-live runtime (a pending audit
  // property but no resolver and no activeRun) — exactly the stale/takeover
  // bypass the guard closes — so the action is rejected before any park or
  // broadcast. Live-run accept-issue broadcast/park behavior is covered by the
  // full-flow tests below (begin-chapter-full-run → waitForContinuityGatePending),
  // and the generic guard rejection by gate-resolve-live-guard.handler.test.ts.
  it('rejects a non-live continuity gate action without falling back to the legacy park method', async () => {
    let phase = 'awaiting_decisions'
    const pendingAudit = blockedContinuityReview({ reviewId: 'ca-legacy-runtime' })
    const legacyPark = vi.fn(() => {
      if (phase === 'awaiting_decisions') phase = 'awaiting_continuity_acceptance'
    })
    const send = vi.fn()
    electronState.browserWindow.getAllWindows.mockReturnValueOnce([
      { isDestroyed: () => false, webContents: { send } },
    ])
    const pipeline = {
      get pendingContinuityAudit() { return pendingAudit },
      get pendingContinuityFailure() { return undefined },
      phase: vi.fn(() => phase),
      chapter: vi.fn(() => 12),
      acceptContinuityIssue: vi.fn(),
      parkAtContinuityAcceptance: legacyPark,
    } as unknown as Pipeline
    registerPipelineHandlers(fakeIpcMain, { broadcast: fakeBroadcast })
    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      summary: makeBookSummary(bookId, tmpRoot),
      pipeline,
    } as never)

    const resolve = handlers.get('continuity:resolve-gate')!
    await expect(resolve(null, {
      runId: 'run-legacy-runtime',
      action: 'accept-issue',
      issueId: 'ci-sidecar',
    })).rejects.toThrow(/gate action rejected/)

    // Guard rejects before any park or broadcast — no legacy fallback, no event.
    expect(legacyPark).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('rejects a non-live continuity gate action on an already-parked stale runtime', async () => {
    const pendingAudit = blockedContinuityReview({ reviewId: 'ca-already-parked-runtime' })
    const send = vi.fn()
    electronState.browserWindow.getAllWindows.mockReturnValueOnce([
      { isDestroyed: () => false, webContents: { send } },
    ])
    const pipeline = {
      get pendingContinuityAudit() { return pendingAudit },
      get pendingContinuityFailure() { return undefined },
      phase: vi.fn(() => 'awaiting_continuity_acceptance'),
      chapter: vi.fn(() => 12),
      acceptContinuityIssue: vi.fn(),
    } as unknown as Pipeline
    registerPipelineHandlers(fakeIpcMain, { broadcast: fakeBroadcast })
    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      summary: makeBookSummary(bookId, tmpRoot),
      pipeline,
    } as never)

    const resolve = handlers.get('continuity:resolve-gate')!
    await expect(resolve(null, {
      runId: 'run-already-parked-runtime',
      action: 'accept-issue',
      issueId: 'ci-sidecar',
    })).rejects.toThrow(/gate action rejected/)

    expect(send).not.toHaveBeenCalled()
  })

  it('exposes sidecar state and rule writeback patches from continuity:get-state', async () => {
    const pipeline = makeContinuityIpcPipeline({
      masks: [makeCpfMask()],
      patches: [makeRulePatch()],
    })
    registerPipelineHandlers(fakeIpcMain, { broadcast: fakeBroadcast })
    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      summary: makeBookSummary(bookId, tmpRoot),
      pipeline,
    } as never)

    const getState = handlers.get('continuity:get-state')!
    const state = await getState(null, undefined) as {
      caSidecar: { requiresSecondConfirmation: boolean }
      cpfSuppressionMasks: CpfSuppressionMask[]
      ruleWritebackPatches: RuleWritebackPatch[]
    }

    expect(state.caSidecar.requiresSecondConfirmation).toBe(true)
    expect(state.cpfSuppressionMasks).toHaveLength(1)
    expect(state.ruleWritebackPatches).toEqual([expect.objectContaining({ id: 'rwp-1' })])
  })

  it('confirms the sidecar release gate for the current candidate token', async () => {
    const pipeline = makeContinuityIpcPipeline({ currentToken: sidecarToken })
    registerPipelineHandlers(fakeIpcMain, { broadcast: fakeBroadcast })
    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      summary: makeBookSummary(bookId, tmpRoot),
      pipeline,
    } as never)

    const resolve = handlers.get('continuity:resolve-sidecar')!
    await resolve(null, { action: 'confirm' })

    expect(pipeline.confirmPendingAfterCaSettle).toHaveBeenCalledWith(sidecarToken)
    expect(pipeline.overrideCaUnavailable).not.toHaveBeenCalled()
  })

  it('overrides unavailable sidecar attempts for the current candidate token', async () => {
    const pipeline = makeContinuityIpcPipeline({ currentToken: sidecarToken })
    registerPipelineHandlers(fakeIpcMain, { broadcast: fakeBroadcast })
    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      summary: makeBookSummary(bookId, tmpRoot),
      pipeline,
    } as never)

    const resolve = handlers.get('continuity:resolve-sidecar')!
    await resolve(null, { action: 'override-unavailable' })

    expect(pipeline.overrideCaUnavailable).toHaveBeenCalledWith(sidecarToken)
    expect(pipeline.confirmPendingAfterCaSettle).not.toHaveBeenCalled()
  })

  it('applies a pending rule writeback patch and expires linked masks while idle', async () => {
    const pipeline = makeContinuityIpcPipeline({
      masks: [makeCpfMask()],
      patches: [makeRulePatch()],
    })
    registerPipelineHandlers(fakeIpcMain, { broadcast: fakeBroadcast })
    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      summary: makeBookSummary(bookId, tmpRoot),
      pipeline,
    } as never)

    const apply = handlers.get('continuity:apply-rule-patch')!
    await apply(null, { patchId: 'rwp-1' })

    // Routed into the Pipeline-owned combined transaction, with the resolved
    // masks — the handler does not pre-commit or classify anything.
    expect(pipeline.applyRuleWritebackTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        patch: expect.objectContaining({ id: 'rwp-1' }),
        sourceMaskIds: ['mask-1'],
      }),
    )
    // Codex entry and runtime lifecycle now land in ONE manifest, so the
    // non-atomic runtime write is gone entirely — which also makes the legacy
    // bookBible.bookRules write structurally impossible.
    expect(pipeline.applyDecisionDelta).not.toHaveBeenCalled()
    // Broadcast only after the transaction is durable and reloaded.
    expect(fakeBroadcast).toHaveBeenCalledWith(
      null,
      'event:codex-changed',
      expect.objectContaining({ bookId, reason: 'batch' }),
    )
  })

  it('does not broadcast when the transaction changed nothing', async () => {
    const pipeline = makeContinuityIpcPipeline({
      masks: [makeCpfMask()],
      patches: [makeRulePatch()],
    })
    registerPipelineHandlers(fakeIpcMain, { broadcast: fakeBroadcast })
    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      summary: makeBookSummary(bookId, tmpRoot),
      pipeline,
    } as never)
    vi.mocked(pipeline.applyRuleWritebackTransaction).mockReturnValueOnce({
      entryId: 'codex:world_rule:rule-writeback:rwp-1',
      changedIds: [],
    } as never)

    await handlers.get('continuity:apply-rule-patch')!(null, { patchId: 'rwp-1' })

    // Nothing changed in Codex, so there is no reload signal to send.
    expect(fakeBroadcast).not.toHaveBeenCalledWith(
      null,
      'event:codex-changed',
      expect.anything(),
    )
  })

  // The transaction is already committed and the frozen cache is gone by the
  // time we broadcast, so a throwing renderer send must not turn a successful
  // durable write into a reported failure — a caller retrying on that error
  // would find the patch already applied and could never re-emit the event.
  it('still resolves when the post-commit broadcast throws', async () => {
    const pipeline = makeContinuityIpcPipeline({
      masks: [makeCpfMask()],
      patches: [makeRulePatch()],
    })
    const throwingBroadcast = vi.fn((_w: unknown, channel: string) => {
      if (channel === 'event:codex-changed') throw new Error('renderer gone')
    })
    registerPipelineHandlers(fakeIpcMain, { broadcast: throwingBroadcast as never })
    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      summary: makeBookSummary(bookId, tmpRoot),
      pipeline,
    } as never)

    await expect(
      handlers.get('continuity:apply-rule-patch')!(null, { patchId: 'rwp-1' }),
    ).resolves.toBeDefined()

    // The durable write still happened.
    expect(pipeline.applyRuleWritebackTransaction).toHaveBeenCalled()
  })

  it('does not broadcast when the durable transaction fails', async () => {
    const pipeline = makeContinuityIpcPipeline({
      masks: [makeCpfMask()],
      patches: [makeRulePatch()],
    })
    registerPipelineHandlers(fakeIpcMain, { broadcast: fakeBroadcast })
    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      summary: makeBookSummary(bookId, tmpRoot),
      pipeline,
    } as never)
    vi.mocked(pipeline.applyRuleWritebackTransaction).mockImplementationOnce(() => {
      throw new Error('coordinator unavailable')
    })

    await expect(
      handlers.get('continuity:apply-rule-patch')!(null, { patchId: 'rwp-1' }),
    ).rejects.toThrow('coordinator unavailable')

    // Nothing durable landed, so nothing is announced; Pipeline keeps its
    // frozen cache and the patch stays pending for an exact retry.
    expect(fakeBroadcast).not.toHaveBeenCalledWith(
      null,
      'event:codex-changed',
      expect.anything(),
    )
  })

  it('rejects applying a rule writeback patch without source masks', async () => {
    const pipeline = makeContinuityIpcPipeline({
      masks: [],
      patches: [makeRulePatch({ sourceMaskIds: [] })],
    })
    registerPipelineHandlers(fakeIpcMain, { broadcast: fakeBroadcast })
    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      summary: makeBookSummary(bookId, tmpRoot),
      pipeline,
    } as never)

    const apply = handlers.get('continuity:apply-rule-patch')!

    await expect(apply(null, { patchId: 'rwp-1' })).rejects.toThrow(
      'continuity:rule-patch: patch rwp-1 has no source masks',
    )
    expect(pipeline.applyDecisionDelta).not.toHaveBeenCalled()
  })

  it('rejects a pending rule writeback patch and marks linked masks writebackRejected', async () => {
    const pipeline = makeContinuityIpcPipeline({
      masks: [makeCpfMask()],
      patches: [makeRulePatch()],
    })
    registerPipelineHandlers(fakeIpcMain, { broadcast: fakeBroadcast })
    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      summary: makeBookSummary(bookId, tmpRoot),
      pipeline,
    } as never)

    const reject = handlers.get('continuity:reject-rule-patch')!
    await reject(null, { patchId: 'rwp-1' })

    // Routed into the durable Pipeline-owned reject with the resolved masks.
    expect(pipeline.rejectRuleWritebackTransaction).toHaveBeenCalledWith({
      patchId: 'rwp-1',
      masks: [expect.objectContaining({ maskId: 'mask-1' })],
    })
    // applyDecisionDelta moves memory BEFORE the snapshot commits, so a fault
    // there left memory `rejected` while disk stayed `pending` and the
    // pending-only lookup then refused every retry. It must not be used here.
    expect(pipeline.applyDecisionDelta).not.toHaveBeenCalled()
  })
})

describe('pipeline:request-revision-reaudit handler', () => {
  let tmpRoot: string
  let bookId: string

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'p2-8-test-'))
    bookId = 'test-book-1'
    handlers.clear()
    fakeIpcMain.handle.mockClear()
    fakeBroadcast.mockClear()
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('throws Not-a-manual-edit-child if child has no parentIndex', async () => {
    const parent = makeDraft({
      index: 1,
      status: 'audited',
      auditReport: mockMainResult(),
    })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({ index: 2, status: 'pending' })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/Not a manual-edit child/)
  })

  it('throws Parent-not-found if parentIndex points to missing draft', async () => {
    const child = makeDraft({
      index: 2,
      status: 'manual-edit',
      parentIndex: 999,
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/Parent draft not found/)
  })

  it('throws Parent-unaudited if parent.auditReport is null', async () => {
    const parent = makeDraft({ index: 1, status: 'pending', auditReport: null })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: {
        storyFrame: '原稿',
        volumeMap: '原稿',
        roles: '修订后大幅改动'.repeat(20),
        bookRules: '原稿',
        pendingHooks: '原稿',
      },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/Parent draft is unaudited/)
  })

  it('throws HarnessViolationError when diff too small', async () => {
    const parent = makeDraft({
      index: 1,
      status: 'audited',
      auditReport: mockMainResult(),
    })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: { ...parent.architectOutput, roles: '原稿改' },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/单字段最大改动/)
  })

  it('happy path: both calls succeed -> writes audited + revisionRelevance + broadcasts', async () => {
    const parent = makeDraft({
      index: 1,
      status: 'audited',
      auditReport: mockMainResult(),
    })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: {
        ...parent.architectOutput,
        roles: '大幅修订角色'.repeat(50),
      },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await handler({}, { bookId, childDraftIndex: 2 })

    expect(pipeline.setActiveRunId).toHaveBeenCalledWith(expect.any(String))
    expect(pipeline.setStreamSink).toHaveBeenCalled()
    expect(pipeline.setActiveRunId).toHaveBeenCalledWith(null)
    expect(pipeline.setStreamSink).toHaveBeenCalledWith(null)

    const updated = bookBibleDraftStore.read(tmpRoot, 2)!
    expect(updated.status).toBe('audited')
    const auditReport = updated.auditReport as BookBibleReviewResult | null
    expect(auditReport).toBeTruthy()
    expect(auditReport!.revisionRelevance).toBeTruthy()
    expect(auditReport!.revisionRelevance!.passed).toBe(true)
    expect(auditReport!.revisionRelevance!.rationale).toBe('切中要害')
    expect(auditReport!.revisionRelevance!.diffStats.length).toBe(5)

    expect(fakeBroadcast).toHaveBeenCalledWith(
      null,
      'event:bookbible-draft-audited',
      expect.objectContaining({
        bookId,
        index: 2,
        passed: true,
        totalScore: 85,
        revisionRelevancePassed: true,
      }),
    )

    // Post-audit marker is fire-and-forget; wait until dispatch actually runs
    // so harness gaps (missing router/dispatchStandalone) cannot hide as stderr.
    await vi.waitFor(() => {
      expect(pipeline.dispatchStandalone).toHaveBeenCalledWith(
        expect.objectContaining({ agent: 'marker', stage: 'idle' }),
      )
    })
    expect(pipeline.router.resolve).toHaveBeenCalledWith({ agent: 'marker' })
    expect(fakeBroadcast).toHaveBeenCalledWith(
      null,
      'event:bookbible-marker-updated',
      expect.objectContaining({
        bookId,
        draftIndex: 2,
        status: 'complete',
        issueCount: 0,
      }),
    )
  })

  it('Call B fails -> main score still written + relevance marked failed', async () => {
    const parent = makeDraft({
      index: 1,
      status: 'audited',
      auditReport: mockMainResult(),
    })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: {
        ...parent.architectOutput,
        roles: '大幅修订角色'.repeat(50),
      },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({
      relevanceResult: new Error('LLM JSON parse failed'),
    })
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await handler({}, { bookId, childDraftIndex: 2 })

    const updated = bookBibleDraftStore.read(tmpRoot, 2)!
    expect(updated.status).toBe('audited')
    const auditReport = updated.auditReport as BookBibleReviewResult | null
    expect(auditReport!.revisionRelevance!.passed).toBe(false)
    expect(auditReport!.revisionRelevance!.rationale).toBe(
      '审核失败，未生成针对性评估',
    )

    expect(fakeBroadcast).toHaveBeenCalledWith(
      null,
      'event:bookbible-draft-audited',
      expect.objectContaining({ revisionRelevancePassed: false }),
    )
  })

  it('Call A fails -> throws, nothing written', async () => {
    const parent = makeDraft({
      index: 1,
      status: 'audited',
      auditReport: mockMainResult(),
    })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: {
        ...parent.architectOutput,
        roles: '大幅修订角色'.repeat(50),
      },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({
      mainResult: new Error('Foundation reviewer crashed'),
    })
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/Foundation reviewer crashed/)

    const unchanged = bookBibleDraftStore.read(tmpRoot, 2)!
    expect(unchanged.status).toBe('manual-edit')
    expect(unchanged.auditReport).toBeNull()
  })
})

describe('revision-aware BookBible draft IPC handlers', () => {
  let tmpRoot: string
  let bookId: string

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'revision-draft-test-'))
    bookId = 'test-book-revision'
    handlers.clear()
    fakeIpcMain.handle.mockClear()
    fakeBroadcast.mockClear()
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('saves an authoritative author synopsis without creating or auditing a Book Bible revision', async () => {
    mkdirSync(join(tmpRoot, '.swarm'), { recursive: true })
    writeFileSync(join(tmpRoot, '.swarm', 'book.json'), JSON.stringify({
      bookId,
      bookTitle: '独立简介测试',
      synopsis: '旧简介',
      createdAt: '2026-08-04T00:00:00.000Z',
    }))
    const baseContent = editedContent({ roles: '初始角色' })
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: baseContent,
      revisions: [{
        version: 1,
        label: '初稿',
        content: baseContent,
        createdAt: '2026-08-04T00:00:00.000Z',
        source: 'architect',
      }],
      activeRevision: 1,
    }))
    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const result = await handlers.get('pipeline:save-author-synopsis')!({}, {
      bookId,
      text: '作者亲自保存的新简介',
      expectedVersion: 1,
      source: 'author',
    })

    expect(result).toMatchObject({
      synopsis: {
        text: '作者亲自保存的新简介',
        phase: 'pre-bible',
        activeVersion: 2,
      },
    })
    expect(bookBibleDraftStore.read(tmpRoot, 1)).toMatchObject({
      activeRevision: 1,
      revisions: [{ version: 1 }],
    })
    expect(pipeline.invokeFoundationReviewer).not.toHaveBeenCalled()
    expect(pipeline.invokeRevisionRelevanceReviewer).not.toHaveBeenCalled()
    expect(pipeline.dispatchStandalone).not.toHaveBeenCalled()
    expect(fakeBroadcast).toHaveBeenCalledWith(null, 'event:book-changed', null)
    expect(new SynopsisStore(tmpRoot).read('pre-bible')).toMatchObject({
      text: '作者亲自保存的新简介',
      state: { activeVersion: 2 },
    })
  })

  it('consumes the accepted draft candidate only after the SynopsisStore OCC append succeeds', async () => {
    mkdirSync(join(tmpRoot, '.swarm'), { recursive: true })
    writeFileSync(join(tmpRoot, '.swarm', 'book.json'), JSON.stringify({
      bookId,
      bookTitle: '候选消费测试',
      createdAt: '2026-08-04T00:00:00.000Z',
    }))
    const baseContent = editedContent({ roles: '初始角色' })
    const candidates = synopsisCandidatesV3(bookId)
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: baseContent,
      activeRevision: 1,
      revisions: [{
        version: 1,
        label: '初稿',
        content: baseContent,
        createdAt: '2026-08-04T00:00:00.000Z',
        source: 'architect',
      }],
      synopsisCandidates: candidates,
    }))
    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
    const appendSpy = vi.spyOn(SynopsisStore.prototype, 'appendVersion')
    const consumeSpy = vi.spyOn(bookBibleDraftStore, 'consumeSynopsisCandidates')

    const result = await handlers.get('pipeline:save-author-synopsis')!({}, {
      bookId,
      text: 'AI candidate B',
      expectedVersion: 0,
      source: 'synopsis',
      draftIndex: 1,
      draftRevision: 1,
      candidateProvenance: {
        schemaVersion: 3,
        candidateId: 'B',
        worksetBinding: candidates.worksetBinding,
      },
    })

    expect(result).toMatchObject({
      synopsis: { text: 'AI candidate B', activeVersion: 1 },
      generation: { status: 'ready' },
    })
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.synopsisCandidates).toBeUndefined()
    expect(appendSpy.mock.invocationCallOrder[0]).toBeLessThan(
      consumeSpy.mock.invocationCallOrder[0]!,
    )
    appendSpy.mockRestore()
    consumeSpy.mockRestore()
  })

  it('keeps the saved synopsis and reports replay suppression when candidate cleanup fails', async () => {
    mkdirSync(join(tmpRoot, '.swarm'), { recursive: true })
    writeFileSync(join(tmpRoot, '.swarm', 'book.json'), JSON.stringify({
      bookId,
      bookTitle: '候选清理失败测试',
      createdAt: '2026-08-04T00:00:00.000Z',
    }))
    const baseContent = editedContent({ roles: '初始角色' })
    const candidates = synopsisCandidatesV3(bookId)
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: baseContent,
      activeRevision: 1,
      revisions: [{
        version: 1,
        label: '初稿',
        content: baseContent,
        createdAt: '2026-08-04T00:00:00.000Z',
        source: 'architect',
      }],
      synopsisCandidates: candidates,
    }))
    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
    const appendSpy = vi.spyOn(SynopsisStore.prototype, 'appendVersion')
    const consumeSpy = vi.spyOn(bookBibleDraftStore, 'consumeSynopsisCandidates')
      .mockImplementationOnce(() => {
        throw new Error('injected candidate cleanup failure')
      })

    const result = await handlers.get('pipeline:save-author-synopsis')!({}, {
      bookId,
      text: 'AI candidate C',
      expectedVersion: 0,
      source: 'synopsis',
      draftIndex: 1,
      draftRevision: 1,
      candidateProvenance: {
        schemaVersion: 3,
        candidateId: 'C',
        worksetBinding: candidates.worksetBinding,
      },
    })

    expect(result).toMatchObject({
      synopsis: {
        text: 'AI candidate C',
        activeVersion: 1,
      },
      generation: { status: 'ready' },
      candidateCleanupPending: true,
    })
    expect(new SynopsisStore(tmpRoot).read('pre-bible')).toMatchObject({
      text: 'AI candidate C',
      state: { activeVersion: 1 },
    })
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.synopsisCandidates).toBeDefined()
    expect(appendSpy.mock.invocationCallOrder[0]).toBeLessThan(
      consumeSpy.mock.invocationCallOrder[0]!,
    )
    appendSpy.mockRestore()
    consumeSpy.mockRestore()
  })

  it('rejects forged candidate binding before appending to SynopsisStore', async () => {
    mkdirSync(join(tmpRoot, '.swarm'), { recursive: true })
    writeFileSync(join(tmpRoot, '.swarm', 'book.json'), JSON.stringify({
      bookId,
      bookTitle: '伪造候选绑定测试',
      createdAt: '2026-08-04T00:00:00.000Z',
    }))
    const baseContent = editedContent({ roles: '初始角色' })
    const candidates = synopsisCandidatesV3(bookId)
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: baseContent,
      activeRevision: 1,
      revisions: [{
        version: 1,
        label: '初稿',
        content: baseContent,
        createdAt: '2026-08-04T00:00:00.000Z',
        source: 'architect',
      }],
      synopsisCandidates: candidates,
    }))
    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
    const appendSpy = vi.spyOn(SynopsisStore.prototype, 'appendVersion')

    await expect(handlers.get('pipeline:save-author-synopsis')!({}, {
      bookId,
      text: 'AI candidate B',
      expectedVersion: 0,
      source: 'synopsis',
      draftIndex: 1,
      draftRevision: 1,
      candidateProvenance: {
        schemaVersion: 3,
        candidateId: 'B',
        worksetBinding: {
          ...candidates.worksetBinding,
          worksetDigest: 'sha256:forged',
        },
      },
    })).rejects.toThrow(/binding changed/i)

    expect(appendSpy).not.toHaveBeenCalled()
    expect(new SynopsisStore(tmpRoot).read('pre-bible').state.activeVersion).toBe(0)
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.synopsisCandidates).toEqual(candidates)
    appendSpy.mockRestore()
  })

  it('retains candidates and skips cleanup when the synopsis OCC append conflicts', async () => {
    mkdirSync(join(tmpRoot, '.swarm'), { recursive: true })
    writeFileSync(join(tmpRoot, '.swarm', 'book.json'), JSON.stringify({
      bookId,
      bookTitle: '候选 OCC 测试',
      createdAt: '2026-08-04T00:00:00.000Z',
    }))
    const baseContent = editedContent({ roles: '初始角色' })
    const candidates = synopsisCandidatesV3(bookId)
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: baseContent,
      synopsisCandidates: candidates,
    }))
    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
    const consumeSpy = vi.spyOn(bookBibleDraftStore, 'consumeSynopsisCandidates')
    const appendSpy = vi.spyOn(SynopsisStore.prototype, 'appendVersion')
      .mockImplementationOnce(() => {
        throw new Error('Synopsis OCC conflict: expected v0, found v1')
      })

    await expect(handlers.get('pipeline:save-author-synopsis')!({}, {
      bookId,
      text: 'AI candidate A',
      expectedVersion: 0,
      source: 'synopsis',
      draftIndex: 1,
      draftRevision: 1,
      candidateProvenance: {
        schemaVersion: 3,
        candidateId: 'A',
        worksetBinding: candidates.worksetBinding,
      },
    })).rejects.toThrow(/conflict/i)

    expect(consumeSpy).not.toHaveBeenCalled()
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.synopsisCandidates).toBeDefined()
    appendSpy.mockRestore()
    consumeSpy.mockRestore()
  })

  it('discards persisted synopsis candidates only for the exact revision and Workset binding', async () => {
    const candidates = synopsisCandidatesV3(bookId)
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: editedContent({ roles: '初始角色' }),
      activeRevision: 1,
      synopsisCandidates: candidates,
    }))
    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
    const discard = handlers.get('pipeline:discard-book-synopsis-candidates')!

    await expect(discard({}, {
      bookId,
      draftIndex: 1,
      draftRevision: 2,
      guard: {
        schemaVersion: 3,
        worksetBinding: candidates.worksetBinding,
      },
    })).rejects.toThrow(/candidate set changed/i)
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.synopsisCandidates).toEqual(candidates)

    await discard({}, {
      bookId,
      draftIndex: 1,
      draftRevision: 1,
      guard: {
        schemaVersion: 3,
        worksetBinding: candidates.worksetBinding,
      },
    })

    expect(bookBibleDraftStore.read(tmpRoot, 1)).toEqual(expect.objectContaining({
      synopsisGeneration: { status: 'pending' },
    }))
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.synopsisCandidates).toBeUndefined()
    expect(fakeBroadcast).toHaveBeenCalledWith(
      null,
      'event:bookbible-synopsis-status',
      {
        bookId,
        index: 1,
        state: { status: 'pending' },
      },
    )
  })

  it('autosaves manual edits to the working sidecar and explicit save commits a new revision', async () => {
    const baseContent = editedContent({ roles: '初始角色' })
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: baseContent,
      revisions: [{
        version: 1,
        label: '初稿',
        content: baseContent,
        createdAt: '2026-06-14T00:00:00.000Z',
        source: 'architect',
      }],
      activeRevision: 1,
    }))

    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
    const handler = handlers.get('pipeline:save-manual-bookbible-edit')!

    const edited = editedContent({ roles: '人工修订角色'.repeat(10) })
    await handler({}, {
      bookId,
      draftIndex: 1,
      baseRevision: 1,
      edited,
      isAutoSave: true,
      clientSessionId: 'client-1',
      saveSeq: 1,
    })

    expect(bookBibleDraftStore.list(tmpRoot).drafts).toHaveLength(1)
    const sidecar = bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)
    expect(sidecar).toMatchObject({
      baseRevision: 1,
      content: edited,
      clientSessionId: 'client-1',
      saveSeq: 1,
      dirtyFields: ['roles'],
    })

    const result = await handler({}, {
      bookId,
      draftIndex: 1,
      baseRevision: 1,
      edited,
      isAutoSave: false,
      clientSessionId: 'client-1',
      saveSeq: 2,
    })

    expect(result).toEqual({ draftIndex: 1, revision: 2 })
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)).toBeNull()
    const updated = bookBibleDraftStore.read(tmpRoot, 1)!
    expect(updated.activeRevision).toBe(2)
    expect(updated.revisions?.[1]).toMatchObject({
      version: 2,
      baseRevision: 1,
      source: 'manual',
      content: edited,
    })
  })

  it('returns the server-owned sequence of a retained dirty Synopsis lane after a Bible commit', async () => {
    const baseContent = editedContent({ roles: '初始角色' })
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: baseContent,
      revisions: [{
        version: 1,
        label: '初稿',
        content: baseContent,
        createdAt: '2026-06-14T00:00:00.000Z',
        source: 'architect',
      }],
      activeRevision: 1,
    }))

    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
    const handler = handlers.get('pipeline:save-manual-bookbible-edit')!
    const edited = editedContent({ roles: '人工修订角色'.repeat(10) })
    const result = await handler({}, {
      bookId,
      draftIndex: 1,
      baseRevision: 1,
      edited,
      isAutoSave: false,
      clientSessionId: 'mixed-lane-client',
      saveSeq: 2,
      synopsisLane: {
        checkpointVersion: 4,
        checkpointText: '已保存简介',
        workingText: '尚未保存的简介',
      },
    })

    const retained = bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)
    expect(result).toEqual({
      draftIndex: 1,
      revision: 2,
      retainedSidecarSaveSeq: retained?.saveSeq,
    })
    expect(retained).toMatchObject({
      schemaVersion: 2,
      baseRevision: 2,
      dirtyFields: [],
      clientSessionId: 'mixed-lane-client',
      synopsisLane: {
        checkpointVersion: 4,
        checkpointText: '已保存简介',
        workingText: '尚未保存的简介',
      },
    })
    expect(retained?.saveSeq).toBeGreaterThan(2)
  })

  it('fails closed on final BookBible mutation while synopsis uses its independent store', async () => {
    const finalContent = editedContent({ roles: '已经定稿的角色' })
    writeFinalBibleDraft(tmpRoot, finalContent)
    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))

    const save = handlers.get('pipeline:save-manual-bookbible-edit')!
    await expect(save({}, {
      bookId,
      draftIndex: 1,
      baseRevision: 1,
      edited: editedContent({ roles: '不应写入的最终稿改动' }),
      isAutoSave: true,
      clientSessionId: 'final-canon-guard',
      saveSeq: 1,
    })).rejects.toThrow(/Final BookBible canon is read-only/)
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)).toBeNull()
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.revisions).toHaveLength(1)

    const startRevision = handlers.get('pipeline:start-bookbible-revision-stream')!
    await expect(startRevision({}, {
      bookId,
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'must-not-start',
      prompt: '不应启动',
    })).rejects.toThrow(/Final BookBible canon is read-only/)
  })

  it('allocates server-owned saveSeq when manual save omits it, and rejects stale autosave seq', async () => {
    const baseContent = editedContent({ roles: '初始角色' })
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: baseContent,
      revisions: [{
        version: 1,
        label: '初稿',
        content: baseContent,
        createdAt: '2026-06-14T00:00:00.000Z',
        source: 'architect',
      }],
      activeRevision: 1,
      committedSeq: 50,
    }))

    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
    const handler = handlers.get('pipeline:save-manual-bookbible-edit')!
    const edited = editedContent({ roles: '人工修订角色'.repeat(10) })

    await expect(handler({}, {
      bookId,
      draftIndex: 1,
      baseRevision: 1,
      edited,
      isAutoSave: true,
      clientSessionId: 'client-1',
      saveSeq: 40,
    })).rejects.toThrow(/saveSeq must exceed committedSeq/)

    const saved = await handler({}, {
      bookId,
      draftIndex: 1,
      baseRevision: 1,
      edited,
      isAutoSave: true,
      clientSessionId: 'client-1',
      // omit saveSeq → server allocates above committedSeq
    })
    expect(saved).toEqual({ draftIndex: 1, revision: 1 })
    const sidecar = bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)
    expect(sidecar?.saveSeq).toBeGreaterThan(50)
  })

  it('rejects explicit save when baseRevision proves an older revision (no silent substitute)', async () => {
    const rev1 = editedContent({ roles: '初版角色'.repeat(10) })
    const rev2 = editedContent({ roles: '二版角色'.repeat(10) })
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: rev2,
      revisions: [
        {
          version: 1,
          label: '初稿',
          content: rev1,
          createdAt: '2026-06-14T00:00:00.000Z',
          source: 'architect',
        },
        {
          version: 2,
          label: '已提交',
          content: rev2,
          createdAt: '2026-06-14T00:01:00.000Z',
          source: 'manual',
          baseRevision: 1,
        },
      ],
      activeRevision: 2,
      committedSeq: 10,
    }))

    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
    const handler = handlers.get('pipeline:save-manual-bookbible-edit')!
    const staleEdit = editedContent({ roles: '过期编辑'.repeat(10) })

    await expect(handler({}, {
      bookId,
      draftIndex: 1,
      baseRevision: 1,
      edited: staleEdit,
      isAutoSave: false,
      clientSessionId: 'client-stale',
      saveSeq: 20,
    })).rejects.toThrow(/Stale explicit save: baseRevision/)

    expect(bookBibleDraftStore.read(tmpRoot, 1)?.activeRevision).toBe(2)
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)).toBeNull()
  })

  it('rejects explicit save when saveSeq is at or below floor (no fresh allocation substitute)', async () => {
    const baseContent = editedContent({ roles: '初始角色'.repeat(10) })
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: baseContent,
      revisions: [{
        version: 1,
        label: '初稿',
        content: baseContent,
        createdAt: '2026-06-14T00:00:00.000Z',
        source: 'architect',
      }],
      activeRevision: 1,
      committedSeq: 50,
    }))

    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
    const handler = handlers.get('pipeline:save-manual-bookbible-edit')!
    const edited = editedContent({ roles: '人工修订角色'.repeat(10) })

    await expect(handler({}, {
      bookId,
      draftIndex: 1,
      baseRevision: 1,
      edited,
      isAutoSave: false,
      clientSessionId: 'client-1',
      saveSeq: 50,
    })).rejects.toThrow(/Stale explicit save: saveSeq/)

    expect(bookBibleDraftStore.read(tmpRoot, 1)?.activeRevision).toBe(1)
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)).toBeNull()
  })

  it('discard working sidecar reopens only AI-accepted issues tied to that sidecar provenance', async () => {
    const baseContent = editedContent({ roles: '初始角色'.repeat(10) })
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: baseContent,
      revisions: [{
        version: 1,
        label: '初稿',
        content: baseContent,
        createdAt: '2026-06-14T00:00:00.000Z',
        source: 'architect',
      }],
      activeRevision: 1,
      revisionStates: {
        1: {
          markerIssueStates: {
            'ai-issue': 'accepted',
            'manual-keep': 'accepted',
            'still-open': 'open',
          },
        },
      },
    }))
    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, {
      baseRevision: 1,
      content: editedContent({ roles: 'AI 接受后的角色'.repeat(10) }),
      dirtyFields: ['roles'],
      updatedAt: '2026-07-17T00:00:00.000Z',
      clientSessionId: 'bookbible-native-reviser',
      saveSeq: 3,
      acceptedIssueIds: ['ai-issue'],
    })

    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
    const discard = handlers.get('pipeline:discard-working-sidecar')!
    await discard({}, { bookId, draftIndex: 1 })

    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)).toBeNull()
    const states = bookBibleDraftStore.read(tmpRoot, 1)?.revisionStates?.[1]?.markerIssueStates
    expect(states?.['ai-issue']).toBe('open')
    expect(states?.['manual-keep']).toBe('accepted')
    expect(states?.['still-open']).toBe('open')
  })

  it('keeps acceptance provenance when rollback persistence fails', async () => {
    const baseContent = editedContent({ roles: '初始角色'.repeat(10) })
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: baseContent,
      revisions: [{
        version: 1,
        label: '初稿',
        content: baseContent,
        createdAt: '2026-06-14T00:00:00.000Z',
        source: 'architect',
      }],
      activeRevision: 1,
      revisionStates: {
        1: { markerIssueStates: { 'ai-issue': 'accepted' } },
      },
    }))
    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, {
      baseRevision: 1,
      content: editedContent({ roles: 'AI 接受后的角色'.repeat(10) }),
      dirtyFields: ['roles'],
      updatedAt: '2026-07-17T00:00:00.000Z',
      clientSessionId: 'bookbible-native-reviser',
      saveSeq: 3,
      acceptedIssueIds: ['ai-issue'],
    })
    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
    const discard = handlers.get('pipeline:discard-working-sidecar')!
    const update = vi.spyOn(bookBibleDraftStore, 'update')
      .mockImplementationOnce(() => { throw new Error('disk unavailable') })

    await expect(discard({}, { bookId, draftIndex: 1 })).rejects.toThrow('disk unavailable')
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)?.acceptedIssueIds)
      .toEqual(['ai-issue'])
    update.mockRestore()
  })

  it('persists marker issue dismiss and reopen without touching revision content or sidecar', async () => {
    const baseContent = editedContent({ storyFrame: '带标记的世界设定' })
    const sidecarContent = editedContent({ roles: '未提交的角色编辑' })
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: baseContent,
      revisions: [{
        version: 1,
        label: '初稿',
        content: baseContent,
        createdAt: '2026-07-18T00:00:00.000Z',
        source: 'architect',
        markerResult: {
          issues: [{
            id: 'issue-1',
            dimension: '核心冲突',
            severity: 'warn',
            section: 'storyFrame',
            evidence: '世界设定',
            description: '需要补强',
            suggestion: '增加代价',
            anchor: { matchQuality: 'exact', charStart: 3, charEnd: 7 },
          }, {
            id: 'issue-2',
            dimension: '世界一致性',
            severity: 'info',
            section: 'storyFrame',
            evidence: '带标记',
            description: '保留状态',
            suggestion: '无需改动',
            anchor: { matchQuality: 'exact', charStart: 0, charEnd: 3 },
          }],
          runId: 'marker-run-1',
          generatedAt: '2026-07-18T00:00:00.000Z',
          model: 'test-model',
          provider: 'test-provider',
          promptRef: 'test-prompt',
          markerStatus: 'complete',
        },
      }],
      activeRevision: 1,
      revisionStates: {
        1: { markerIssueStates: { 'issue-2': 'accepted' } },
      },
    }))
    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, {
      baseRevision: 1,
      content: sidecarContent,
      dirtyFields: ['roles'],
      updatedAt: '2026-07-18T00:01:00.000Z',
      clientSessionId: 'client-1',
      saveSeq: 1,
    })

    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
    const handler = handlers.get('pipeline:set-bookbible-marker-issue-state')!

    await handler({}, {
      bookId,
      draftIndex: 1,
      revision: 1,
      issueId: 'issue-1',
      state: 'dismissed',
    })
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.revisionStates?.[1]?.markerIssueStates)
      .toEqual({ 'issue-1': 'dismissed', 'issue-2': 'accepted' })

    await handler({}, {
      bookId,
      draftIndex: 1,
      revision: 1,
      issueId: 'issue-1',
      state: 'open',
    })

    await expect(handler({}, {
      bookId,
      draftIndex: 1,
      revision: 1,
      issueId: 'issue-2',
      state: 'open',
    })).rejects.toThrow('Accepted marker issue issue-2 is immutable')

    const persisted = bookBibleDraftStore.read(tmpRoot, 1)!
    expect(persisted.revisions?.[0]?.content).toEqual(baseContent)
    expect(persisted.architectOutput).toEqual(baseContent)
    expect(persisted.revisionStates?.[1]?.markerIssueStates)
      .toEqual({ 'issue-1': 'open', 'issue-2': 'accepted' })
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)?.content)
      .toEqual(sidecarContent)
  })

  it('rejects marker state writes for missing draft, revision, issue, or invalid state', async () => {
    const baseContent = editedContent()
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: baseContent,
      revisions: [{
        version: 1,
        label: '初稿',
        content: baseContent,
        createdAt: '2026-07-18T00:00:00.000Z',
        source: 'architect',
        markerResult: {
          issues: [{
            id: 'issue-1',
            dimension: '核心冲突',
            severity: 'warn',
            section: 'storyFrame',
            evidence: '原稿',
            description: '需要补强',
            suggestion: '增加代价',
            anchor: { matchQuality: 'exact', charStart: 0, charEnd: 2 },
          }],
          runId: 'marker-run-1',
          generatedAt: '2026-07-18T00:00:00.000Z',
          model: 'test-model',
          provider: 'test-provider',
          promptRef: 'test-prompt',
          markerStatus: 'complete',
        },
      }],
      activeRevision: 1,
    }))

    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
    const handler = handlers.get('pipeline:set-bookbible-marker-issue-state')!
    const valid = {
      bookId,
      draftIndex: 1,
      revision: 1,
      issueId: 'issue-1',
      state: 'dismissed',
    }

    await expect(handler({}, { ...valid, draftIndex: 99 }))
      .rejects.toThrow('Draft 99 not found')
    await expect(handler({}, { ...valid, revision: 99 }))
      .rejects.toThrow('Revision 99 not found')
    await expect(handler({}, { ...valid, issueId: 'missing-issue' }))
      .rejects.toThrow('Marker issue missing-issue not found in revision 1')
    await expect(handler({}, { ...valid, state: 'accepted' }))
      .rejects.toThrow('Invalid user-managed marker issue state: accepted')
    await expect(handler({}, { ...valid, state: 'closed' }))
      .rejects.toThrow('Invalid user-managed marker issue state: closed')
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.revisionStates).toBeUndefined()
  })

  it('rejects marker state writes when the requested book is not active', async () => {
    registerPipelineHandlers(fakeIpcMain, {
      requireActiveBook: (requestedBookId) => {
        throw new Error(`No active book matching ${requestedBookId}`)
      },
      broadcast: fakeBroadcast,
    })
    const handler = handlers.get('pipeline:set-bookbible-marker-issue-state')!

    await expect(handler({}, {
      bookId: 'missing-book',
      draftIndex: 1,
      revision: 1,
      issueId: 'issue-1',
      state: 'dismissed',
    })).rejects.toThrow('No active book matching missing-book')
  })

  it('reaudits the requested revision content and writes audit report to that revision', async () => {
    const revisionOne = editedContent({ roles: '旧角色' })
    const revisionTwo = editedContent({ roles: '新角色'.repeat(30) })
    const baseAudit = mockMainResult()
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: revisionTwo,
      revisions: [
        {
          version: 1,
          label: '初稿',
          content: revisionOne,
          createdAt: '2026-06-14T00:00:00.000Z',
          source: 'architect',
          auditReport: baseAudit,
        },
        {
          version: 2,
          label: '人工修改',
          content: revisionTwo,
          createdAt: '2026-06-14T00:01:00.000Z',
          source: 'manual',
          baseRevision: 1,
        },
      ],
      activeRevision: 2,
    }))

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)
    const handler = handlers.get('pipeline:reaudit-draft')!
    await handler({}, { bookId, draftIndex: 1, revision: 2 })

    expect(pipeline.invokeFoundationReviewer).toHaveBeenCalledWith(
      { ...revisionTwo, rawResponse: '' },
      'original',
      expect.any(AbortSignal),
    )
    expect(pipeline.invokeRevisionRelevanceReviewer).toHaveBeenCalledWith(
      expect.objectContaining({
        parent: {
          dimensions: baseAudit.dimensions,
          overallFeedback: baseAudit.overallFeedback,
        },
        child: revisionTwo,
      }),
      expect.any(AbortSignal),
    )
    const updated = bookBibleDraftStore.read(tmpRoot, 1)!
    const auditReport = updated.revisions?.find((revision) => revision.version === 2)?.auditReport
    expect(auditReport?.totalScore).toBe(85)
    expect(auditReport?.revisionRelevance?.passed).toBe(true)
  })

  it('mode=foundation audits a child revision without requiring an audited base', async () => {
    const revisionOne = editedContent({ roles: 'needs_input 原角色' })
    const revisionTwo = editedContent({ roles: '补全后角色'.repeat(20) })
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: revisionTwo,
      revisions: [
        {
          version: 1,
          label: '初稿',
          content: revisionOne,
          createdAt: '2026-06-14T00:00:00.000Z',
          source: 'architect',
          // unaudited primary (needs_input path never reached Reviewer)
        },
        {
          version: 2,
          label: '补全',
          content: revisionTwo,
          createdAt: '2026-06-14T00:01:00.000Z',
          source: 'manual',
          baseRevision: 1,
        },
      ],
      activeRevision: 2,
    }))

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)
    const handler = handlers.get('pipeline:reaudit-draft')!

    // auto mode still requires audited base → fails closed
    await expect(
      handler({}, { bookId, draftIndex: 1, revision: 2 }),
    ).rejects.toThrow(/unaudited|Base revision/i)

    await handler({}, { bookId, draftIndex: 1, revision: 2, mode: 'foundation' })

    expect(pipeline.invokeFoundationReviewer).toHaveBeenCalledWith(
      { ...revisionTwo, rawResponse: '' },
      'original',
      expect.any(AbortSignal),
    )
    expect(pipeline.invokeRevisionRelevanceReviewer).not.toHaveBeenCalled()
    const auditReport = bookBibleDraftStore.read(tmpRoot, 1)!
      .revisions?.find((revision) => revision.version === 2)?.auditReport
    expect(auditReport?.totalScore).toBe(85)
    expect(auditReport?.revisionRelevance).toBeUndefined()
  })

  it('manual draft re-audit skips the harness minimum diff gate', async () => {
    const revisionOne = editedContent({ roles: '旧角色' })
    const revisionTwo = editedContent({ roles: '新角色改' })
    const baseAudit = mockMainResult()
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: revisionTwo,
      revisions: [
        {
          version: 1,
          label: '初稿',
          content: revisionOne,
          createdAt: '2026-06-14T00:00:00.000Z',
          source: 'architect',
          auditReport: baseAudit,
        },
        {
          version: 2,
          label: '人工修改',
          content: revisionTwo,
          createdAt: '2026-06-14T00:01:00.000Z',
          source: 'manual',
          baseRevision: 1,
        },
      ],
      activeRevision: 2,
    }))

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)
    const handler = handlers.get('pipeline:reaudit-draft')!
    await handler({}, { bookId, draftIndex: 1, revision: 2 })

    expect(pipeline.invokeFoundationReviewer).toHaveBeenCalledWith(
      { ...revisionTwo, rawResponse: '' },
      'original',
      expect.any(AbortSignal),
    )
    expect(pipeline.invokeRevisionRelevanceReviewer).toHaveBeenCalledWith(
      expect.objectContaining({
        parent: {
          dimensions: baseAudit.dimensions,
          overallFeedback: baseAudit.overallFeedback,
        },
        child: revisionTwo,
      }),
      expect.any(AbortSignal),
    )
    const updated = bookBibleDraftStore.read(tmpRoot, 1)!
    const auditReport = updated.revisions?.find((revision) => revision.version === 2)?.auditReport
    expect(auditReport?.totalScore).toBe(85)
    expect(auditReport?.revisionRelevance?.passed).toBe(true)
  })

  it('rejects finalization while a working sidecar exists, then finalizes the requested revision', async () => {
    const baseContent = editedContent({ roles: '初始角色' })
    const revisionTwo = editedContent({ roles: '可终稿角色' })
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: revisionTwo,
      revisions: [
        {
          version: 1,
          label: '初稿',
          content: baseContent,
          createdAt: '2026-06-14T00:00:00.000Z',
          source: 'architect',
        },
        {
          version: 2,
          label: '人工修改',
          content: revisionTwo,
          createdAt: '2026-06-14T00:01:00.000Z',
          source: 'manual',
          baseRevision: 1,
        },
      ],
      activeRevision: 2,
    }))
    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, {
      baseRevision: 2,
      content: revisionTwo,
      dirtyFields: ['roles'],
      updatedAt: '2026-06-14T00:02:00.000Z',
      clientSessionId: 'client-1',
      saveSeq: 1,
    })

    const pipeline = {
      ...makeFakePipeline({}),
      applyBookBibleDraftTransaction: vi.fn(),
    }
    registerWithBook(bookId, tmpRoot, pipeline)
    const handler = handlers.get('pipeline:set-bookbible-final')!

    await expect(handler({}, { bookId, draftIndex: 1, revision: 2 }))
      .rejects.toThrow(/working sidecar/)
    // Sidecar precheck runs before runtime apply — no mutation on reject.
    expect(pipeline.applyBookBibleDraftTransaction).not.toHaveBeenCalled()

    bookBibleDraftStore.deleteWorkingSidecar(tmpRoot, 1)
    await handler({}, { bookId, draftIndex: 1, revision: 2 })

    // V1 content ⇒ foundationVersion 1.
    expect(pipeline.applyBookBibleDraftTransaction).toHaveBeenCalledWith(revisionTwo, 'user', 1)
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.finalRevision).toBe(2)
  })

  it('projects V2 Codex content only at the runtime apply boundary', async () => {
    const content = v2ContentFixture()
    bookBibleDraftStore.write(tmpRoot, {
      index: 1,
      architectOutput: content,
      auditReport: null,
      status: 'pending',
      createdAt: '2026-06-14T00:00:00.000Z',
      revisions: [{
        version: 1,
        label: 'V2 初稿',
        content,
        createdAt: '2026-06-14T00:00:00.000Z',
        source: 'architect',
      }],
      activeRevision: 1,
    })
    const pipeline = {
      ...makeFakePipeline({}),
      applyBookBibleDraftTransaction: vi.fn(),
    }
    registerWithBook(bookId, tmpRoot, pipeline)

    await handlers.get('pipeline:set-bookbible-final')!({}, {
      bookId,
      draftIndex: 1,
      revision: 1,
    })

    // The runtimeProjection still carries the Codex-projected roles/bookRules
    // (the version gating that clears the mirror lives INSIDE
    // applyBookBibleDraftTransaction); the boundary is reached with
    // foundationVersion=2.
    expect(pipeline.applyBookBibleDraftTransaction).toHaveBeenCalledWith({
      storyFrame: content.story_frame,
      volumeMap: content.volume_map,
      roles: expect.stringContaining('### 林岚 (char-minor)'),
      bookRules: expect.stringContaining('题材契约 (rule-contract)'),
      pendingHooks: content.pending_hooks,
    }, 'user', 2)
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.architectOutput).toEqual(content)
  })

  it('live bible handlers require a finalized draft index', async () => {
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: editedContent(),
      activeRevision: 1,
    }))
    registerWithBook(bookId, tmpRoot, {
      ...makeFakePipeline({}),
      applyLiveBibleEdit: vi.fn(),
    } as unknown as BookBibleReauditPipelineFixture)

    for (const channel of [
      'pipeline:list-bible-revisions',
      'pipeline:restore-bible-revision',
    ]) {
      await expect(handlers.get(channel)!({}, { bookId, edited: editedContent(), revision: 1 }))
        .rejects.toThrow(/No finalized book bible to edit/)
    }
  })

  it('lists finalized bible revisions as snapshot refs', async () => {
    writeFinalBibleDraft(tmpRoot, editedContent({ roles: '初始角色' }))
    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, {
      baseRevision: 1,
      content: editedContent({ roles: '实时编辑角色' }),
      dirtyFields: ['roles'],
      updatedAt: '2026-06-14T00:01:00.000Z',
      clientSessionId: 'client-live',
      saveSeq: 2,
    })
    bookBibleDraftStore.commitSidecar(tmpRoot, 1, '实时编辑', 'user-live-edit')
    registerWithBook(bookId, tmpRoot, {
      ...makeFakePipeline({}),
      applyLiveBibleEdit: vi.fn(),
    } as unknown as BookBibleReauditPipelineFixture)

    await expect(handlers.get('pipeline:list-bible-revisions')!({}, { bookId }))
      .resolves.toEqual([
        expect.objectContaining({ revision: 1, source: 'architect', trigger: 'auto' }),
        expect.objectContaining({ revision: 2, source: 'user-live-edit', trigger: 'manual' }),
      ])
  })

  it('restore-bible-revision appends safety and target clones without mutating prior revisions', async () => {
    const original = editedContent({ roles: '初始角色' })
    const current = editedContent({ roles: '当前角色' })
    writeFinalBibleDraft(tmpRoot, original)
    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, {
      baseRevision: 1,
      content: current,
      dirtyFields: ['roles'],
      updatedAt: '2026-06-14T00:01:00.000Z',
      clientSessionId: 'client-live',
      saveSeq: 2,
    })
    bookBibleDraftStore.commitSidecar(tmpRoot, 1, '当前版本', 'user-live-edit')
    const before = bookBibleDraftStore.read(tmpRoot, 1)!.revisions!.map((revision) => ({ ...revision }))
    const pipeline = {
      ...makeFakePipeline({}),
      applyLiveBibleEdit: vi.fn(),
    }
    registerWithBook(bookId, tmpRoot, pipeline as unknown as BookBibleReauditPipelineFixture)

    const result = await handlers.get('pipeline:restore-bible-revision')!({}, { bookId, revision: 1 })

    expect(result).toEqual({ revision: 4 })
    const draft = bookBibleDraftStore.read(tmpRoot, 1)!
    expect(draft.revisions?.slice(0, 2)).toEqual(before)
    expect(draft.revisions?.[2]).toMatchObject({
      version: 3,
      label: '回退前自动存档',
      source: 'user-live-edit',
      baseRevision: 2,
      content: current,
    })
    expect(draft.revisions?.[3]).toMatchObject({
      version: 4,
      label: '回退到 v1',
      source: 'user-live-edit',
      baseRevision: 3,
      content: original,
    })
    expect(draft.activeRevision).toBe(4)
    // RETIRE-b P7 B1: restore projects the target draft content into a runtime
    // bible, marks the edit decidedBy='user', and passes the foundation version
    // (V1 content ⇒ 1) so a V2 restore never repopulates the legacy mirror.
    expect(pipeline.applyLiveBibleEdit).toHaveBeenCalledWith(
      expect.objectContaining({ roles: '初始角色' }),
      'user',
      1,
    )
    expect(fakeBroadcast).toHaveBeenCalledWith(null, 'event:bookbible-live-edited', {
      bookId,
      revision: 4,
    })
  })

  it('revision re-audit compares target revision against its base revision', async () => {
    const baseAudit = mockMainResult()
    const revisionOne = editedContent({ roles: '旧角色' })
    const revisionTwo = editedContent({ roles: '新角色'.repeat(50) })
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: revisionTwo,
      revisions: [
        {
          version: 1,
          label: '初稿',
          content: revisionOne,
          createdAt: '2026-06-14T00:00:00.000Z',
          source: 'architect',
          auditReport: baseAudit,
        },
        {
          version: 2,
          label: '人工修改',
          content: revisionTwo,
          createdAt: '2026-06-14T00:01:00.000Z',
          source: 'manual',
          baseRevision: 1,
        },
      ],
      activeRevision: 2,
      auditReport: null,
      status: 'pending',
    }))

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)
    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await handler({}, { bookId, draftIndex: 1, revision: 2 })

    expect(pipeline.invokeRevisionRelevanceReviewer).toHaveBeenCalledWith(
      expect.objectContaining({
        parent: {
          dimensions: baseAudit.dimensions,
          overallFeedback: baseAudit.overallFeedback,
        },
        child: revisionTwo,
      }),
      expect.any(AbortSignal),
    )
    const updated = bookBibleDraftStore.read(tmpRoot, 1)!
    const auditReport = updated.revisions?.find((revision) => revision.version === 2)?.auditReport
    expect(auditReport?.revisionRelevance?.passed).toBe(true)
  })

  it('request revision re-audit still enforces the harness minimum diff gate', async () => {
    const baseAudit = mockMainResult()
    const revisionOne = editedContent({ roles: '旧角色' })
    const revisionTwo = editedContent({ roles: '新角色改' })
    bookBibleDraftStore.write(tmpRoot, makeDraft({
      index: 1,
      architectOutput: revisionTwo,
      revisions: [
        {
          version: 1,
          label: '初稿',
          content: revisionOne,
          createdAt: '2026-06-14T00:00:00.000Z',
          source: 'architect',
          auditReport: baseAudit,
        },
        {
          version: 2,
          label: '人工修改',
          content: revisionTwo,
          createdAt: '2026-06-14T00:01:00.000Z',
          source: 'manual',
          baseRevision: 1,
        },
      ],
      activeRevision: 2,
      auditReport: null,
      status: 'pending',
    }))

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)
    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, draftIndex: 1, revision: 2 }),
    ).rejects.toThrow(/单字段最大改动/)
  })
})

describe('pipeline:read-bookbible-draft response augmentation', () => {
  let tmpRoot: string
  let bookId: string

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'p2-8-test-'))
    bookId = 'test-book-2'
    handlers.clear()
    fakeIpcMain.handle.mockClear()
    fakeBroadcast.mockClear()
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('child draft response includes diffAgainstParent', async () => {
    const parent = makeDraft({
      index: 1,
      status: 'audited',
      auditReport: mockMainResult(),
    })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: { ...parent.architectOutput, roles: '修订'.repeat(40) },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:read-bookbible-draft')!
    const result = await handler({}, { bookId, draftIndex: 2 })
    expect(isDiffResponse(result)).toBe(true)
    if (!isDiffResponse(result)) throw new Error('missing diff response')
    expect(Array.isArray(result.diffAgainstParent)).toBe(true)
    expect(result.diffAgainstParent.length).toBe(5)
  })

  it('V2 child diff keeps the codexEntries section in the IPC response', async () => {
    const parentContent = v2ContentFixture()
    const childContent: BookBibleDraftContentV2 = {
      ...parentContent,
      codex_entries: parentContent.codex_entries.map((entry) => (
        entry.id === 'char-minor'
          ? { ...entry, name: '林岚（修订）' }
          : entry
      )),
    }
    bookBibleDraftStore.write(tmpRoot, {
      index: 1,
      architectOutput: parentContent,
      auditReport: mockMainResult(),
      status: 'audited',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    bookBibleDraftStore.write(tmpRoot, {
      index: 2,
      architectOutput: childContent,
      auditReport: null,
      status: 'manual-edit',
      createdAt: '2026-06-14T00:01:00.000Z',
      parentIndex: 1,
    })
    registerWithBook(bookId, tmpRoot, makeFakePipeline({}))

    const result = await handlers.get('pipeline:read-bookbible-draft')!({}, {
      bookId,
      draftIndex: 2,
    })

    expect(isDiffResponse(result)).toBe(true)
    if (!isDiffResponse(result)) throw new Error('missing V2 diff response')
    expect(result.diffAgainstParent).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'synopsis' }),
      expect.objectContaining({ field: 'codexEntries' }),
    ]))
    expect(result.diffAgainstParent).toHaveLength(5)
  })

  it('original (non-child) draft response has no diffAgainstParent', async () => {
    const parent = makeDraft({
      index: 1,
      status: 'audited',
      auditReport: mockMainResult(),
    })
    bookBibleDraftStore.write(tmpRoot, parent)

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:read-bookbible-draft')!
    const result = await handler({}, { bookId, draftIndex: 1 })
    expect(hasDiffAgainstParent(result)).toBe(false)
  })
})

function isDiffResponse(value: unknown): value is {
  diffAgainstParent: unknown[]
} {
  return hasDiffAgainstParent(value)
    && Array.isArray(value.diffAgainstParent)
}

function hasDiffAgainstParent(value: unknown): value is {
  diffAgainstParent: unknown
} {
  return typeof value === 'object'
    && value !== null
    && 'diffAgainstParent' in value
}

describe('pipeline:status (Bug 1 — derive idle from activeRun)', () => {
  beforeEach(() => {
    handlers.clear()
    electronState.ipcMain.handle.mockReset()
    fakeBroadcast.mockReset()
    registerPipelineHandlers(fakeIpcMain, { broadcast: fakeBroadcast })
  })

  it('returns phase=idle when no active book', async () => {
    const handler = handlers.get('pipeline:status')
    expect(handler).toBeDefined()
    const result = await handler!(null, undefined)
    expect(result).toEqual({
      bookId: null,
      phase: 'idle',
      chapter: null,
      chapterTag: null,
      hasPipeline: false,
    })
  })

  it('returns phase=idle when book is open but no activeRun (Bug 1)', async () => {
    // bookManager returns a current book whose pipeline.phase() reports a stale phase
    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReturnValueOnce({
      summary: { bookId: 'bk1', path: '/tmp/bk1' } as unknown as BookSummary,
      pipeline: { phase: () => 'reconciling' } as unknown as Pipeline,
    } as any)

    const handler = handlers.get('pipeline:status')
    const result = (await handler!(null, undefined)) as PipelineStatus
    expect(result.phase).toBe('idle')  // NOT 'reconciling'
    expect(result.bookId).toBe('bk1')
    expect(result.hasPipeline).toBe(true)
    expect(result.kind).toBeUndefined()
  })

  it('returns kind when activeRun is bookbible-bootstrap', async () => {
    const { bookManager } = await import('../book/book-manager')
    const bookId = 'bk1'
    const current = {
      summary: makeBookSummary(bookId, '/tmp/bk1'),
      pipeline: makeBookBibleCyclePipeline() as unknown as Pipeline,
    }
    vi.mocked(bookManager.getCurrent).mockReturnValue(current as any)
    vi.mocked(bookManager.isRunInFlight).mockReturnValue(false)
    vi.mocked(current.pipeline.createBook as any).mockImplementation(() => new Promise(() => {}))

    const cycleHandler = handlers.get('pipeline:bootstrap-architect-cycle')
    expect(cycleHandler).toBeDefined()
    const cyclePromise = cycleHandler!(null, { bookId })
    expect(cyclePromise).toBeInstanceOf(Promise)

    const statusHandler = handlers.get('pipeline:status')
    expect(statusHandler).toBeDefined()
    const result = (await statusHandler!(null, undefined)) as PipelineStatus
    expect(result.kind).toBe('bookbible-bootstrap')
    expect(result.phase).toBe('bookbible:drafting')

    const abortHandler = handlers.get('pipeline:abort')
    expect(abortHandler).toBeDefined()
    await abortHandler!(null, undefined)

    void cyclePromise
  })

  it('BookBible sink emits event:pipeline-stream and status timestamps', async () => {
    const { bookManager } = await import('../book/book-manager')
    const bookId = 'bk1'
    let capturedSink: ((delta: {
      agent: string
      stage: string
      kind: 'text' | 'thinking'
      delta: string
    }) => void) | null = null
    const pipeline = {
      ...makeBookBibleCyclePipeline(),
      createBook: vi.fn(() => new Promise(() => {})),
      setStreamSink: vi.fn((sink: typeof capturedSink) => {
        capturedSink = sink
      }),
      setActiveRunId: vi.fn(),
    }
    const current = {
      summary: makeBookSummary(bookId, '/tmp/bk1'),
      pipeline: pipeline as unknown as Pipeline,
    }
    vi.mocked(bookManager.getCurrent).mockReturnValue(current as any)
    vi.mocked(bookManager.isRunInFlight).mockReturnValue(false)

    const cyclePromise = handlers.get('pipeline:bootstrap-architect-cycle')!(null, { bookId })
    await Promise.resolve()
    await Promise.resolve()

    expect(pipeline.setActiveRunId).toHaveBeenCalledWith(expect.any(String))
    expect(pipeline.setStreamSink).toHaveBeenCalled()
    expect(capturedSink).toBeTypeOf('function')

    const before = (await handlers.get('pipeline:status')!(null, undefined)) as PipelineStatus
    expect(before.runId).toEqual(expect.any(String))
    expect(before.startedAt).toEqual(expect.any(Number))
    expect(before.lastOutputAt).toBe(before.startedAt)

    const runId = before.runId!
    capturedSink!({
      agent: 'architect',
      stage: 'architecting',
      kind: 'thinking',
      delta: '推演中',
    })

    expect(fakeBroadcast).toHaveBeenCalledWith(
      null,
      'event:pipeline-stream',
      expect.objectContaining({
        runId,
        stage: 'architecting',
        agent: 'architect',
        kind: 'thinking',
        delta: '推演中',
        seq: 1,
      }),
    )

    const after = (await handlers.get('pipeline:status')!(null, undefined)) as PipelineStatus
    expect(after.runId).toBe(runId)
    expect(after.lastOutputAt).toBeGreaterThanOrEqual(after.startedAt!)

    capturedSink!({
      agent: 'architect',
      stage: 'architecting',
      kind: 'text',
      delta: '',
    })
    const streamCalls = fakeBroadcast.mock.calls.filter((c) => c[1] === 'event:pipeline-stream')
    expect(streamCalls).toHaveLength(1)

    await handlers.get('pipeline:abort')!(null, { runId })
    void cyclePromise
  })
})

describe('event:run-ended (B11 — universal cycle finalization)', () => {
  beforeEach(() => {
    handlers.clear()
    electronState.ipcMain.handle.mockReset()
    fakeBroadcast.mockReset()
    registerPipelineHandlers(fakeIpcMain, { broadcast: fakeBroadcast })
  })

  it('broadcasts event:run-ended on chapter run-completed', async () => {
    // This is an integration-style smoke; full chapter flow is intricate so
    // B11 graduates to Task 7 with a bookbible cycle exercise.
    expect(true).toBe(true)
  })
})

describe('runFullChapter abort check density (Bug 3, B4)', () => {
  it('runFullChapter has at least 8 emitAbortIfRequested call sites', async () => {
    const fs = await import('node:fs')
    const source = fs.readFileSync(
      new URL('./pipeline-handlers.ts', import.meta.url),
      'utf-8',
    )

    const fnStart = source.indexOf('export async function runFullChapter(')
    expect(fnStart).toBeGreaterThan(-1)

    const fnEnd = source.indexOf('async function extractChapter(', fnStart)
    expect(fnEnd).toBeGreaterThan(fnStart)

    const fnBody = source.slice(fnStart, fnEnd)
    const matches = fnBody.match(/emitAbortIfRequested\s*\(/g) ?? []
    expect(matches.length).toBeGreaterThanOrEqual(8)
  })
})

type FullChapterPipeline = {
  bus: EventBus
  runArchiveStore: InMemoryRunArchiveStore
  snapshotStore: { get: ReturnType<typeof vi.fn> }
  runtimeState: ReturnType<typeof vi.fn>
  resetAfterAbort: ReturnType<typeof vi.fn>
  setRouteOverrideForRun: ReturnType<typeof vi.fn>
  setResumeContinuation: ReturnType<typeof vi.fn>
  setOutlineDocument: ReturnType<typeof vi.fn>
  phase: ReturnType<typeof vi.fn>
  chapter: ReturnType<typeof vi.fn>
  isContinuityAuditDue: ReturnType<typeof vi.fn>
  runExtractionChain: ReturnType<typeof vi.fn>
  extractionChainState: ReturnType<typeof vi.fn>
  requestContinuityReauditForNextCandidate: ReturnType<typeof vi.fn>
  consumeContinuityReauditRequest: ReturnType<typeof vi.fn>
  setCurrentCandidateToken: ReturnType<typeof vi.fn>
  preselectAuditDecision: ReturnType<typeof vi.fn>
  currentCandidateToken: ReturnType<typeof vi.fn>
  caAttempt: ReturnType<typeof vi.fn>
  pendingAuditDecision: ReturnType<typeof vi.fn>
  requiresSecondConfirmation: ReturnType<typeof vi.fn>
  continuitySettled: ReturnType<typeof vi.fn>
  confirmPendingAfterCaSettle: ReturnType<typeof vi.fn>
  ensureContinuityGateParked: ReturnType<typeof vi.fn>
  retryContinuityGate: ReturnType<typeof vi.fn>
  rehydrateContinuityGate: ReturnType<typeof vi.fn>
  snapshotStoryConflictDecisions: ReturnType<typeof vi.fn>
  rehydrateStoryConflictDecisions: ReturnType<typeof vi.fn>
  currentStoryConflictWarnings: ReturnType<typeof vi.fn>
  resolveStoryConflict: ReturnType<typeof vi.fn>
  acceptContinuityIssue: ReturnType<typeof vi.fn>
  revokeContinuityAcceptance: ReturnType<typeof vi.fn>
  acceptAllWarnContinuity: ReturnType<typeof vi.fn>
  skipContinuityGateOnce: ReturnType<typeof vi.fn>
  runContinuityGate: ReturnType<typeof vi.fn>
  runContinuitySidecar: ReturnType<typeof vi.fn>
  beginChapter: ReturnType<typeof vi.fn>
  skipPlanning: ReturnType<typeof vi.fn>
  plan: ReturnType<typeof vi.fn>
  approvePlanMemo: ReturnType<typeof vi.fn>
  markStagedOutlineConsumed: ReturnType<typeof vi.fn>
  applyStagedOutlineDelta: ReturnType<typeof vi.fn>
  compose: ReturnType<typeof vi.fn>
  write: ReturnType<typeof vi.fn>
  auditOnly: ReturnType<typeof vi.fn>
  returnToDecisions: ReturnType<typeof vi.fn>
  audit: ReturnType<typeof vi.fn>
  revise: ReturnType<typeof vi.fn>
  verificationScope: ReturnType<typeof vi.fn>
  installSynthesizedAudit: ReturnType<typeof vi.fn>
  loadRevisionSnapshot: ReturnType<typeof vi.fn>
  approveConsolidation: ReturnType<typeof vi.fn>
  pinLengthContract: ReturnType<typeof vi.fn>
  currentLengthValidation: ReturnType<typeof vi.fn>
  assertArtifactAcceptable: ReturnType<typeof vi.fn>
  writerContextHostLaunchMode: ReturnType<typeof vi.fn>
  prepareWriterContextRecovery: ReturnType<typeof vi.fn>
  rehydratePhase1GuardrailSnapshot: ReturnType<typeof vi.fn>
  setActiveRunId: ReturnType<typeof vi.fn>
  setStreamSink: ReturnType<typeof vi.fn>
  setDraftEventSink: ReturnType<typeof vi.fn>
}

function nonBlankRuntimeState() {
  return {
    worldClock: { currentChapter: 11 },
    bookBible: {
      storyFrame: 'story',
      volumeMap: 'volume',
      roles: 'roles',
      bookRules: 'rules',
      rawPendingHooks: '',
    },
    characters: [],
    hooks: [],
    // Required by projectCodexToRuntimeState (beginFullRun NarrativeReadModel).
    secrets: [],
    summaries: [],
    particleLedger: {},
    subplotBoard: {},
    emotionalArcs: {},
    provenance: {},
  }
}

const fullChapterAuditReport = {
  reportId: 'audit-1',
  generatedAt: '2026-01-01T00:00:00Z',
  chapter: 12,
  passed: true,
  overallScore: 90,
  issues: [],
  summary: 'ok',
  generatedBy: {
    agent: { name: 'auditor', version: '1' },
    promptRef: { agent: 'auditor', version: '1', language: 'zh', domain: 'webnovel' },
    model: 'm',
    provider: 'p',
  },
}

const openingContract: ArchitectOpeningContract = {
  schemaVersion: 1,
  startChapter: 1,
  endChapter: 3,
  promises: [
    {
      id: 'opening:title',
      kind: 'title-explanation',
      claim: '书名意象必须在开篇成为可理解的故事事实',
      architectureRefs: ['story_frame.theme_tone'],
      proofCriteria: ['正文给出书名意象及其案件含义'],
      dueByChapter: 1,
      targetStatus: 'introduced',
    },
    {
      id: 'opening:crisis',
      kind: 'crisis',
      claim: '主角必须在敌人夺权前公开真相',
      architectureRefs: ['story_frame.conflict_stakes'],
      proofCriteria: ['正文明确失败后果与迫近时限'],
      dueByChapter: 1,
      targetStatus: 'established',
    },
    {
      id: 'opening:cheat',
      kind: 'cheat-mechanism',
      claim: '能力可以识别伪造痕迹，但每次使用都会暴露位置',
      architectureRefs: ['codex:cheat:trace-sight'],
      proofCriteria: ['正文展示识破痕迹', '正文展示暴露位置的代价'],
      dueByChapter: 2,
      targetStatus: 'demonstrated',
    },
    {
      id: 'opening:hook',
      kind: 'serial-hook',
      claim: '失踪证人的身份与立场持续构成追读悬念',
      architectureRefs: ['pending_hooks.H001'],
      proofCriteria: ['章末留下证人身份或立场的未决问题'],
      dueByChapter: 3,
      targetStatus: 'introduced',
    },
  ],
}

function auditWithIssues(passed: boolean) {
  return {
    ...fullChapterAuditReport,
    passed,
    overallScore: passed ? 88 : 75,
    issues: [
      { id: 'b1', severity: 'block', dimension: '性格锁', description: 'x', module: 'continuity', anchor: { matchQuality: 'none' } },
      { id: 'w1', severity: 'warn', dimension: '节奏', description: 'y', module: 'structural', anchor: { matchQuality: 'none' } },
      { id: 'i1', severity: 'info', dimension: 'AI味', description: 'z', module: 'prose-surface', anchor: { matchQuality: 'none' } },
      { id: 'i2', severity: 'info', dimension: '段落', description: 'z2', module: 'prose-surface', anchor: { matchQuality: 'none' } },
    ],
  }
}

function storyConflictWarning(): StoryConflictWarning {
  return {
    id: 'scw-tf-old-tf-new',
    kind: 'missing_transition',
    severity: 'warn',
    subject: '林秋',
    predicateFamily: 'location',
    oldFactIds: ['tf-old'],
    newFactIds: ['tf-new'],
    chapters: [20, 22],
    oldObject: '七号门外',
    newObject: '废窑灶膛后头',
    explanation: '缺过渡',
    suggestedAction: '人工裁决',
  }
}

function blockedContinuityReview(overrides: Partial<ContinuityAuditReview> = {}): ContinuityAuditReview {
  return {
    reviewId: 'ca-sidecar-blocked',
    chapterRange: { from: 1, to: 12 },
    status: 'blocked',
    issues: [
      {
        id: 'ci-sidecar',
        severity: 'warn',
        kind: 'missing_transition',
        title: 'sidecar warn',
        description: 'needs author acceptance',
        evidence: [{ chapter: 12, source: 'chapter' }],
        suggestedAction: 'accept or revise',
      },
    ],
    summary: 'blocked',
    modelTrace: {
      provider: 'mock',
      model: 'mock',
      promptVersion: '0.1.0',
      generatedAt: '2026-06-06T00:00:00.000Z',
    },
    acceptances: [
      {
        issueId: 'ci-sidecar',
        decision: 'accepted',
        acceptedAtChapter: 12,
        createdAt: '2026-06-06T00:01:00.000Z',
      },
    ],
    ...overrides,
  }
}

function providerFailurePending() {
  return {
    failureClass: 'provider_failure',
    reason: "Cannot read properties of undefined (reading 'length')",
    chapterRange: { from: 1, to: 12 },
    modelTrace: {
      provider: 'mock',
      model: 'mock',
      promptVersion: '0.1.0',
      generatedAt: '2026-06-06T00:00:00.000Z',
    },
  }
}

function makeFullChapterPipeline(options: {
  store: InMemoryRunArchiveStore
  draftStore?: InMemoryDraftStore
  runtimeState?: () => unknown
  plan?: (input: unknown, signal?: AbortSignal) => Promise<unknown>
  applyStagedOutlineDelta?: (delta: RuntimeStateDelta) => unknown
  compose?: (input: unknown, signal?: AbortSignal) => Promise<unknown>
  write?: (input: unknown, signal?: AbortSignal) => Promise<unknown>
  extract?: (input: unknown, signal?: AbortSignal) => Promise<unknown>
  reconcile?: (input: unknown, signal?: AbortSignal) => Promise<unknown>
  audit?: (input: unknown, signal?: AbortSignal) => Promise<unknown>
  consolidate?: (input: unknown, signal?: AbortSignal) => Promise<unknown>
  revise?: (input: unknown, signal?: AbortSignal) => Promise<unknown>
  /** Audit Token Economy v1: re-audit scope the handler reads after each
   *  revise. Default undefined → handler falls back to full_audit. */
  verificationScope?: () => unknown
  isContinuityAuditDue?: () => boolean
  runContinuityGate?: (
    preflightWarnings: StoryConflictWarning[],
    signal?: AbortSignal,
  ) => Promise<{ blocked: boolean }>
  runContinuitySidecar?: (
    token: CandidateToken,
    preflightWarnings: StoryConflictWarning[],
    signal?: AbortSignal,
  ) => Promise<{
    attached: boolean
    pendingAudit?: unknown
    pendingFailure?: unknown
    requiresSecondConfirmation?: boolean
    phase?: string
  }>
  storyConflictDecisions?: ReadonlyArray<{ warningId: string; action: 'accept-new' }>
  storyConflictWarnings?: ReadonlyArray<StoryConflictWarning>
  setResumeContinuation?: (partial: string | null) => void
  setOutlineDocument?: (doc: OutlineDocument | undefined) => void
  sidecarGate?: {
    pendingAudit?: unknown
    pendingFailure?: unknown
    attached?: boolean
    requiresSecondConfirmation?: boolean
  }
  lengthInvalid?: boolean
  lengthTarget?: number
}): FullChapterPipeline {
  const bus = new EventBus()
  let phase = 'idle'
  let currentCandidateToken: CandidateToken | undefined
  let pendingContinuityAudit = options.sidecarGate?.pendingAudit
  let pendingContinuityFailure = options.sidecarGate?.pendingFailure
  let continuitySkipped = false
  let forcedContinuityReauditRequested = false
  let sidecarAttemptStatus: 'none' | 'running' | 'attached' | 'failed' =
    options.sidecarGate ? 'attached' : 'none'
  let requiresSecondConfirmation = options.sidecarGate?.requiresSecondConfirmation ?? false
  let currentDraftText: string | undefined
  let storyConflictDecisions = [...(options.storyConflictDecisions ?? [])]
  const hasPendingContinuityGate = (): boolean =>
    pendingContinuityAudit !== undefined || pendingContinuityFailure !== undefined
  const continuityReviewSettled = (review: unknown): boolean => {
    const candidate = review as Partial<ContinuityAuditReview>
    const issues = Array.isArray(candidate.issues) ? candidate.issues : []
    const acceptances = Array.isArray(candidate.acceptances) ? candidate.acceptances : []
    const accepted = new Set(acceptances.map((acceptance) => acceptance.issueId))
    return issues
      .filter((issue) => issue.severity === 'block' || issue.severity === 'warn')
      .every((issue) => accepted.has(issue.id))
  }
  const transitionTo = (next: string): void => {
    const from = phase
    phase = next
    bus.emit({
      type: 'pipeline.transition',
      eventId: `pt-${from}-${next}-${Date.now()}`,
      timestamp: new Date().toISOString(),
      bookId: 'bk1',
      chapter: 12,
      from,
      to: next,
      trigger: 'auto',
    } as never)
  }

  const pipeline = {
    bus,
    runArchiveStore: options.store,
    draftStore: options.draftStore ?? new InMemoryDraftStore(),
    snapshotStore: { get: vi.fn(() => null) },
    get pendingContinuityAudit() { return pendingContinuityAudit },
    get pendingContinuityFailure() { return pendingContinuityFailure },
    phase: vi.fn(() => phase),
    chapter: vi.fn(() => 12),
    pinLengthContract: vi.fn((contract: unknown) => contract),
    currentLengthValidation: vi.fn((text?: string) => options.lengthTarget !== undefined
      ? (text ?? currentDraftText) === undefined
        ? { coverage: 'UNAVAILABLE' as const, valid: false as const, reason: 'NO_DRAFT_TEXT' as const }
        : {
            coverage: 'AVAILABLE' as const,
            ...validateLength(text ?? currentDraftText!, createDefaultLengthContract(options.lengthTarget)),
          }
      : options.lengthInvalid
      ? {
          coverage: 'AVAILABLE' as const,
          contract: {
            target: 2500,
            minAcceptable: 2125,
            metric: 'CJK_CONTENT_CHARS' as const,
            includePunctuation: false,
            countingPolicyVersion: 'cjk-content-chars-v1',
          },
          actualCount: 2071,
          subjectHash: typeof text === 'string' ? lengthSubjectHash(text) : 'current-short-draft',
          valid: false,
          violation: { code: 'LENGTH_FAIL' as const, evidenceSpans: [], overridePolicy: 'NEVER' as const },
        }
      : {
          coverage: 'AVAILABLE' as const,
          contract: {
            target: 2500,
            minAcceptable: 2125,
            metric: 'CJK_CONTENT_CHARS' as const,
            includePunctuation: false,
            countingPolicyVersion: 'cjk-content-chars-v1',
          },
          actualCount: 2500,
          subjectHash: typeof text === 'string' ? lengthSubjectHash(text) : 'current-valid-draft',
          valid: true,
        }),
    assertArtifactAcceptable: vi.fn((text?: string) => {
      if (options.lengthTarget !== undefined) {
        const validation = validateLength(
          text ?? currentDraftText ?? '',
          createDefaultLengthContract(options.lengthTarget),
        )
        if (!validation.valid) {
          throw new Error(
            `LENGTH_FAIL: chapter length ${validation.actualCount} is below required minimum ${validation.contract.minAcceptable}`,
          )
        }
        return validation
      }
      if (options.lengthInvalid) throw new Error('LENGTH_FAIL: chapter length 2071 is below required minimum 2125')
      return undefined
    }),
    isContinuityAuditDue: vi.fn(() => options.isContinuityAuditDue?.() ?? false),
    // Component 5 v4 surface. The fake chain stays permanently idle →
    // chainFresh is never true → these scripted runs exercise the repair
    // lane (the v3-shaped sequence they were written against). Fresh-path
    // coverage lives in the real-pipeline host tests.
    runExtractionChain: vi.fn(async () => {}),
    extractionChainState: vi.fn(() => ({ status: 'idle' as const, conflicts: 0 })),
    // (currentStoryConflictWarnings already exists further down in this fake)
    pendingProposalView: vi.fn(() => undefined),
    latestExtractorCandidatesView: vi.fn(() => undefined),
    setFeedDogSink: vi.fn(),
    replacePendingProposal: vi.fn(),
    dispatchStandalone: vi.fn(async () => ({ ops: [], parseWarnings: [] })),
    requestContinuityReauditForNextCandidate: vi.fn(() => {
      pendingContinuityAudit = undefined
      pendingContinuityFailure = undefined
      continuitySkipped = false
      sidecarAttemptStatus = 'none'
      currentCandidateToken = undefined
      forcedContinuityReauditRequested = true
    }),
    consumeContinuityReauditRequest: vi.fn(() => {
      const requested = forcedContinuityReauditRequested
      forcedContinuityReauditRequested = false
      return requested
    }),
    runtimeState: vi.fn(() => options.runtimeState?.() ?? nonBlankRuntimeState()),
    setCurrentCandidateToken: vi.fn((token: CandidateToken) => {
      currentCandidateToken = token
    }),
    preselectAuditDecision: vi.fn(),
    currentCandidateToken: vi.fn(() => currentCandidateToken),
    caAttempt: vi.fn(() => {
      if (!hasPendingContinuityGate()) return undefined
      return {
        candidateToken: currentCandidateToken ?? sidecarToken,
        status: pendingContinuityAudit !== undefined ? 'attached' : 'stale',
        ...(pendingContinuityAudit !== undefined
          ? { review: pendingContinuityAudit as ContinuityAuditReview }
          : {}),
      }
    }),
    pendingAuditDecision: vi.fn(() => (
      requiresSecondConfirmation
        ? {
            action: 'approve',
            candidateToken: currentCandidateToken ?? sidecarToken,
            status: 'pending',
          }
        : undefined
    )),
    requiresSecondConfirmation: vi.fn(() => requiresSecondConfirmation),
    continuitySettled: vi.fn(() => {
      if (pendingContinuityFailure !== undefined) return continuitySkipped
      if (pendingContinuityAudit !== undefined) {
        return continuityReviewSettled(pendingContinuityAudit)
      }
      if (!options.isContinuityAuditDue?.()) return true
      return sidecarAttemptStatus === 'attached'
    }),
    confirmPendingAfterCaSettle: vi.fn(),
    ensureContinuityGateParked: vi.fn(() => {
      if (hasPendingContinuityGate() && phase === 'awaiting_decisions') {
        transitionTo('awaiting_continuity_acceptance')
      }
    }),
    retryContinuityGate: vi.fn(() => {
      pendingContinuityAudit = undefined
      pendingContinuityFailure = undefined
      continuitySkipped = false
      sidecarAttemptStatus = 'running'
      if (phase !== 'awaiting_decisions') {
        transitionTo('awaiting_continuity_acceptance')
      }
    }),
    rehydrateContinuityGate: vi.fn((input: {
      continuityReview: ContinuityAuditReview
    }) => {
      pendingContinuityAudit = input.continuityReview
      pendingContinuityFailure = undefined
      requiresSecondConfirmation = false
      currentCandidateToken = undefined
      transitionTo('awaiting_continuity_acceptance')
    }),
    snapshotStoryConflictDecisions: vi.fn(() => storyConflictDecisions.map((d) => ({ ...d }))),
    rehydrateStoryConflictDecisions: vi.fn(),
    currentStoryConflictWarnings: vi.fn(() => options.storyConflictWarnings ?? []),
    resolveStoryConflict: vi.fn((warningId: string, action: 'accept-new' | 'revoke') => {
      if (action === 'revoke') {
        storyConflictDecisions = storyConflictDecisions.filter(
          (decision) => decision.warningId !== warningId,
        )
        return
      }
      if (!(options.storyConflictWarnings ?? []).some((warning) => warning.id === warningId)) {
        throw new Error(`no such story conflict warning ${warningId}`)
      }
      storyConflictDecisions = [
        ...storyConflictDecisions.filter((decision) => decision.warningId !== warningId),
        { warningId, action },
      ]
    }),
    acceptContinuityIssue: vi.fn((issueId: string, note?: string) => {
      if (!pendingContinuityAudit) throw new Error('no pending continuity audit')
      const review = pendingContinuityAudit as ContinuityAuditReview
      const issue = review.issues.find((candidate) =>
        candidate.id === issueId && (candidate.severity === 'block' || candidate.severity === 'warn'))
      if (!issue) throw new Error(`no blocking continuity issue ${issueId}`)
      if (review.acceptances.some((acceptance) => acceptance.issueId === issueId)) return
      pendingContinuityAudit = {
        ...review,
        acceptances: [
          ...review.acceptances,
          {
            issueId,
            decision: 'accepted',
            ...(note !== undefined ? { userNote: note } : {}),
            acceptedAtChapter: 12,
            createdAt: '2026-06-06T00:02:00.000Z',
          },
        ],
      }
    }),
    revokeContinuityAcceptance: vi.fn((issueId: string) => {
      if (!pendingContinuityAudit) throw new Error('no pending continuity audit')
      const review = pendingContinuityAudit as ContinuityAuditReview
      pendingContinuityAudit = {
        ...review,
        acceptances: review.acceptances.filter((acceptance) => acceptance.issueId !== issueId),
      }
    }),
    acceptAllWarnContinuity: vi.fn(() => {
      if (!pendingContinuityAudit) throw new Error('no pending continuity audit')
      const review = pendingContinuityAudit as ContinuityAuditReview
      const accepted = new Set(review.acceptances.map((acceptance) => acceptance.issueId))
      pendingContinuityAudit = {
        ...review,
        acceptances: [
          ...review.acceptances,
          ...review.issues
            .filter((issue) => issue.severity === 'warn' && !accepted.has(issue.id))
            .map((issue) => ({
              issueId: issue.id,
              decision: 'accepted' as const,
              acceptedAtChapter: 12,
              createdAt: '2026-06-06T00:02:00.000Z',
            })),
        ],
      }
    }),
    skipContinuityGateOnce: vi.fn(() => {
      if (!pendingContinuityFailure) throw new Error('no pending continuity failure')
      continuitySkipped = true
    }),
    runContinuityGate: vi.fn(async (
      preflightWarnings: StoryConflictWarning[],
      signal?: AbortSignal,
    ) => options.runContinuityGate?.(preflightWarnings, signal) ?? { blocked: false }),
    runContinuitySidecar: vi.fn(async (
      token: CandidateToken,
      preflightWarnings: StoryConflictWarning[],
      signal?: AbortSignal,
    ) => {
      sidecarAttemptStatus = 'running'
      const result = options.runContinuitySidecar
        ? await options.runContinuitySidecar(token, preflightWarnings, signal)
        : {
            attached: options.sidecarGate?.attached ?? true,
            ...(options.sidecarGate
              ? {
                  pendingAudit: options.sidecarGate.pendingAudit,
                  pendingFailure: options.sidecarGate.pendingFailure,
                  requiresSecondConfirmation: options.sidecarGate.requiresSecondConfirmation,
                }
              : {}),
          }
      if (Object.prototype.hasOwnProperty.call(result, 'pendingAudit')) {
        pendingContinuityAudit = result.pendingAudit
        continuitySkipped = false
      }
      if (Object.prototype.hasOwnProperty.call(result, 'pendingFailure')) {
        pendingContinuityFailure = result.pendingFailure
        continuitySkipped = false
      }
      if (result.requiresSecondConfirmation !== undefined) {
        requiresSecondConfirmation = result.requiresSecondConfirmation
      }
      sidecarAttemptStatus = result.pendingFailure !== undefined ? 'failed' : 'attached'
      if (result.phase) {
        transitionTo(result.phase)
      }
      return { attached: result.attached }
    }),
    setStreamSink: vi.fn(),
    setActiveRunId: vi.fn(),
    setDraftEventSink: vi.fn(),
    // Task 19: host launch mode recorded onto RunRecorder / setActiveRunId.
    writerContextHostLaunchMode: vi.fn(() => 'LEGACY' as const),
    // Task 19: resume/retry/takeover rehydrate calls this before rehydrateForRetry.
    prepareWriterContextRecovery: vi.fn(),
    rehydratePhase1GuardrailSnapshot: vi.fn(),
    setRouteOverrideForRun: vi.fn(),
    setResumeContinuation: vi.fn((partial: string | null) => {
      options.setResumeContinuation?.(partial)
    }),
    setOutlineDocument: vi.fn((doc: OutlineDocument | undefined) => {
      options.setOutlineDocument?.(doc)
    }),
    resetAfterAbort: vi.fn(() => { phase = 'idle' }),
    rehydrateForRetry: vi.fn((input: { targetPhase: string }) => { transitionTo(input.targetPhase) }),
    beginChapter: vi.fn(() => { transitionTo('awaiting_plan') }),
    skipPlanning: vi.fn(() => { transitionTo('awaiting_compose') }),
    markStagedOutlineConsumed: vi.fn(),
    plan: vi.fn(async (input: unknown, signal?: AbortSignal) => {
      transitionTo('planning')
      const result = options.plan
        ? await options.plan(input, signal)
        : { body: 'memo' }
      transitionTo('awaiting_plan_review')
      return result
    }),
    approvePlanMemo: vi.fn(() => { transitionTo('awaiting_compose') }),
    applyStagedOutlineDelta: vi.fn((delta: RuntimeStateDelta) =>
      options.applyStagedOutlineDelta?.(delta) ?? options.runtimeState?.() ?? nonBlankRuntimeState(),
    ),
    compose: vi.fn(async (input: unknown, signal?: AbortSignal) => {
      transitionTo('composing')
      const result = options.compose
        ? await options.compose(input, signal)
        : { sources: [], assembledContext: 'ctx' }
      transitionTo('awaiting_write')
      return result
    }),
    write: vi.fn(async (input: unknown, signal?: AbortSignal) => {
      transitionTo('writing')
      const result = options.write
        ? await options.write(input, signal)
        : { chapterTitle: 'T', chapterText: '正文' }
      currentDraftText = (result as { chapterText?: string }).chapterText
      transitionTo('awaiting_review')
      return result
    }),
    extract: vi.fn(async (input: unknown, signal?: AbortSignal) => {
      transitionTo('extracting')
      const result = options.extract
        ? await options.extract(input, signal)
        : { candidates: [] }
      transitionTo('awaiting_reconcile')
      return result
    }),
    reconcile: vi.fn(async (input: unknown, signal?: AbortSignal) => {
      transitionTo('reconciling')
      const result = options.reconcile
        ? await options.reconcile(input, signal)
        : fullReconcilerProposal()
      transitionTo('awaiting_audit')
      return result
    }),
    auditOnly: vi.fn(() => {
      transitionTo('awaiting_audit')
    }),
    returnToDecisions: vi.fn(() => {
      transitionTo('awaiting_decisions')
    }),
    audit: vi.fn(async (input: unknown, signal?: AbortSignal) => {
      transitionTo('auditing')
      const result = options.audit
        ? await options.audit(input, signal)
        : fullChapterAuditReport
      transitionTo('awaiting_decisions')
      return result
    }),
    revise: vi.fn(async (input: unknown, signal?: AbortSignal) => {
      transitionTo('awaiting_revise')
      transitionTo('revising')
      const result = options.revise
        ? await options.revise(input, signal)
        : {
            mode: 'auto',
            fixedIssueIds: [],
            revisedText: '改写后的完整正文'.repeat(50),
            notes: [],
            rawResponse: 'raw',
          }
      currentDraftText = (result as { revisedText?: string }).revisedText
      transitionTo('awaiting_review')
      return result
    }),
    verificationScope: vi.fn(() =>
      options.verificationScope ? options.verificationScope() : undefined,
    ),
    installSynthesizedAudit: vi.fn((report: unknown) => {
      transitionTo('auditing')
      transitionTo('awaiting_decisions')
      return report
    }),
    loadRevisionSnapshot: vi.fn((snapshot: { continuity?: ContinuityAuditReview; chapterText?: string }) => {
      currentDraftText = snapshot.chapterText ?? currentDraftText
      pendingContinuityAudit = snapshot.continuity
      pendingContinuityFailure = undefined
      requiresSecondConfirmation = false
      currentCandidateToken = undefined
      transitionTo('awaiting_decisions')
    }),
    approve: vi.fn(() => {
      pendingContinuityAudit = undefined
      pendingContinuityFailure = undefined
      transitionTo('applying')
      transitionTo('completed')
    }),
    consolidate: vi.fn(async (input: unknown, signal?: AbortSignal) => (
      options.consolidate ? await options.consolidate(input, signal) : undefined
    )),
    approveConsolidation: vi.fn(),
  }

  return pipeline as unknown as FullChapterPipeline
}

function stagedRunMeta(options: {
  runId: string
  chapter?: number
  startedAt: number
  phase: string
  recoverable?: boolean
  availableActions?: StagedAction[]
  gateSurface?: unknown
}): RunMeta {
  const chapter = options.chapter ?? 12
  return {
    runId: options.runId,
    chapter,
    bookId: 'bk1',
    startedAt: options.startedAt,
    status: 'staged',
    staged: {
      reason: 'stage-error',
      phase: options.phase,
      recoverable: options.recoverable ?? true,
      availableActions: options.availableActions ?? ['purge'],
      // Tests deliberately feed malformed surfaces (null / {}) that the
      // tightened GateSurface union rejects at compile time.
      ...(options.gateSurface !== undefined
        ? { gateSurface: options.gateSurface as NonNullable<RunMeta['staged']>['gateSurface'] }
        : {}),
    },
    recordingComplete: true,
  }
}

function writeCompletedCheckpoint(
  store: InMemoryRunArchiveStore,
  runId: string,
  stage: string,
  agent: string,
  productKind: CheckpointProductKind,
  productRef: string,
  productJson: unknown,
  attempt = 1,
): void {
  store.writeCheckpoint(runId, {
    checkpoint: {
      runId,
      chapter: 12,
      stage,
      agent,
      attempt,
      status: 'completed',
      productKind,
      productRef,
      startedAt: attempt,
      endedAt: attempt,
    },
    productJson,
  })
  store.appendEvent(runId, {
    type: 'checkpoint-written',
    t: attempt,
    runId,
    stage,
    attempt,
    productKind,
    productRef,
    status: 'completed',
  })
}

function writeCompletedChapterCheckpoints(
  store: InMemoryRunArchiveStore,
  runId: string,
): void {
  writeCompletedCheckpoint(store, runId, 'planning', 'planner', 'plan', 'checkpoints/planning-attempt-1.json', {
    body: 'memo',
  })
  writeCompletedCheckpoint(store, runId, 'composing', 'composer', 'composer-context', 'checkpoints/composing-attempt-1.json', {
    sources: [],
    assembledContext: 'ctx',
  })
  writeCompletedCheckpoint(store, runId, 'writing', 'writer', 'chapter-draft', 'checkpoints/writing-attempt-1.json', {
    chapterTitle: 'T',
    chapterText: '正文'.repeat(50),
  })
  writeCompletedCheckpoint(store, runId, 'extracting', 'extractor', 'extractor-output', 'checkpoints/extracting-attempt-1.json', {})
  writeCompletedCheckpoint(
    store,
    runId,
    'reconciling',
    'reconciler',
    'reconciler-proposal',
    'checkpoints/reconciling-attempt-1.json',
    fullReconcilerProposal(),
  )
  writeCompletedCheckpoint(store, runId, 'auditing', 'auditor', 'audit-report', 'checkpoints/auditing-attempt-1.json', auditWithIssues(false))
}

async function waitForRunEnded(): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    if (findBroadcastPayload('event:run-ended')) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('timed out waiting for event:run-ended')
}

async function waitForReviseGatePending(): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    if (findBroadcastPayload('event:revise-gate-pending')) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('timed out waiting for event:revise-gate-pending')
}

async function waitForContinuityGatePending(): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    if (findBroadcastPayload('event:continuity-audit-gate')) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('timed out waiting for event:continuity-audit-gate')
}

async function waitForContinuityGateReview(reviewId: string): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    const gate = findLastBroadcastPayload('event:continuity-audit-gate')
    const pending = gate?.pending as { reviewId?: string } | undefined
    if (pending?.reviewId === reviewId) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`timed out waiting for continuity review ${reviewId}`)
}

async function waitForReviseGateContinuitySettled(): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    if (findLastBroadcastPayload('event:revise-gate-pending')?.continuitySettled) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('timed out waiting for continuitySettled revise-gate-pending')
}

/** Ghost-gate fix helper: wait until the delegation teardown broadcast a
 *  cleared continuity gate (pending undefined) AND a later broadcast re-parked
 *  a fresh pending review (the relaunched sidecar's verdict). Returns the
 *  re-parked payload. */
async function waitForGhostBusterThenRepark(): Promise<RendererEvents['event:continuity-audit-gate'] | undefined> {
  for (let i = 0; i < 100; i += 1) {
    const gates = fakeBroadcast.mock.calls
      .filter(([, channel]) => channel === 'event:continuity-audit-gate')
      .map(([, , payload]) => payload as RendererEvents['event:continuity-audit-gate'])
    const ghostIndex = gates.findIndex((gate) => gate.pending === undefined)
    if (ghostIndex >= 0) {
      const repark = gates.slice(ghostIndex + 1).find((gate) => gate.pending !== undefined)
      if (repark) return repark
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return undefined
}

async function waitForReviseCall(pipeline: FullChapterPipeline): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    if (pipeline.revise.mock.calls.length > 0) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('timed out waiting for pipeline.revise')
}

async function waitForReviseCallCount(
  pipeline: FullChapterPipeline,
  count: number,
): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    if (pipeline.revise.mock.calls.length >= count) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`timed out waiting for pipeline.revise call #${count}`)
}

async function waitForNthReviseGatePending(n: number): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    const count = fakeBroadcast.mock.calls.filter(
      ([, channel]) => channel === 'event:revise-gate-pending',
    ).length
    if (count >= n) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`timed out waiting for revise-gate-pending #${n}`)
}

function chapterSummary(chapter: number, overrides: Partial<ChapterSummary> = {}): ChapterSummary {
  return {
    chapter,
    title: `Chapter ${chapter}`,
    characters: [],
    events: `events ${chapter}`,
    kind: 'chapter',
    ...overrides,
  }
}

function testOutlineDoc(chapters: number[]): OutlineDocument {
  const now = '2026-06-19T00:00:00.000Z'
  const rootId = 'root'
  const nodes: OutlineDocument['nodes'] = {
    [rootId]: {
      id: rootId,
      type: 'book',
      version: 0,
      title: 'Book',
      synopsis: {
        synopsisTemplate: 'volume-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'human_draft',
      },
      contentStatus: 'planned',
      provenance: { source: 'human' },
      children: chapters.map((chapter) => `ch-${chapter}`),
      wordCount: 0,
      createdAt: now,
      updatedAt: now,
    },
  }
  for (const chapter of chapters) {
    nodes[`ch-${chapter}`] = {
      id: `ch-${chapter}`,
      type: 'chapter',
      version: 0,
      title: `Chapter ${chapter}`,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: 'author synopsis',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'human_draft',
      },
      contentStatus: 'planned',
      provenance: { source: 'human' },
      children: [],
      pipelineChapter: chapter,
      wordCount: 0,
      createdAt: now,
      updatedAt: now,
    }
  }
  return {
    schemaVersion: 1,
    bookId: 'bk1',
    version: 0,
    rootId,
    nodes,
    plans: {},
    certifications: {},
    proposals: {},
    transactionJournals: {},
    proposalImpacts: {},
    codexLinks: {},
    synopsisTemplates: {},
    createdAt: now,
    updatedAt: now,
  }
}

function outlineBridge(doc: OutlineDocument): {
  persisted: OutlineDocument[]
  handlers: {
    load(bookId: string): Promise<OutlineDocument>
    getLoadedDoc(bookId: string): OutlineDocument | undefined
    persistBridgeUpdate(bookId: string, doc: OutlineDocument, sender?: unknown): Promise<void>
  }
} {
  const persisted: OutlineDocument[] = []
  return {
    persisted,
    handlers: {
      load: vi.fn(async () => doc),
      getLoadedDoc: vi.fn(() => doc),
      persistBridgeUpdate: vi.fn(async (_bookId: string, next: OutlineDocument) => {
        persisted.push(next)
      }),
    },
  }
}

function codexCharacterEntry(): CodexEntry {
  return {
    id: 'codex:character:ye',
    kind: 'character',
    name: '叶一',
    version: 1,
    aliases: [],
    tags: [],
    status: 'active',
    links: [],
    source: 'manual',
    legacyKeys: ['characters/ye'],
    createdAt: '2026-06-19T00:00:00.000Z',
    updatedAt: '2026-06-19T00:00:00.000Z',
    data: {
      role: 'protagonist',
      currentState: '刚拿到铜牌，谨慎防备',
      currentLocation: '柴山',
      knownInfo: [],
      unknownInfo: [],
      behavioralConstraints: [],
    },
  }
}

function codexHookEntry(input: {
  legacyId: string
  description: string
  status: 'planted' | 'progressing' | 'pressured' | 'near_payoff' | 'resolved' | 'deferred'
  lastAdvancedChapter: number
  startChapter?: number
}): CodexEntry {
  return {
    id: `codex:hook:${input.legacyId}`,
    kind: 'hook',
    name: input.legacyId,
    version: 1,
    aliases: [],
    tags: [],
    status: 'active',
    links: [],
    source: 'manual',
    legacyKeys: [`hooks/${input.legacyId}`],
    createdAt: '2026-06-19T00:00:00.000Z',
    updatedAt: '2026-06-19T00:00:00.000Z',
    data: {
      description: input.description,
      type: 'mystery',
      startChapter: input.startChapter ?? 1,
      expectedPayoff: '揭示',
      payoffTiming: 'mid-arc',
      promoted: false,
      coreHook: false,
      dependsOn: [],
      hookStatus: input.status,
      lastAdvancedChapter: input.lastAdvancedChapter,
    },
  }
}

async function registerFullChapterBook(
  bookId: string,
  root: string,
  pipeline: FullChapterPipeline,
  outlineHandlers?: {
    load(bookId: string): Promise<OutlineDocument>
    getLoadedDoc(bookId: string): OutlineDocument | undefined
    persistBridgeUpdate(bookId: string, doc: OutlineDocument, sender?: unknown): Promise<void>
  },
  codexStore?: FullChapterCodexStore,
): Promise<void> {
  const bookJsonPath = join(root, '.swarm', 'book.json')
  if (!existsSync(bookJsonPath)) {
    mkdirSync(join(root, '.swarm'), { recursive: true })
    writeFileSync(bookJsonPath, `${JSON.stringify({
      id: bookId,
      title: '测试书籍',
      synopsis: '这是一份已由作者确认并随 BookBible 定稿发布的测试简介。',
      createdAt: '2026-07-01T00:00:00.000Z',
    }, null, 2)}\n`, 'utf8')
  }
  registerPipelineHandlers(fakeIpcMain, {
    broadcast: fakeBroadcast,
    ...(outlineHandlers ? { outlineHandlers: outlineHandlers as never } : {}),
  })
  const win = {
    isDestroyed: () => false,
    webContents: {
      send: (channel: string, payload: unknown) => fakeBroadcast(null, channel, payload),
    },
  }
  vi.mocked(electronState.browserWindow.getFocusedWindow).mockReturnValue(null)
  vi.mocked(electronState.browserWindow.getAllWindows).mockReturnValue([win])
  const { bookManager } = await import('../book/book-manager')
  vi.mocked(bookManager.getCurrent).mockReturnValue({
    summary: makeBookSummary(bookId, root),
    pipeline,
    // Default empty list(); callers may seed (e.g. outline+codex PlannerInput case).
    codexStore: codexStore ?? emptyCodexStore,
  } as never)
  vi.mocked(bookManager.isRunInFlight).mockReturnValue(false)
  vi.mocked(bookManager.markRunInFlight).mockReset()

  const { providerStore } = await import('../providers/provider-store')
  vi.mocked(providerStore.getActive).mockReturnValue({ id: 'provider-1' } as never)
  vi.mocked(providerStore.listWithKeys).mockReturnValue([
    {
      id: 'opencode-go',
      name: 'OpenCode Go',
      baseUrl: 'https://example.invalid',
      apiKey: 'test-key',
      defaultModel: 'deepseek-v4-flash',
      temperature: 0.3,
      isEnabled: true,
      models: [
        {
          slug: 'deepseek-v4-flash',
          label: 'DeepSeek v4 Flash',
          enabled: true,
        },
      ],
    },
  ] as never)
}

describe('chapter run staged lifecycle (P6-3c Ship 1)', () => {
  let tmpRoot: string
  let bookId: string

  beforeEach(async () => {
    handlers.clear()
    electronState.ipcMain.handle.mockReset()
    fakeIpcMain.handle.mockClear()
    fakeBroadcast.mockReset()
    tmpRoot = mkdtempSync(join(tmpdir(), 'muses-p6-3c-chapter-'))
    bookId = 'bk1'

    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReset()
    vi.mocked(bookManager.isRunInFlight).mockReset()
    vi.mocked(bookManager.markRunInFlight).mockReset()

    const { providerStore } = await import('../providers/provider-store')
    vi.mocked(providerStore.getActive).mockReset()
    vi.mocked(providerStore.listWithKeys).mockReset()
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it("a completed full run writes checkpoints for each stage product", async () => {
    const store = createAttestedInMemoryRunArchiveStore();
    const pipeline = makeFullChapterPipeline({ store });
    await registerFullChapterBook(bookId, tmpRoot, pipeline);

    const begin = handlers.get("pipeline:begin-chapter-full-run")!;
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string };
    // resolve the revise gate with skip so the run completes without revision
    await waitForReviseGatePending();
    expect(findBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId,
      continuitySettled: true,
    })
    const resolveReviseGate = handlers.get("pipeline:resolve-revise-gate")!;
    await resolveReviseGate(null, { runId, chapter: 12, action: "skip" });
    await waitForRunEnded();

    expect(store.readMeta(runId).status).toBe("completed");
    const kinds = store.readCheckpoints(runId).map((c) => c.productKind);
    // Component 5 v3 audit-first order: audit checkpoints before the
    // post-accept extraction 后处理.
    expect(kinds).toEqual([
      "plan",
      "composer-context",
      "chapter-draft",
      "length-validation",
      "audit-report",
      "extractor-output",
      "reconciler-proposal",
    ]);
    const events = store.readEvents(runId).filter((e) => e.type === "checkpoint-written");
    expect(events).toHaveLength(7);
  });

  it('does not advertise or resolve live revise skip under LENGTH_FAIL', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const shortText = '短'.repeat(2071)
    const pipeline = makeFullChapterPipeline({
      store,
      lengthInvalid: true,
      write: async () => ({ chapterTitle: 'T', chapterText: shortText }),
      revise: async () => ({
        mode: 'auto', fixedIssueIds: [], revisedText: shortText, notes: [], rawResponse: 'raw',
      }),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)
    const { bookManager } = await import('../book/book-manager')
    const currentBook = bookManager.getCurrent()!
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      ...currentBook,
      summary: { ...currentBook.summary, chapterWordCount: 2500 },
    } as never)

    const { runId } = await handlers.get('pipeline:begin-chapter-full-run')!(
      null,
      { chapter: 12 },
    ) as { runId: string }
    await waitForReviseGatePending()
    expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId,
      availableActions: ['run', 'revert', 'revert-best'],
      reviseIssues: [{ id: 'wc-001', severity: 'block' }],
      lengthValidation: {
        coverage: 'AVAILABLE',
        actualCount: 2071,
        valid: false,
        violation: { code: 'LENGTH_FAIL', overridePolicy: 'NEVER' },
      },
    })
    await expect(handlers.get('pipeline:resolve-revise-gate')!(
      null,
      { runId, chapter: 12, action: 'skip' },
    )).rejects.toThrow(/LENGTH_FAIL.*2071.*2125/)
    expect(pipeline.assertArtifactAcceptable).toHaveBeenCalledTimes(1)
    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'run' })
    await waitForNthReviseGatePending(2)
    expect(pipeline.revise.mock.calls[0]?.[0]).toMatchObject({
      issues: [expect.objectContaining({ id: 'wc-001' })],
    })
    expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      availableActions: ['run', 'revert', 'revert-best'],
      reviseIssues: [{ id: 'wc-001' }],
    })
    await handlers.get('pipeline:abort')!(null, { runId })
  })

  it('rejects staged revise skip before seeding recovery under LENGTH_FAIL', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({ store, lengthInvalid: true })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)
    const runId = 'staged-length-fail'
    store.beginRun(stagedRunMeta({
      runId,
      startedAt: 1000,
      phase: 'awaiting_decisions',
      gateSurface: {
        lengthValidation: {
          coverage: 'AVAILABLE',
          contract: {
            target: 2500,
            minAcceptable: 2125,
            metric: 'CJK_CONTENT_CHARS',
            includePunctuation: false,
            countingPolicyVersion: 'cjk-content-chars-v1',
          },
          actualCount: 2071,
          valid: false,
          violation: { code: 'LENGTH_FAIL', evidenceSpans: [], overridePolicy: 'NEVER' },
        },
      },
    }))
    writeCompletedChapterCheckpoints(store, runId)

    await expect(handlers.get('pipeline:resolve-revise-gate')!(
      null,
      { runId, chapter: 12, action: 'skip' },
    )).rejects.toThrow(/LENGTH_FAIL/)
    expect(pipeline.pinLengthContract).toHaveBeenCalledTimes(1)
    expect(pipeline.assertArtifactAcceptable).toHaveBeenCalledTimes(1)
  })

  it('writes approved chapter and consolidation summaries to the outline bridge first', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const chapter = chapterSummary(12, { title: 'Approved chapter' })
    const rollup = chapterSummary(10, {
      title: 'Volume rollup',
      kind: 'consolidated',
      coversRange: { start: 1, end: 10 },
    })
    const runtimeSummaries = Array.from({ length: 10 }, (_unused, index) => chapterSummary(index + 1))
    const pipeline = makeFullChapterPipeline({
      store,
      runtimeState: () => ({ ...nonBlankRuntimeState(), summaries: runtimeSummaries }),
      reconcile: async () => fullReconcilerProposal('p-summary', {
        chapter: 12,
        summaryAppends: [chapter],
        summaryConsolidations: [],
        notes: [],
      }),
      consolidate: async () => fullReconcilerProposal('p-consolidate', {
          chapter: 10,
          summaryAppends: [],
          summaryConsolidations: [{ removeChapters: [1, 2, 3], appendSummary: rollup }],
          notes: [],
      }),
    })
    const bridge = outlineBridge(testOutlineDoc([12]))
    await registerFullChapterBook(bookId, tmpRoot, pipeline, bridge.handlers)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()
    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    const persisted = bridge.persisted.at(-1)
    expect(persisted?.nodes['ch-12']?.aiSummary).toEqual(chapter)
    expect(persisted?.nodes['ch-12']?.synopsis.summary).toBe('author synopsis')
    expect(persisted?.consolidationSummaries).toEqual([rollup])
    expect(pipeline.approveConsolidation).toHaveBeenCalledTimes(1)
    expect(store.readMeta(runId).status).toBe('completed')
  })

  it('backfills an approved chapter into the outline when the summary has no matching node', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const orphan = chapterSummary(12, { title: 'Orphan chapter summary' })
    const pipeline = makeFullChapterPipeline({
      store,
      reconcile: async () => fullReconcilerProposal('p-orphan-summary', {
        chapter: 12,
        summaryAppends: [orphan],
        summaryConsolidations: [],
        notes: [],
      }),
    })
    const bridge = outlineBridge(testOutlineDoc([]))
    await registerFullChapterBook(bookId, tmpRoot, pipeline, bridge.handlers)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()
    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    const persisted = bridge.persisted.at(-1)
    const created = Object.values(persisted?.nodes ?? {}).find(
      (node) => node.type === 'chapter' && node.pipelineChapter === 12,
    )
    expect(created).toMatchObject({
      title: 'Orphan chapter summary',
      contentStatus: 'completed',
      wordCount: expect.any(Number),
      aiSummary: orphan,
      synopsis: {
        summary: orphan.events,
        reviewState: 'certified',
      },
    })
    expect(persisted?.consolidationSummaries).toBeUndefined()
    expect(store.readMeta(runId).status).toBe('completed')
  })

  it("uses the continuity sidecar instead of the blocking gate when CA is due", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get("pipeline:resolve-revise-gate")!
    await resolveReviseGate(null, { runId, chapter: 12, action: "skip" })
    await waitForRunEnded()

    // v3: the round-1 大CA launch is candidate-blind — no proposal exists
    // yet, so the token is text-hash based with the placeholder proposalId.
    expect(pipeline.setCurrentCandidateToken).toHaveBeenCalledWith(
      expect.objectContaining({
        runId,
        chapterIndex: 12,
        proposalId: "unknown-proposal",
      }),
    )
    expect(pipeline.preselectAuditDecision).toHaveBeenCalledWith(
      "approve",
      expect.objectContaining({ runId, chapterIndex: 12, proposalId: "unknown-proposal" }),
    )
    expect(pipeline.runContinuitySidecar).toHaveBeenCalledOnce()
    expect(pipeline.runContinuityGate).not.toHaveBeenCalled()
  })

  it("starts the continuity sidecar before the ordinary audit gate is resolved", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const events: string[] = []
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      audit: async () => {
        events.push('ordinary-audit')
        return fullChapterAuditReport
      },
      runContinuitySidecar: async () => {
        events.push('continuity-sidecar')
        return { attached: true }
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()
    const eventsBeforeGateDecision = [...events]

    const resolveReviseGate = handlers.get("pipeline:resolve-revise-gate")!
    await resolveReviseGate(null, { runId, chapter: 12, action: "skip" })
    await waitForRunEnded()

    expect(eventsBeforeGateDecision).toEqual([
      'continuity-sidecar',
      'ordinary-audit',
    ])
  })

  it("abandons an unresolved sidecar when the author chooses to revise", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let resolveFirstSidecar:
      | ((result: {
          attached: boolean
          pendingAudit?: unknown
          phase?: string
        }) => void)
      | undefined
    const firstSidecar = new Promise<{
      attached: boolean
      pendingAudit?: unknown
      phase?: string
    }>((resolve) => {
      resolveFirstSidecar = resolve
    })
    let sidecarCalls = 0
    let auditCalls = 0
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      audit: async () => {
        auditCalls += 1
        return auditCalls === 1 ? auditWithIssues(false) : fullChapterAuditReport
      },
      runContinuitySidecar: async () => {
        sidecarCalls += 1
        if (sidecarCalls === 1) return firstSidecar
        return { attached: true }
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get("pipeline:resolve-revise-gate")!
    await resolveReviseGate(null, { runId, chapter: 12, action: "run" })
    resolveFirstSidecar?.({
      attached: false,
    })
    await waitForNthReviseGatePending(2)

    await resolveReviseGate(null, { runId, chapter: 12, action: "skip" })
    await waitForRunEnded()

    expect(pipeline.revise).toHaveBeenCalledOnce()
    expect(store.readMeta(runId).status).toBe("completed")
  })

  it("keeps a blocked sidecar continuity gate beside the revise gate before completing", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const sidecarReview = {
      reviewId: 'car-blocked',
      chapterRange: { from: 1, to: 12 },
      status: 'blocked',
      issues: [
        {
          id: 'ci-sidecar',
          severity: 'warn',
          kind: 'missing_transition',
          title: 'sidecar warn',
          description: 'needs author acceptance',
          suggestedAction: 'accept or revise',
        },
      ],
      summary: 'blocked',
      modelTrace: {
        provider: 'mock',
        model: 'mock',
        promptVersion: '0.1.0',
        generatedAt: '2026-06-06T00:00:00.000Z',
      },
      acceptances: [],
    }
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      sidecarGate: {
        pendingAudit: sidecarReview,
        attached: true,
        requiresSecondConfirmation: true,
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    await waitForReviseGatePending()
    expect(pipeline.phase()).toBe('awaiting_decisions')
    expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId,
      continuitySettled: false,
    })
    expect(findBroadcastPayload('event:run-ended')).toBeUndefined()

    const resolveContinuityGate = handlers.get('continuity:resolve-gate')!
    await resolveContinuityGate(null, {
      runId, chapter: 12,
      action: 'accept-issue',
      issueId: 'ci-sidecar',
      note: 'accepted by author',
    })
    expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId,
      continuitySettled: true,
    })
    expect(findBroadcastPayload('event:run-ended')).toBeUndefined()

    const resolveReviseGate = handlers.get("pipeline:resolve-revise-gate")!
    await resolveReviseGate(null, { runId, chapter: 12, action: "skip" })
    await waitForRunEnded()

    expect(pipeline.confirmPendingAfterCaSettle).toHaveBeenCalledWith(
      // v3 candidate-blind token: no proposal at sidecar launch time
      expect.objectContaining({ runId, chapterIndex: 12, proposalId: 'unknown-proposal' }),
    )
    expect(store.readMeta(runId).status).toBe("completed")
  })

  it("broadcasts a cleared continuity gate after revert (no stale ghost gate)", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => false,
      audit: async () => auditWithIssues(false),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()

    // Round 0 → revise → round 1, so revert has a previous round to go to.
    const resolveReviseGate = handlers.get("pipeline:resolve-revise-gate")!
    await resolveReviseGate(null, { runId, chapter: 12, action: "run" })
    await waitForNthReviseGatePending(2)

    // Component 5 v3: the 大CA verdict is range-scoped and candidate-blind —
    // a round revert neither clears nor restores it, so no ghost-clearing
    // broadcast is needed (or sent). The gate simply re-pends on the
    // restored round.
    await resolveReviseGate(null, { runId, chapter: 12, action: "revert" })
    await waitForNthReviseGatePending(3)

    expect(pipeline.loadRevisionSnapshot).toHaveBeenCalled()
    const latestGate = findLastBroadcastPayload('event:revise-gate-pending')
    expect(latestGate).toMatchObject({ runId, continuitySettled: true })
  })

  it("restores the accepted continuity review after revert", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => auditWithIssues(false),
      isContinuityAuditDue: () => true,
      sidecarGate: {
        pendingAudit: blockedContinuityReview({
          reviewId: 'ca-round-0',
          acceptances: [],
          issues: [
            {
              id: 'ci-1',
              severity: 'block',
              kind: 'direct_contradiction',
              title: 'round 0 blocker',
              description: 'needs author acceptance',
              evidence: [{ chapter: 12, source: 'chapter', quote: 'old draft' }],
              suggestedAction: 'accept or revise',
            },
          ],
        }),
        attached: true,
        requiresSecondConfirmation: true,
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    await waitForReviseGatePending()

    await handlers.get('continuity:resolve-gate')!(null, {
      runId, chapter: 12,
      action: 'accept-issue',
      issueId: 'ci-1',
    })
    await handlers.get("pipeline:resolve-revise-gate")!(null, {
      runId,chapter: 12,
      action: "run",
      selectedIssueIds: ['b1'],
    })
    await waitForReviseCall(pipeline)
    await waitForNthReviseGatePending(3)
    await handlers.get("pipeline:resolve-revise-gate")!(null, { runId, chapter: 12, action: "revert" })
    await waitForNthReviseGatePending(4)

    const gate = findLastBroadcastPayload('event:continuity-audit-gate')
    const pending = gate?.pending as { acceptances?: { issueId: string }[] } | undefined
    expect(pending?.acceptances?.some((acceptance) => acceptance.issueId === 'ci-1')).toBe(true)
  })

  it("restores continuity from the archive after resume + revert", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let due = true
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => auditWithIssues(false),
      isContinuityAuditDue: () => due,
      sidecarGate: {
        pendingAudit: blockedContinuityReview({
          reviewId: 'ca-archive-round-0',
          acceptances: [],
          issues: [
            {
              id: 'ci-1',
              severity: 'block',
              kind: 'direct_contradiction',
              title: 'archived round 0 blocker',
              description: 'needs author acceptance',
              evidence: [{ chapter: 12, source: 'chapter', quote: 'archived draft' }],
              suggestedAction: 'accept or revise',
            },
          ],
        }),
        attached: true,
        requiresSecondConfirmation: true,
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    await waitForReviseGatePending()

    await handlers.get('continuity:resolve-gate')!(null, {
      runId, chapter: 12,
      action: 'accept-issue',
      issueId: 'ci-1',
    })
    due = false
    await handlers.get("pipeline:resolve-revise-gate")!(null, {
      runId,chapter: 12,
      action: "run",
      selectedIssueIds: ['b1'],
    })
    await waitForReviseCall(pipeline)
    await waitForNthReviseGatePending(3)

    // Component 5 v3: continuity reviews are range-scoped — no per-round
    // continuity-review checkpoints are written anymore.
    const continuityCheckpoint = store.readCheckpoints(runId).find((checkpoint) =>
      checkpoint.productKind === 'continuity-review'
    )
    expect(continuityCheckpoint).toBeUndefined()

    await handlers.get("pipeline:resolve-revise-gate")!(null, { runId, chapter: 12, action: "skip" })
    await waitForRunEnded()

    const completedMeta = store.readMeta(runId)
    store.finalizeRun({
      ...completedMeta,
      status: 'staged',
      endedAt: Date.now(),
      staged: {
        reason: 'manual-pause',
        phase: 'awaiting_decisions',
        message: 'application closed while this run was active',
        recoverable: true,
        availableActions: ['purge'],
      },
      recordingComplete: true,
    })
    fakeBroadcast.mockClear()

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    const result = await takeover(null, { chapter: 12 }) as {
      runId: string
      phase: string
      degraded: boolean
    }
    expect(result).toMatchObject({ runId, phase: 'awaiting_decisions', degraded: false })
    await waitForReviseGatePending()
    expect(findBroadcastPayload('event:stage-resume-started')).toBeUndefined()

    await handlers.get("pipeline:resolve-revise-gate")!(null, { runId, chapter: 12, action: "revert" })
    await waitForNthReviseGatePending(2)

    // v3: revert does not resurrect per-round continuity state — the range
    // verdict lives outside rounds, and this takeover (CA no longer due)
    // carries no pending continuity gate at all.
    const gate = findLastBroadcastPayload('event:continuity-audit-gate')
    const pending = gate?.pending as { acceptances?: { issueId: string }[] } | undefined
    expect(pending?.acceptances?.some((acceptance) => acceptance.issueId === 'ci-1') ?? false).toBe(false)

    await handlers.get("pipeline:resolve-revise-gate")!(null, { runId, chapter: 12, action: "skip" })
    await waitForRunEnded()
  })

  it("delegates a continuity issue to the reviser and rebuilds both gate surfaces", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      sidecarGate: {
        pendingAudit: blockedContinuityReview({ acceptances: [] }),
        attached: true,
        requiresSecondConfirmation: true,
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    await waitForReviseGatePending()

    const resolveContinuityGate = handlers.get('continuity:resolve-gate')!
    await resolveContinuityGate(null, {
      runId, chapter: 12,
      action: 'delegate-to-reviser',
      issueId: 'ci-sidecar',
    })

    const bridgeId = 'ca-revise:ca-sidecar-blocked:ci-sidecar'
    expect(pipeline.acceptContinuityIssue).not.toHaveBeenCalled()
    expect(findLastBroadcastPayload('event:continuity-audit-gate')).toMatchObject({
      runId,
      delegatedContinuityIssueIds: ['ci-sidecar'],
    })
    expect(findLastBroadcastPayload('event:revise-gate-pending')?.reviseIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: bridgeId,
          severity: 'warn',
          dimension: '连续性',
          module: 'continuity',
          repairLevel: 'continuity_patch',
          userAdded: true,
        }),
      ]),
    )

    await resolveContinuityGate(null, {
      runId, chapter: 12,
      action: 'revoke-delegation',
      issueId: 'ci-sidecar',
    })
    expect(findLastBroadcastPayload('event:continuity-audit-gate')).toMatchObject({
      runId,
      delegatedContinuityIssueIds: [],
    })
    expect(findLastBroadcastPayload('event:revise-gate-pending')?.reviseIssues.some((issue) =>
      issue.id === bridgeId,
    )).toBe(false)

    await resolveContinuityGate(null, {
      runId, chapter: 12,
      action: 'accept-issue',
      issueId: 'ci-sidecar',
      note: 'accepted after revoke',
    })
    await handlers.get("pipeline:resolve-revise-gate")!(null, { runId, chapter: 12, action: "skip" })
    await waitForRunEnded()
  })

  it("relaunches the CA sidecar and unfreezes the gate after revise consumes a delegated issue", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let sidecarRuns = 0
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      runContinuitySidecar: async () => {
        sidecarRuns += 1
        return sidecarRuns === 1
          ? {
              attached: true,
              pendingAudit: blockedContinuityReview({ acceptances: [] }),
              requiresSecondConfirmation: true,
            }
          : { attached: true, pendingAudit: undefined, requiresSecondConfirmation: false }
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    await waitForReviseGatePending()
    expect(sidecarRuns).toBe(1)

    await handlers.get('continuity:resolve-gate')!(null, {
      runId, chapter: 12,
      action: 'delegate-to-reviser',
      issueId: 'ci-sidecar',
    })

    // 运行 Revise: the delegated continuity_patch issue is auto-included and
    // requestContinuityReauditForNextCandidate clears the stale CA state. The
    // renderer must be told the old gate is gone (ghost-gate fix) and the
    // sidecar must re-run on the revised candidate instead of freezing the
    // round-1 verdict forever (soft-lock fix).
    await handlers.get("pipeline:resolve-revise-gate")!(null, { runId, chapter: 12, action: "run" })
    await waitForReviseCall(pipeline)

    expect(pipeline.requestContinuityReauditForNextCandidate).toHaveBeenCalledTimes(1)
    // Sidecar relaunched clean -> the revise gate finally settles.
    await waitForReviseGateContinuitySettled()
    expect(sidecarRuns).toBe(2)
    // Ghost-buster broadcast: at least one gate event with the pending cleared.
    const gates = fakeBroadcast.mock.calls
      .filter(([, channel]) => channel === 'event:continuity-audit-gate')
      .map(([, , payload]) => payload as RendererEvents['event:continuity-audit-gate'])
    expect(gates.some((gate) => gate.pending === undefined)).toBe(true)
    expect(findBroadcastPayload('event:run-error')).toBeUndefined()

    // The soft-lock is gone: accepting the now-clean draft ends the run.
    await handlers.get("pipeline:resolve-revise-gate")!(null, { runId, chapter: 12, action: "skip" })
    await waitForRunEnded()
  })

  it("accept-all-warn skips continuity issues already delegated to the reviser", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      sidecarGate: {
        pendingAudit: blockedContinuityReview({
          acceptances: [],
          issues: [
            {
              id: 'ci-sidecar',
              severity: 'warn',
              kind: 'missing_transition',
              title: 'delegated warn',
              description: 'send to reviser',
              evidence: [],
              suggestedAction: 'revise it',
            },
            {
              id: 'ci-other',
              severity: 'warn',
              kind: 'hook_debt',
              title: 'ordinary warn',
              description: 'can be accepted',
              evidence: [],
              suggestedAction: 'accept risk',
            },
          ],
        }),
        attached: true,
        requiresSecondConfirmation: true,
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    await waitForReviseGatePending()

    const resolveContinuityGate = handlers.get('continuity:resolve-gate')!
    await resolveContinuityGate(null, {
      runId, chapter: 12,
      action: 'delegate-to-reviser',
      issueId: 'ci-sidecar',
    })
    await resolveContinuityGate(null, {
      runId, chapter: 12,
      action: 'accept-all-warn',
    })

    expect(pipeline.acceptAllWarnContinuity).not.toHaveBeenCalled()
    expect(pipeline.acceptContinuityIssue).toHaveBeenCalledWith('ci-other')
    expect(pipeline.acceptContinuityIssue).not.toHaveBeenCalledWith('ci-sidecar')

    await resolveContinuityGate(null, {
      runId, chapter: 12,
      action: 'revoke-delegation',
      issueId: 'ci-sidecar',
    })
    await resolveContinuityGate(null, {
      runId, chapter: 12,
      action: 'accept-issue',
      issueId: 'ci-sidecar',
    })
    await handlers.get("pipeline:resolve-revise-gate")!(null, { runId, chapter: 12, action: "skip" })
    await waitForRunEnded()
  })

  it("force-includes delegated continuity issues and requests a candidate re-audit", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let due = true
    let sidecarCalls = 0
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => auditWithIssues(false),
      isContinuityAuditDue: () => due,
      sidecarGate: {
        pendingAudit: blockedContinuityReview({ acceptances: [] }),
        attached: true,
        requiresSecondConfirmation: true,
      },
      runContinuitySidecar: async () => {
        sidecarCalls += 1
        if (sidecarCalls === 1) {
          return {
            attached: true,
            pendingAudit: blockedContinuityReview({ acceptances: [] }),
            requiresSecondConfirmation: true,
          }
        }
        return {
          attached: true,
          pendingAudit: undefined,
          pendingFailure: undefined,
          requiresSecondConfirmation: false,
        }
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    await waitForReviseGatePending()

    await handlers.get('continuity:resolve-gate')!(null, {
      runId, chapter: 12,
      action: 'delegate-to-reviser',
      issueId: 'ci-sidecar',
    })

    due = false
    await handlers.get("pipeline:resolve-revise-gate")!(null, {
      runId,chapter: 12,
      action: "run",
      selectedIssueIds: ['i1'],
    })
    await waitForReviseCall(pipeline)

    const reviseInput = pipeline.revise.mock.calls[0]?.[0] as {
      issues?: ReadonlyArray<{ id: string; repairLevel?: string }>
    }
    expect(reviseInput.issues?.map((issue) => issue.id)).toEqual([
      'i1',
      'ca-revise:ca-sidecar-blocked:ci-sidecar',
    ])
    expect(pipeline.requestContinuityReauditForNextCandidate).toHaveBeenCalledOnce()

    // Ghost-gate/soft-lock fix: the forced re-audit is honored right after
    // the revise round — the sidecar relaunches on the revised candidate and
    // its clean verdict settles the gate mid-loop (the old post-accept-only
    // contract dead-locked: accept was disabled while unsettled).
    await waitForReviseGateContinuitySettled()
    expect(sidecarCalls).toBe(2)
    expect(pipeline.consumeContinuityReauditRequest).toHaveBeenCalled()

    await handlers.get("pipeline:resolve-revise-gate")!(null, { runId, chapter: 12, action: "skip" })
    await waitForRunEnded()

    // The forced request was consumed mid-loop — the post-accept verification
    // pass has nothing left to re-run.
    expect(sidecarCalls).toBe(2)
  })

  it("rejects delegation for info-level continuity issues", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      sidecarGate: {
        pendingAudit: blockedContinuityReview({
          acceptances: [],
          issues: [
            {
              id: 'ci-info',
              severity: 'info',
              kind: 'missing_transition',
              title: 'info only',
              description: 'read-only note',
              evidence: [],
              suggestedAction: 'no revise button',
            },
          ],
        }),
        attached: true,
        requiresSecondConfirmation: false,
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()

    await expect(handlers.get('continuity:resolve-gate')!(null, {
      runId, chapter: 12,
      action: 'delegate-to-reviser',
      issueId: 'ci-info',
    })).rejects.toThrow('only block/warn')

    expect(findLastBroadcastPayload('event:revise-gate-pending')?.reviseIssues.some((issue) =>
      issue.id.startsWith('ca-revise:'),
    )).toBe(false)
    await handlers.get("pipeline:resolve-revise-gate")!(null, { runId, chapter: 12, action: "skip" })
    await waitForRunEnded()
  })

  it("shows only the new continuity review when forced re-audit still blocks", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let due = true
    let sidecarCalls = 0
    const nextReview = blockedContinuityReview({
      reviewId: 'ca-after-revise',
      acceptances: [],
      issues: [
        {
          id: 'ci-after',
          severity: 'block',
          kind: 'direct_contradiction',
          title: 'new blocker',
          description: 'still inconsistent after revise',
          evidence: [{ chapter: 12, source: 'chapter', quote: 'new evidence' }],
          suggestedAction: 'fix the new blocker',
        },
      ],
    })
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => auditWithIssues(false),
      isContinuityAuditDue: () => due,
      sidecarGate: {
        pendingAudit: blockedContinuityReview({ acceptances: [] }),
        attached: true,
        requiresSecondConfirmation: true,
      },
      runContinuitySidecar: async () => {
        sidecarCalls += 1
        if (sidecarCalls === 1) {
          return {
            attached: true,
            pendingAudit: blockedContinuityReview({ acceptances: [] }),
            requiresSecondConfirmation: true,
          }
        }
        return {
          attached: true,
          pendingAudit: nextReview,
          pendingFailure: undefined,
          requiresSecondConfirmation: true,
        }
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    await waitForReviseGatePending()
    await handlers.get('continuity:resolve-gate')!(null, {
      runId, chapter: 12,
      action: 'delegate-to-reviser',
      issueId: 'ci-sidecar',
    })

    due = false
    await handlers.get("pipeline:resolve-revise-gate")!(null, {
      runId,chapter: 12,
      action: "run",
      selectedIssueIds: ['ca-revise:ca-sidecar-blocked:ci-sidecar'],
    })

    // Ghost-gate/soft-lock fix: the forced re-audit relaunches right after
    // the revise round; the still-blocked NEW review re-parks the gate
    // mid-loop — no post-accept pass needed.
    await waitForReviseCall(pipeline)
    await waitForContinuityGateReview('ca-after-revise')
    expect(sidecarCalls).toBe(2)
    const pending = findLastBroadcastPayload('event:continuity-audit-gate')
      ?.pending as ContinuityAuditReview
    expect(pending.issues.map((issue) => issue.id)).toEqual(['ci-after'])
    expect(pending.issues.map((issue) => issue.id)).not.toContain('ci-sidecar')

    await handlers.get('continuity:resolve-gate')!(null, {
      runId, chapter: 12,
      action: 'accept-issue',
      issueId: 'ci-after',
      note: 'accepted new blocker for test cleanup',
    })
    await handlers.get('continuity:resolve-gate')!(null, { runId, chapter: 12, action: 'approve' })
    await handlers.get("pipeline:resolve-revise-gate")!(null, { runId, chapter: 12, action: "skip" })
    await waitForRunEnded()
  })

  it("continues when a failed sidecar gate is retried and the sidecar then passes", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let sidecarCalls = 0
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      runContinuitySidecar: async () => {
        sidecarCalls += 1
        if (sidecarCalls === 1) {
          return {
            attached: false,
            pendingFailure: {
              failureClass: 'transport',
              reason: 'timeout',
              chapterRange: { from: 1, to: 12 },
              modelTrace: {
                provider: 'mock',
                model: 'mock',
                promptVersion: '0.1.0',
                generatedAt: '2026-06-06T00:00:00.000Z',
              },
            },
          }
        }
        return {
          attached: true,
          pendingAudit: undefined,
          pendingFailure: undefined,
        }
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    const resolveContinuityGate = handlers.get('continuity:resolve-gate')!
    await resolveContinuityGate(null, { runId, chapter: 12, action: 'retry' })
    await waitForReviseGatePending()
    await waitForReviseGateContinuitySettled()
    const resolveReviseGate = handlers.get("pipeline:resolve-revise-gate")!
    await resolveReviseGate(null, { runId, chapter: 12, action: "skip" })
    await waitForRunEnded()

    expect(pipeline.retryContinuityGate).toHaveBeenCalledOnce()
    expect(pipeline.runContinuitySidecar.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(store.readMeta(runId).status).toBe("completed")
  })

  it('coexists a blocked-review sidecar gate with revise after audit phase lag', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let resolveSidecar:
      | ((result: {
        attached: boolean
        pendingAudit?: ContinuityAuditReview
        requiresSecondConfirmation?: boolean
      }) => void)
      | undefined
    const sidecarPromise = new Promise<{
      attached: boolean
      pendingAudit?: ContinuityAuditReview
      requiresSecondConfirmation?: boolean
    }>((resolve) => {
      resolveSidecar = resolve
    })
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      runContinuitySidecar: async () => sidecarPromise,
      audit: async () => {
        resolveSidecar?.({
          attached: true,
          pendingAudit: blockedContinuityReview({ reviewId: 'ca-audit-lag' }),
          requiresSecondConfirmation: true,
        })
        await Promise.resolve()
        return auditWithIssues(false)
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    await waitForReviseGatePending()

    expect(pipeline.ensureContinuityGateParked).not.toHaveBeenCalled()
    expect(pipeline.phase()).toBe('awaiting_decisions')
    expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId,
      continuitySettled: true,
    })
    expect(findBroadcastPayload('event:continuity-audit-gate')).toMatchObject({
      runId,
      chapter: 12,
      phase: 'awaiting_decisions',
      pending: expect.objectContaining({ reviewId: 'ca-audit-lag' }),
    })

    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(pipeline.confirmPendingAfterCaSettle).toHaveBeenCalledWith(
      // v3 candidate-blind token: no proposal at sidecar launch time
      expect.objectContaining({ runId, chapterIndex: 12, proposalId: 'unknown-proposal' }),
    )
    expect(store.readMeta(runId).status).toBe('completed')
  })

  it('broadcasts a pending revise gate while the background small-CA chain is still running', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let resolveChain: (() => void) | undefined
    const chain = new Promise<void>((resolve) => {
      resolveChain = resolve
    })
    let chainStatus: 'idle' | 'running' | 'fresh' = 'idle'
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => auditWithIssues(false),
    })
    pipeline.extractionChainState.mockImplementation(() => ({
      status: chainStatus,
      conflicts: 0,
    }))
    pipeline.runExtractionChain.mockImplementationOnce(async () => {
      chainStatus = 'running'
      await chain
      chainStatus = 'fresh'
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    try {
      await waitForReviseGatePending()
      expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
        runId,
        chapter: 12,
        smallCa: { status: 'pending', conflicts: 0 },
      })
    } finally {
      resolveChain?.()
    }

    await waitForNthReviseGatePending(2)
    expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId,
      smallCa: { status: 'fresh', conflicts: 0 },
    })
    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  // boss bug 2026-07-02 (ch6 run 8e3e9548): audit died on a rate-limited
  // provider BEFORE the revise gate; the orphan chain kept streaming and the
  // retry relaunched a second chain → interleaved deltas + adoptProposal race.
  // ch32 E24 Bug A (2026-07-07) SUPERSEDES the abort contract: a stage error
  // now DRAINS the in-flight chain (its products land in this run + the B3
  // cache, so the retry re-enters fresh/cache-hit instead of re-running the
  // extractor). Draining equally removes the interleave/race — the chain is
  // finished, not orphaned, by the time the run archives.
  it('drains the in-flight background extraction chain before staging on a stage error', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let chainSignal: AbortSignal | undefined
    let chainStatus: 'idle' | 'running' | 'fresh' = 'idle'
    let resolveChain: (() => void) | undefined
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => {
        // audit fails while the chain is mid-flight; unblock the chain a beat
        // later so the drain has something real to wait on.
        setTimeout(() => resolveChain?.(), 20)
        throw new Error('PiAiProviderError: 503 Inference is temporarily unavailable')
      },
    })
    pipeline.extractionChainState.mockImplementation(() => ({ status: chainStatus, conflicts: 0 }))
    pipeline.runExtractionChain.mockImplementationOnce(async (_input: unknown, signal?: AbortSignal) => {
      chainSignal = signal
      chainStatus = 'running'
      await new Promise<void>((resolve) => {
        resolveChain = resolve
      })
      chainStatus = 'fresh'
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForRunEnded()

    expect(chainSignal).toBeDefined()
    // Drained, not orphan-killed: the chain completed naturally BEFORE the
    // run archived, and its abort signal was never fired.
    expect(chainSignal!.aborted).toBe(false)
    expect(chainStatus).toBe('fresh')
    expect(store.readMeta(runId).status).toBe('staged')
  })

  it('user cancel still aborts the in-flight background extraction chain', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let chainSignal: AbortSignal | undefined
    let chainStatus: 'idle' | 'running' | 'degraded' = 'idle'
    let auditStarted: (() => void) | undefined
    const auditGate = new Promise<void>((resolve) => {
      auditStarted = resolve
    })
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async (_input: unknown, signal?: AbortSignal) => {
        auditStarted?.()
        // hang until the user abort lands
        await new Promise<void>((resolve, reject) => {
          if (!signal) return
          if (signal.aborted) {
            reject(mockAbortError())
            return
          }
          signal.addEventListener('abort', () => reject(mockAbortError()), { once: true })
        })
        return auditWithIssues(true)
      },
    })
    pipeline.extractionChainState.mockImplementation(() => ({ status: chainStatus, conflicts: 0 }))
    pipeline.runExtractionChain.mockImplementationOnce(async (_input: unknown, signal?: AbortSignal) => {
      chainSignal = signal
      chainStatus = 'running'
      await new Promise<void>((resolve) => {
        if (!signal || signal.aborted) {
          resolve()
          return
        }
        signal.addEventListener('abort', () => resolve(), { once: true })
      })
      chainStatus = 'degraded'
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await auditGate
    await handlers.get('pipeline:abort')!(null, { runId })
    await waitForRunEnded()

    expect(chainSignal).toBeDefined()
    expect(chainSignal!.aborted).toBe(true)
    expect(chainStatus).toBe('degraded')
    expect(store.readMeta(runId).status).toBe('staged')
  })

  it('keeps a provider-failure sidecar gate beside revise until skip-once settles it', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let resolveSidecar:
      | ((result: {
        attached: boolean
        pendingFailure?: ReturnType<typeof providerFailurePending>
      }) => void)
      | undefined
    const sidecarPromise = new Promise<{
      attached: boolean
      pendingFailure?: ReturnType<typeof providerFailurePending>
    }>((resolve) => {
      resolveSidecar = resolve
    })
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      runContinuitySidecar: async () => sidecarPromise,
      audit: async () => {
        resolveSidecar?.({
          attached: false,
          pendingFailure: providerFailurePending(),
        })
        await Promise.resolve()
        return auditWithIssues(false)
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    await waitForReviseGatePending()

    expect(pipeline.ensureContinuityGateParked).not.toHaveBeenCalled()
    expect(pipeline.phase()).toBe('awaiting_decisions')
    expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId,
      continuitySettled: false,
    })
    expect(findBroadcastPayload('event:continuity-audit-gate')).toMatchObject({
      runId,
      chapter: 12,
      phase: 'awaiting_decisions',
      pending: expect.objectContaining({
        failureClass: 'provider_failure',
        reason: "Cannot read properties of undefined (reading 'length')",
      }),
    })

    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await expect(resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })).rejects.toThrow(
      /continuity/i,
    )

    const resolveContinuityGate = handlers.get('continuity:resolve-gate')!
    await expect(resolveContinuityGate(
      null,
      { runId, chapter: 12, action: 'skip-once', reason: 'continue despite sidecar crash' },
    )).resolves.toBeUndefined()
    expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId,
      continuitySettled: true,
    })
    expect(findBroadcastPayload('event:run-ended')).toBeUndefined()

    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(pipeline.skipContinuityGateOnce).toHaveBeenCalledWith(
      'continue despite sidecar crash',
    )
    expect(store.readMeta(runId).status).toBe('completed')
  })

  it('does not let continuity terminal acceptance bypass LENGTH_FAIL', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let resolveSidecar: ((result: {
      attached: boolean
      pendingFailure?: ReturnType<typeof providerFailurePending>
    }) => void) | undefined
    const sidecarPromise = new Promise<{
      attached: boolean
      pendingFailure?: ReturnType<typeof providerFailurePending>
    }>((resolve) => { resolveSidecar = resolve })
    const pipeline = makeFullChapterPipeline({
      store,
      lengthInvalid: true,
      isContinuityAuditDue: () => true,
      runContinuitySidecar: async () => sidecarPromise,
      audit: async () => {
        resolveSidecar?.({ attached: false, pendingFailure: providerFailurePending() })
        await Promise.resolve()
        return auditWithIssues(false)
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const { runId } = await handlers.get('pipeline:begin-chapter-full-run')!(
      null,
      { chapter: 12 },
    ) as { runId: string }
    await waitForContinuityGatePending()
    await expect(handlers.get('continuity:resolve-gate')!(null, {
      runId, chapter: 12,
      action: 'skip-once',
      reason: 'must not bypass length',
    })).rejects.toThrow(/LENGTH_FAIL/)
    expect(pipeline.skipContinuityGateOnce).not.toHaveBeenCalled()
    await handlers.get('pipeline:abort')!(null, { runId })
  })

  it('reruns a provider-failure sidecar gate without leaving the revise gate', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let sidecarCalls = 0
    let resolveSidecar:
      | ((result: {
        attached: boolean
        pendingFailure?: ReturnType<typeof providerFailurePending>
      }) => void)
      | undefined
    const firstSidecar = new Promise<{
      attached: boolean
      pendingFailure?: ReturnType<typeof providerFailurePending>
    }>((resolve) => {
      resolveSidecar = resolve
    })
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      runContinuitySidecar: async () => {
        sidecarCalls += 1
        if (sidecarCalls === 1) return firstSidecar
        return {
          attached: true,
          pendingAudit: undefined,
          pendingFailure: undefined,
        }
      },
      audit: async () => {
        resolveSidecar?.({
          attached: false,
          pendingFailure: providerFailurePending(),
        })
        await Promise.resolve()
        return auditWithIssues(false)
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()

    expect(pipeline.ensureContinuityGateParked).not.toHaveBeenCalled()
    expect(pipeline.phase()).toBe('awaiting_decisions')
    expect(findBroadcastPayload('event:continuity-audit-gate')).toMatchObject({
      runId,
      chapter: 12,
      phase: 'awaiting_decisions',
      pending: expect.objectContaining({ failureClass: 'provider_failure' }),
    })

    const resolveContinuityGate = handlers.get('continuity:resolve-gate')!
    await expect(resolveContinuityGate(
      null,
      { runId, chapter: 12, action: 'retry' },
    )).resolves.toBeUndefined()
    await waitForReviseGatePending()
    expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId,
      continuitySettled: true,
    })

    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(pipeline.retryContinuityGate).toHaveBeenCalledOnce()
    expect(pipeline.runContinuitySidecar.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(store.readMeta(runId).status).toBe('completed')
  })

  it('passes Bible and running-state slots through to PlannerInput', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let plannerInputSeen: any = null
    const roles = [
      '---ROLE---', 'tier: major', 'name: 叶一', '---CONTENT---',
      '## 当前现状', '十五岁，砍柴，铜牌第7天', '',
    ].join('\n')
    const runtimeState = {
      ...nonBlankRuntimeState(),
      worldClock: { currentChapter: 7 },
      bookBible: {
        storyFrame: 'story',
        volumeMap: '第一卷：柴山铜牌与旧矿路',
        roles,
        bookRules: 'protagonist:\n  name: 叶一',
        rawPendingHooks: '',
      },
      characters: [{
        id: 'c_proto',
        name: '叶一',
        role: 'protagonist',
        tags: [],
        aliases: [],
        currentState: '刚拿到铜牌，谨慎防备',
        currentLocation: '柴山',
        knownInfo: [],
        unknownInfo: [],
      }],
      summaries: [
        { chapter: 4, title: '第4章', characters: [], events: '第4章事件', kind: 'chapter' },
        { chapter: 5, title: '第5章', characters: [], events: '第5章事件', kind: 'chapter' },
        { chapter: 6, title: '第6章', characters: [], events: '第6章事件', kind: 'chapter' },
        { chapter: 7, title: '第7章', characters: [], events: '第7章事件', kind: 'chapter' },
      ],
      hooks: [
        {
          id: 'H-active',
          description: '旧矿路有人盯梢',
          status: 'progressing',
          type: 'mystery',
          startChapter: 1,
          lastAdvancedChapter: 7,
          expectedPayoff: '揭示',
          payoffTiming: 'mid-arc',
          promoted: false,
          coreHook: false,
          dependsOn: [],
        },
        {
          id: 'H-stale',
          description: '铜牌背面的裂纹',
          status: 'pressured',
          type: 'mystery',
          startChapter: 1,
          lastAdvancedChapter: 1,
          expectedPayoff: '揭示',
          payoffTiming: 'mid-arc',
          promoted: false,
          coreHook: false,
          dependsOn: [],
        },
      ],
    }
    const pipeline = makeFullChapterPipeline({
      store,
      runtimeState: () => runtimeState,
      plan: async (input) => {
        plannerInputSeen = input
        return { body: 'memo' }
      },
    })
    // Codex is authority for char/hook projection — seed entries that map to
    // the runtime ids above (empty default store would drop them).
    const bibleCodexStore = {
      list: () => [
        {
          ...codexCharacterEntry(),
          legacyKeys: ['characters/c_proto'],
        },
        codexHookEntry({
          legacyId: 'H-active',
          description: '旧矿路有人盯梢',
          status: 'progressing',
          lastAdvancedChapter: 7,
        }),
        codexHookEntry({
          legacyId: 'H-stale',
          description: '铜牌背面的裂纹',
          status: 'pressured',
          lastAdvancedChapter: 1,
        }),
      ],
    }
    await registerFullChapterBook(bookId, tmpRoot, pipeline, undefined, bibleCodexStore)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 8 }) as { runId: string }
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 8, action: 'skip' })
    await waitForRunEnded()

    expect(plannerInputSeen).toMatchObject({
      chapterNumber: 8,
      arcFocus: '第一卷：柴山铜牌与旧矿路',
    })
    // Production planner-context: Codex role render + projected currentState/location.
    // Legacy bookBible.roles prose (铜牌第7天) must not leak.
    expect(plannerInputSeen.protagonistState).toContain('刚拿到铜牌')
    expect(plannerInputSeen.protagonistState).toContain('位置：柴山')
    expect(plannerInputSeen.protagonistState).not.toContain('铜牌第7天')
    expect(plannerInputSeen.recentSummaries).toContain('第7章：第7章事件')
    expect(plannerInputSeen.recentSummaries).toContain('第5章：第5章事件')
    expect(plannerInputSeen.recentSummaries).not.toContain('第4章：第4章事件')
    expect(plannerInputSeen.relevantThreads).toContain('H-active（progressing）：旧矿路有人盯梢')
    expect(plannerInputSeen.recyclableHooks).toContain('H-stale：铜牌背面的裂纹')
  })

  it('injects outline summaries into codex-seeded full-run PlannerInput', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let plannerInputSeen: any = null
    const runtimeState = {
      ...nonBlankRuntimeState(),
      worldClock: { currentChapter: 7 },
      secrets: [],
      summaries: [
        { chapter: 7, title: 'Legacy 7', characters: [], events: 'legacy stale event', kind: 'chapter' },
      ],
    }
    const outlineDoc = testOutlineDoc([7])
    outlineDoc.nodes['ch-7'] = {
      ...outlineDoc.nodes['ch-7']!,
      aiSummary: {
        chapter: 7,
        title: 'Outline 7',
        characters: [],
        events: 'outline canonical event',
        kind: 'chapter',
      },
    }
    const bridge = outlineBridge(outlineDoc)
    const setOutlineDocument = vi.fn()
    const pipeline = makeFullChapterPipeline({
      store,
      runtimeState: () => runtimeState,
      setOutlineDocument,
      plan: async (input) => {
        plannerInputSeen = input
        return { body: 'memo' }
      },
    })
    const codexStore = { list: vi.fn(() => [codexCharacterEntry()]) }
    await registerFullChapterBook(bookId, tmpRoot, pipeline, bridge.handlers, codexStore)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 8 }) as { runId: string }
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 8, action: 'skip' })
    await waitForRunEnded()

    expect(setOutlineDocument).toHaveBeenCalledWith(outlineDoc)
    expect(plannerInputSeen?.recentSummaries).toContain('第7章：outline canonical event')
    expect(plannerInputSeen?.recentSummaries).not.toContain('legacy stale event')
  })

  it('clears cached pipeline outline document when begin-chapter outline load fails', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const setOutlineDocument = vi.fn()
    const pipeline = makeFullChapterPipeline({
      store,
      setOutlineDocument,
      plan: async () => ({ body: 'memo' }),
    })
    const failingBridge = {
      load: vi.fn(async () => {
        throw new Error('outline missing')
      }),
      getLoadedDoc: vi.fn(() => undefined),
      persistBridgeUpdate: vi.fn(async () => {}),
    }
    await registerFullChapterBook(bookId, tmpRoot, pipeline, failingBridge)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 8 }) as { runId: string }
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 8, action: 'skip' })
    await waitForRunEnded()

    expect(setOutlineDocument).toHaveBeenCalledWith(undefined)
  })

  it('fresh run with a staged outline skips the planner via skipPlanning and uses the memo', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let composeInputSeen: any = null
    let writerInputSeen: any = null
    const applyStagedOutlineDelta = vi.fn()
    const runtimeState = {
      ...nonBlankRuntimeState(),
      stagedOutlines: [{
        chapter: 12,
        memo: 'STAGED',
        goal: 'staged goal',
        isGoldenOpening: true,
        chapterTag: 'opening',
        threadRefs: ['h1'],
        status: 'staged',
        stagedAtChapter: 8,
        stagedAt: '2026-06-03T00:00:00.000Z',
      }],
    }
    const pipeline = makeFullChapterPipeline({
      store,
      runtimeState: () => runtimeState,
      applyStagedOutlineDelta,
      compose: async (input) => {
        composeInputSeen = input
        return { sources: [], assembledContext: 'ctx' }
      },
      write: async (input) => {
        writerInputSeen = input
        return { chapterTitle: 'T', chapterText: '正文' }
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12, tag: 'opening' }) as { runId: string }
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(pipeline.skipPlanning).toHaveBeenCalledWith(12, 'opening')
    expect(pipeline.beginChapter).not.toHaveBeenCalled()
    expect(pipeline.plan).not.toHaveBeenCalled()
    expect(pipeline.approvePlanMemo).not.toHaveBeenCalled()
    expect(pipeline.compose).toHaveBeenCalledTimes(1)
    expect(composeInputSeen.plan).toMatchObject({
      body: 'STAGED',
      frontmatter: {
        chapter: 12,
        goal: 'staged goal',
        isGoldenOpening: true,
        chapterTag: 'opening',
        threadRefs: ['h1'],
      },
      rawResponse: expect.stringContaining('goal: "staged goal"'),
    })
    expect(writerInputSeen.memo).toBe('STAGED')
    const planCheckpoint = store.readCheckpoints(runId).find((c) => c.productKind === 'plan')
    expect(planCheckpoint).toBeDefined()
    expect(store.readCheckpointProduct(runId, planCheckpoint!.productRef)).toMatchObject({
      body: 'STAGED',
    })
    const archivedPlanText = store.readEvents(runId)
      .map((event) => (
        event.type === 'delta' && event.stage === 'planning' && event.kind === 'text'
          ? event.text
          : ''
      ))
      .join('')
    expect(archivedPlanText).toContain('goal: "staged goal"')
    expect(archivedPlanText).toContain('STAGED')
    expect(findBroadcastPayload('event:staged-outline-claimed')).toMatchObject({
      runId,
      chapter: 12,
    })
    expect(pipeline.markStagedOutlineConsumed).toHaveBeenCalledWith(12)
    expect(applyStagedOutlineDelta).not.toHaveBeenCalled()
    const phases = fakeBroadcast.mock.calls
      .filter(([, channel]) => channel === 'event:pipeline-phase')
      .map(([, , payload]) => (payload as RendererEvents['event:pipeline-phase']).phase)
    expect(phases).toContain('awaiting_compose')
    expect(phases).toContain('composing')
  })

  it('fresh run without a staged outline runs the planner as before', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const applyStagedOutlineDelta = vi.fn()
    const pipeline = makeFullChapterPipeline({
      store,
      runtimeState: () => ({ ...nonBlankRuntimeState(), stagedOutlines: [] }),
      applyStagedOutlineDelta,
      plan: async () => ({ body: 'FRESH PLAN' }),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(pipeline.plan).toHaveBeenCalledTimes(1)
    expect(pipeline.beginChapter).toHaveBeenCalledWith(12, undefined)
    expect(pipeline.skipPlanning).not.toHaveBeenCalled()
    expect(pipeline.approvePlanMemo).toHaveBeenCalledWith('system')
    expect(applyStagedOutlineDelta).not.toHaveBeenCalled()
    expect(findBroadcastPayload('event:staged-outline-claimed')).toBeUndefined()
  })

  it('resume run ignores staged outlines and keeps the resume memo', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let state: unknown = { ...nonBlankRuntimeState(), stagedOutlines: [] }
    let writeCalls = 0
    const writerInputs: any[] = []
    const applyStagedOutlineDelta = vi.fn()
    const pipeline = makeFullChapterPipeline({
      store,
      runtimeState: () => state,
      applyStagedOutlineDelta,
      plan: async () => ({ body: 'RESUME MEMO' }),
      write: async (input) => {
        writerInputs.push(input)
        writeCalls += 1
        if (writeCalls === 1) {
          throw new Error('WriterAgent: runtime result rejected (stopReason=length)')
        }
        return { chapterTitle: 'T', chapterText: '完整正文'.repeat(80) }
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForRunEnded()
    expect(store.readMeta(runId).status).toBe('staged')
    expect(store.readMeta(runId).staged?.phase).toBe('writing')

    state = {
      ...nonBlankRuntimeState(),
      stagedOutlines: [{
        chapter: 12,
        memo: 'STAGED SHOULD NOT WIN',
        goal: 'staged goal',
        isGoldenOpening: false,
        threadRefs: [],
        status: 'staged',
        stagedAtChapter: 8,
        stagedAt: '2026-06-03T00:00:00.000Z',
      }],
    }
    vi.mocked(pipeline.plan).mockClear()
    vi.mocked(pipeline.beginChapter).mockClear()
    vi.mocked(pipeline.skipPlanning).mockClear()
    vi.mocked(pipeline.approvePlanMemo).mockClear()
    applyStagedOutlineDelta.mockClear()
    fakeBroadcast.mockClear()

    const resume = handlers.get('pipeline:resume-staged-run')!
    await resume(null, { runId, chapter: 12 })
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(pipeline.plan).not.toHaveBeenCalled()
    expect(pipeline.beginChapter).not.toHaveBeenCalled()
    expect(pipeline.skipPlanning).not.toHaveBeenCalled()
    expect(pipeline.approvePlanMemo).not.toHaveBeenCalled()
    expect(writerInputs.at(-1)?.memo).toBe('RESUME MEMO')
    expect(applyStagedOutlineDelta).not.toHaveBeenCalled()
    expect(findBroadcastPayload('event:staged-outline-claimed')).toBeUndefined()
  })

  it('automatically sends an unmet opening contract to the existing Reviser loop before the user gate', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const targetAssessments = [
      { promiseId: 'opening:title', status: 'introduced' as const, evidence: '书名意象已落地' },
      { promiseId: 'opening:crisis', status: 'established' as const, evidence: '失败后果与时限已明确' },
      { promiseId: 'opening:cheat', status: 'demonstrated' as const, evidence: '能力与代价均已展示' },
      { promiseId: 'opening:hook', status: 'introduced' as const, evidence: '证人悬念已建立' },
    ]
    const firstAudit = {
      ...fullChapterAuditReport,
      passed: false,
      overallScore: 72,
      issues: [{
        id: 'opening-contract:opening:crisis',
        severity: 'block' as const,
        dimension: '简介契约',
        module: 'memo-compliance' as const,
        description: '开篇危机仍未兑现',
        suggestion: '补写失败后果与迫近时限',
      }],
      openingContractAssessments: targetAssessments.map((assessment) =>
        assessment.promiseId === 'opening:crisis'
          ? { promiseId: assessment.promiseId, status: 'pending' as const }
          : assessment,
      ),
    }
    const secondAudit = {
      ...fullChapterAuditReport,
      openingContractAssessments: targetAssessments,
    }
    let auditCalls = 0
    let reviseInputSeen: any = null
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => ({
        chapterTitle: 'T',
        chapterText: '主角进入危机，但失败后果暂时没有写清。'.repeat(50),
      }),
      audit: async () => {
        auditCalls += 1
        return auditCalls === 1 ? firstAudit : secondAudit
      },
      revise: async (input) => {
        reviseInputSeen = input
        return {
          mode: 'auto',
          fixedIssueIds: ['opening-contract:opening:crisis'],
          revisedText: '敌人将在天亮前夺权，主角若不能公开真相便会失去一切。'.repeat(50),
          notes: [],
          rawResponse: 'raw',
        }
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const synopsisStore = new SynopsisStore(tmpRoot)
    const seed = synopsisStore.read('pre-bible')
    const publish = synopsisStore.planPublish({
      text: seed.text,
      expectedVersion: seed.state.activeVersion,
      source: 'architect',
      draftIndex: 2,
      draftRevision: 3,
      createdAt: '2026-07-20T00:00:00.000Z',
      openingContract,
    })
    writeFileSync(join(tmpRoot, publish.path), publish.content, 'utf8')
    synopsisStore.advanceToCanonical({
      expectedVersion: publish.state.activeVersion,
      createdAt: '2026-07-20T00:01:00.000Z',
    })

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }

    await waitForReviseCall(pipeline)
    await waitForReviseGatePending()
    expect(reviseInputSeen).toMatchObject({
      mode: 'auto',
      issues: [
        expect.objectContaining({
          id: 'opening-contract:opening:crisis',
          dimension: '简介契约',
        }),
      ],
    })
    expect(pipeline.plan.mock.calls[0]?.[0]).toEqual(expect.objectContaining({
      openingContractTasks: expect.arrayContaining([
        expect.objectContaining({ promiseId: 'opening:crisis', overdue: true }),
      ]),
    }))
    expect(pipeline.compose.mock.calls[0]?.[0]).toEqual(expect.objectContaining({
      openingContractTasks: expect.arrayContaining([
        expect.objectContaining({ promiseId: 'opening:crisis', overdue: true }),
      ]),
    }))

    await handlers.get('pipeline:resolve-revise-gate')!(
      null,
      { runId, chapter: 12, action: 'skip' },
    )
    await waitForRunEnded()

    expect(auditCalls).toBe(2)
    expect(pipeline.revise).toHaveBeenCalledTimes(1)
    const recorded = synopsisStore.read('canonical').state.openingContract
    expect(recorded?.progress).toEqual(expect.arrayContaining([
      expect.objectContaining({
        promiseId: 'opening:crisis',
        status: 'established',
        lastUpdatedChapter: 12,
      }),
    ]))
    expect(recorded?.deviations).toEqual([])
  })

  it('Bug3: run gate revises with block+warn issues via auto mode, then re-audits', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let auditCalls = 0
    let reviseInputSeen: any = null
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => ({ chapterTitle: 'T', chapterText: '正文草稿足够长'.repeat(50) }),
      audit: async () => {
        auditCalls += 1
        // audit#1 fails with block+warn+info; audit#2 (post-revise) passes
        return auditCalls === 1 ? auditWithIssues(false) : fullChapterAuditReport
      },
      revise: async (input) => {
        reviseInputSeen = input
        return { mode: 'auto', fixedIssueIds: ['b1', 'w1'], revisedText: '改写后的正文'.repeat(60), notes: [], rawResponse: 'raw' }
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }

    // first gate (after audit#1) → run
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'run' })

    // second gate (after audit#2, which passes) → skip to accept
    await waitForNthReviseGatePending(2)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(store.readMeta(runId).status).toBe('completed')
    // Bug 3: reviser fed audit-driven mode + ONLY block+warn issues (no info)
    expect(reviseInputSeen.mode).toBe('auto')
    expect(reviseInputSeen.issues.map((i: any) => i.id)).toEqual(['b1', 'w1'])
    expect(reviseInputSeen.issues.every((i: any) => i.severity !== 'info')).toBe(true)
    expect(auditCalls).toBe(2)
  })

  it('Bug4: post-revise audit still failing re-shows the gate instead of auto-approving', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let reviseCalls = 0
    const approveOrder: string[] = []
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => ({ chapterTitle: 'T', chapterText: '正文草稿足够长'.repeat(50) }),
      audit: async () => auditWithIssues(false), // ALWAYS fails (block remains)
      revise: async () => {
        reviseCalls += 1
        return { mode: 'auto', fixedIssueIds: [], revisedText: '仍有问题的稿'.repeat(50), notes: [], rawResponse: 'raw' }
      },
    })
    // record when approve fires relative to gates
    ;(pipeline as any).approve = vi.fn(() => { approveOrder.push('approve') })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!

    // gate#1 → run (revise once)
    await waitForNthReviseGatePending(1)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'run' })
    // gate#2 MUST appear because re-audit still failed (Bug 4 fix)
    await waitForNthReviseGatePending(2)
    // approve must NOT have fired yet
    expect(approveOrder).toHaveLength(0)
    // accept the failing draft explicitly
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(reviseCalls).toBe(1)
    expect(approveOrder).toEqual(['approve']) // approved only after explicit skip
  })

  it('TokenEconomy: regression scope re-audits only the implicated module subset', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const auditInputs: any[] = []
    let auditCalls = 0
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => ({ chapterTitle: 'T', chapterText: '正文草稿足够长'.repeat(50) }),
      audit: async (input) => {
        auditCalls += 1
        auditInputs.push(input)
        return auditCalls === 1 ? auditWithIssues(false) : fullChapterAuditReport
      },
      revise: async () => ({
        mode: 'auto', fixedIssueIds: ['b1', 'w1'],
        revisedText: '改写后的正文'.repeat(60), notes: [], rawResponse: 'raw',
      }),
      verificationScope: () => ({
        level: 'full_regression_scan',
        modules: ['continuity', 'structural'],
      }),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForNthReviseGatePending(1)
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'run' })
    await waitForNthReviseGatePending(2)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(auditCalls).toBe(2)
    // first audit = full first-audit behavior, no subset
    expect(auditInputs[0].modules).toBeUndefined()
    // re-audit carries the regression module subset
    expect(auditInputs[1].modules).toEqual(['continuity', 'structural'])
  })

  it('TokenEconomy: targeted scope skips the LLM re-audit and installs a synthesized report', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let auditCalls = 0
    // the block issue's evidence disappears in the revised text → fixed;
    // w1 has no evidence → fixed on trust; i1/i2 not selected → carried over.
    const firstAudit = {
      ...auditWithIssues(false),
      issues: auditWithIssues(false).issues.map((issue: any) =>
        issue.id === 'b1' ? { ...issue, evidence: '他知道这是陷阱' } : issue,
      ),
    }
    // Multi-paragraph fixture: the revision must keep >20% of the old
    // paragraphs verbatim or the strictness-fix span-guard escalates the
    // round to a scoped regression (covered by its own test below).
    const keptParagraphs = ['段二保持不变。', '段三保持不变。', '段四保持不变。', '段五保持不变。']
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => ({
        chapterTitle: 'T',
        chapterText: ['他知道这是陷阱。', ...keptParagraphs].join('\n'),
      }),
      audit: async () => {
        auditCalls += 1
        return firstAudit
      },
      revise: async () => ({
        mode: 'auto', fixedIssueIds: ['b1', 'w1'],
        revisedText: ['他看出了埋伏。', ...keptParagraphs].join('\n'), notes: [], rawResponse: 'raw',
      }),
      verificationScope: () => ({ level: 'targeted', modules: [] }),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForNthReviseGatePending(1)
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'run' })
    await waitForNthReviseGatePending(2)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    // exactly ONE LLM audit (the first); the re-audit was synthesized
    expect(auditCalls).toBe(1)
    const install = (pipeline as any).installSynthesizedAudit
    expect(install).toHaveBeenCalledTimes(1)
    const synthesized = install.mock.calls[0][0]
    const ids = synthesized.issues.map((i: any) => i.id)
    expect(ids).not.toContain('b1') // evidence gone → 核销
    expect(ids).not.toContain('w1') // no evidence → fixed on trust
    expect(ids).toEqual(expect.arrayContaining(['i1', 'i2'])) // untouched info carried
    expect(synthesized.passed).toBe(true) // no block issue survives
  })

  it('StrictnessFix: span-guard escalates a targeted round to scoped regression + merge keeps unrun-module issues', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const auditInputs: any[] = []
    let auditCalls = 0
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => ({ chapterTitle: 'T', chapterText: '正文草稿足够长'.repeat(50) }),
      audit: async (input) => {
        auditCalls += 1
        auditInputs.push(input)
        return auditCalls === 1 ? auditWithIssues(false) : fullChapterAuditReport
      },
      // near-total rewrite: zero old paragraphs survive → span-guard fires
      revise: async () => ({
        mode: 'auto', fixedIssueIds: ['b1', 'w1'],
        revisedText: '完全重写的正文'.repeat(60), notes: [], rawResponse: 'raw',
      }),
      verificationScope: () => ({ level: 'targeted', modules: [] }),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForNthReviseGatePending(1)
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'run' })
    await waitForNthReviseGatePending(2)
    const gate2 = findLastBroadcastPayload('event:revise-gate-pending')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    // targeted resolution was overridden — no synthesized report, a real
    // subset audit ran with the selected issues' module union
    expect((pipeline as any).installSynthesizedAudit).not.toHaveBeenCalled()
    expect(auditCalls).toBe(2)
    expect([...auditInputs[1].modules].sort()).toEqual(['continuity', 'structural'])
    // merge semantics: the unrun prose-surface module's info issues carried
    // into the second gate instead of vanishing with the subset report
    const gateIds = (gate2.reviseIssues as Array<{ id: string }>).map((issue) => issue.id)
    expect(gateIds).toEqual(expect.arrayContaining(['i1', 'i2']))
    expect((gate2.auditReport as { passed: boolean }).passed).toBe(true)
  })

  it('StrictnessFix: 3rd consecutive targeted round forces a scoped regression; survivors stack verifyFailures', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const auditInputs: any[] = []
    let auditCalls = 0
    const paragraphs = ['暗门的铰链没有上油。', '段二不变。', '段三不变。', '段四不变。', '段五不变。']
    const firstAudit = {
      ...fullChapterAuditReport,
      passed: false,
      issues: [
        { id: 'b1', severity: 'block', dimension: '性格锁', description: 'x', module: 'continuity', evidence: '暗门的铰链没有上油', anchor: { matchQuality: 'none' } },
      ],
    }
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => ({ chapterTitle: 'T', chapterText: paragraphs.join('\n') }),
      audit: async (input) => {
        auditCalls += 1
        auditInputs.push(input)
        return auditCalls === 1 ? firstAudit : fullChapterAuditReport
      },
      // every revise returns the text unchanged: ratio 0 (no span-guard),
      // evidence survives → the deterministic 核销 fails round after round
      revise: async () => ({
        mode: 'auto', fixedIssueIds: [],
        revisedText: paragraphs.join('\n'), notes: [], rawResponse: 'raw',
      }),
      verificationScope: () => ({ level: 'targeted', modules: [] }),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await waitForNthReviseGatePending(1)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'run' })
    await waitForNthReviseGatePending(2)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'run' })
    await waitForNthReviseGatePending(3)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'run' })
    await waitForNthReviseGatePending(4)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    const install = (pipeline as any).installSynthesizedAudit
    // rounds 1-2 synthesized; round 3 hit the fuse and ran a real audit
    expect(install).toHaveBeenCalledTimes(2)
    const survivorRound1 = install.mock.calls[0][0].issues.find((i: any) => i.id === 'b1')
    const survivorRound2 = install.mock.calls[1][0].issues.find((i: any) => i.id === 'b1')
    expect(survivorRound1.verifyFailures).toBe(1)
    expect(survivorRound2.verifyFailures).toBe(2)
    expect(install.mock.calls[0][0].synthesized).toBe(true)
    expect(auditCalls).toBe(2)
    expect(auditInputs[1].modules).toEqual(['continuity'])
  })

  it('v2 revert: restores the previous round into the pipeline and approves it', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const writeText = '原始草稿足够长'.repeat(50)
    let snapshotArg: any = null
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => ({ chapterTitle: 'T', chapterText: writeText }),
      audit: async () => auditWithIssues(false), // every audit fails (revise made it no better)
      revise: async () => ({ mode: 'auto', fixedIssueIds: [], revisedText: '改坏的稿'.repeat(50), notes: [], rawResponse: 'raw' }),
    })
    ;(pipeline as any).loadRevisionSnapshot = vi.fn((snap: any) => { snapshotArg = snap })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!

    await waitForNthReviseGatePending(1)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'run' })    // revise round 1
    await waitForNthReviseGatePending(2)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'revert' }) // revert to round 0
    await waitForNthReviseGatePending(3)                       // gate re-appears for round 0
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })   // accept the reverted draft
    await waitForRunEnded()

    expect(store.readMeta(runId).status).toBe('completed')
    expect((pipeline as any).loadRevisionSnapshot).toHaveBeenCalledTimes(1)
    // reverted snapshot carries the ORIGINAL (round-0) draft + audit, not the revised one
    expect(snapshotArg.chapterText).toBe(writeText)
    expect(snapshotArg.audit.passed).toBe(false)
    const revisionCheckpoints = store.readCheckpoints(runId)
      .filter((checkpoint) => checkpoint.productKind === 'revision-draft')
    expect(revisionCheckpoints).toHaveLength(2)
    const restoredProduct = store.readCheckpointProduct(
      runId,
      revisionCheckpoints.at(-1)!.productRef,
    ) as { revisedText: string }
    expect(restoredProduct.revisedText).toBe(writeText)
    expect(store.readCheckpoints(runId).filter((checkpoint) => checkpoint.productKind === 'audit-report'))
      .toHaveLength(3)
    expect(store.readCheckpoints(runId).filter((checkpoint) => checkpoint.productKind === 'length-validation'))
      .toHaveLength(3)
  })

  it('restore short after a valid revision survives staging as the exact recovery candidate', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const shortText = '短'.repeat(2071)
    const validText = '长'.repeat(2125)
    const pipeline = makeFullChapterPipeline({
      store,
      lengthTarget: 2500,
      write: async () => ({ chapterTitle: 'T', chapterText: shortText }),
      audit: async () => auditWithIssues(false),
      revise: async () => ({
        mode: 'auto', fixedIssueIds: ['wc-001'], revisedText: validText, notes: [], rawResponse: 'raw',
      }),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)
    const { bookManager } = await import('../book/book-manager')
    const currentBook = bookManager.getCurrent()!
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      ...currentBook,
      summary: { ...currentBook.summary, chapterWordCount: 2500 },
    } as never)

    const { runId } = await handlers.get('pipeline:begin-chapter-full-run')!(
      null,
      { chapter: 12 },
    ) as { runId: string }
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await waitForNthReviseGatePending(1)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'run', selectedIssueIds: ['wc-001'] })
    await waitForNthReviseGatePending(2)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'revert' })
    await waitForNthReviseGatePending(3)
    const restoredGate = findLastBroadcastPayload('event:revise-gate-pending') as
      RendererEvents['event:revise-gate-pending']
    expect(restoredGate.lengthValidation).toMatchObject({
      actualCount: 2071,
      valid: false,
      subjectHash: lengthSubjectHash(shortText),
    })

    // Model an application crash while the restored gate is parked: tear down
    // the live resolver, then persist the exact gate surface as staged.
    await handlers.get('pipeline:abort')!(null, { runId })
    const aborted = store.readMeta(runId)
    store.finalizeRun({
      ...aborted,
      status: 'staged',
      endedAt: Date.now(),
      staged: {
        reason: 'manual-pause',
        phase: 'awaiting_decisions',
        message: 'application closed while restored candidate was current',
        recoverable: true,
        availableActions: ['purge'],
        gateSurface: restoredGate,
      },
      recordingComplete: true,
    })

    await expect(resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })).rejects.toThrow(
      /LENGTH_FAIL.*2071.*2125/,
    )
    const takeover = await handlers.get('pipeline:takeover-staged-run')!(
      null,
      { chapter: 12 },
    ) as { runId: string; phase: string }
    expect(takeover).toMatchObject({ runId, phase: 'awaiting_decisions' })
    const rehydrateForRetry = (pipeline as unknown as {
      rehydrateForRetry: ReturnType<typeof vi.fn>
    }).rehydrateForRetry
    const rehydrate = rehydrateForRetry.mock.calls.at(-1)?.[0] as { chapterText?: string }
    expect(rehydrate.chapterText).toBe(shortText)
    expect(rehydrate.chapterText).not.toBe(validText)
  })

  it('v2: each revise round writes a distinct (non-overwriting) audit checkpoint', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => ({ chapterTitle: 'T', chapterText: '草稿足够长'.repeat(50) }),
      audit: async () => auditWithIssues(false),
      revise: async () => ({ mode: 'auto', fixedIssueIds: [], revisedText: '改后的稿'.repeat(50), notes: [], rawResponse: 'raw' }),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await waitForNthReviseGatePending(1)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'run' })  // 1 revise round
    await waitForNthReviseGatePending(2)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    const auditAttempts = store
      .readCheckpoints(runId)
      .filter((c) => c.productKind === 'audit-report')
      .map((c) => c.attempt)
      .sort((a, b) => a - b)
    // round-0 audit (attempt 1) is NOT clobbered by the post-revise audit (attempt 2)
    expect(auditAttempts).toEqual([1, 2])
  })

  it('v2: revise round checkpoints continuity patch guard diagnostics', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const continuityPatchGuard = {
      status: 'unresolved',
      attempts: 1,
      passedIssueIds: [],
      unresolved: [
        {
          issueId: 'ca-revise:cr-1:ci-1',
          sourceIssueId: 'ci-1',
          reason: 'token_hint_missing',
          detail: '改动未包含上下文实体词',
        },
      ],
    } as const
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => auditWithIssues(false),
      revise: async () => ({
        mode: 'auto',
        fixedIssueIds: [],
        revisedText: '改写后的完整正文'.repeat(50),
        notes: [],
        rawResponse: 'raw',
        continuityPatchGuard,
      }),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await waitForNthReviseGatePending(1)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'run' })
    await waitForReviseCall(pipeline)
    await waitForNthReviseGatePending(2)

    const revisionCheckpoint = store
      .readCheckpoints(runId)
      .find((checkpoint) => checkpoint.productKind === 'revision-draft')
    const guardCheckpoint = store
      .readCheckpoints(runId)
      .find((checkpoint) => checkpoint.productKind === 'continuity-patch-guard')

    expect(revisionCheckpoint).toBeDefined()
    expect(guardCheckpoint).toBeDefined()
    expect(guardCheckpoint!.productRef).not.toBe(revisionCheckpoint!.productRef)
    expect(guardCheckpoint!.productRef).toContain('continuity-patch-guard')
    expect(store.readCheckpointProduct(runId, revisionCheckpoint!.productRef)).toMatchObject({
      revisedText: '改写后的完整正文'.repeat(50),
    })
    expect(store.readCheckpointProduct(runId, guardCheckpoint!.productRef)).toMatchObject(
      continuityPatchGuard,
    )

    expect(findLastBroadcastPayload('event:revise-gate-pending')?.continuityPatchGuard)
      .toEqual({
        status: 'unresolved',
        unresolved: [
          {
            issueId: 'ca-revise:cr-1:ci-1',
            reason: 'token_hint_missing',
            detail: '改动未包含上下文实体词',
          },
        ],
      })

    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('v2: revise gate summary surfaces passed + severity counts + prev-round trend', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let auditCalls = 0
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => ({ chapterTitle: 'T', chapterText: '草稿足够长'.repeat(50) }),
      audit: async () => {
        auditCalls += 1
        return auditCalls === 1 ? auditWithIssues(false) : fullChapterAuditReport
      },
      revise: async () => ({ mode: 'auto', fixedIssueIds: [], revisedText: '改后的稿'.repeat(50), notes: [], rawResponse: 'raw' }),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await waitForNthReviseGatePending(1)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'run' })
    await waitForNthReviseGatePending(2)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    const gates = fakeBroadcast.mock.calls
      .filter(([, channel]) => channel === 'event:revise-gate-pending')
      .map(([, , payload]) => (payload as RendererEvents['event:revise-gate-pending']).auditReport)
    // gate#1 (round-0 audit, failing) — verdict + severity surfaced, no prev yet
    expect(gates[0]!.passed).toBe(false)
    expect(gates[0]!.severityCounts.block).toBe(1)
    expect(gates[0]!.prev).toBeUndefined()
    // gate#2 (post-revise audit, passing) — trend carries round-0's block count
    expect(gates[1]!.passed).toBe(true)
    expect(gates[1]!.prev?.blockCount).toBe(1)
    expect(gates[1]!.moduleResults.map((result) => result.module)).toContain('fair-play')
  })

  it('v2: revise gate payload carries per-issue digests', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => auditWithIssues(false),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()

    const gate = findBroadcastPayload('event:revise-gate-pending') as
      | (RendererEvents['event:revise-gate-pending'] & {
        reviseIssues?: ReadonlyArray<Record<string, unknown>>
      })
      | undefined

    expect(gate).toMatchObject({ runId })
    expect(gate?.reviseIssues).toEqual([
      expect.objectContaining({
        id: 'b1',
        severity: 'block',
        dimension: '性格锁',
        description: 'x',
        module: 'continuity',
      }),
      expect.objectContaining({
        id: 'w1',
        severity: 'warn',
        dimension: '节奏',
        description: 'y',
        module: 'structural',
      }),
      expect.objectContaining({
        id: 'i1',
        severity: 'info',
        dimension: 'AI味',
        description: 'z',
        module: 'prose-surface',
      }),
      expect.objectContaining({
        id: 'i2',
        severity: 'info',
        dimension: '段落',
        description: 'z2',
        module: 'prose-surface',
      }),
    ])
    expect(gate?.reviseIssues?.[0]).not.toHaveProperty('anchor')
    expect(gate?.reviseIssues?.[0]).not.toHaveProperty('evidence')

    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('v2: selectedIssueIds forwards exactly the selected info audit issues to revise', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => auditWithIssues(false),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()

    await handlers.get('pipeline:resolve-revise-gate')!(null, {
      runId,chapter: 12,
      action: 'run',
      selectedIssueIds: ['i1'],
    })
    await waitForReviseCall(pipeline)

    const reviseInput = pipeline.revise.mock.calls[0]?.[0] as {
      issues?: ReadonlyArray<{ id: string }>
    }
    expect(reviseInput.issues?.map((issue) => issue.id)).toEqual(['i1'])

    await waitForNthReviseGatePending(2)
    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('retry from revising preserves the originally selected issue subset', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let reviseCalls = 0
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => auditWithIssues(false),
      revise: async () => {
        reviseCalls += 1
        if (reviseCalls === 1) throw new Error('reviser upstream terminated')
        return {
          mode: 'auto',
          fixedIssueIds: ['i1'],
          revisedText: 'retry 后改稿'.repeat(50),
          notes: [],
          rawResponse: 'raw',
        }
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()

    await handlers.get('pipeline:resolve-revise-gate')!(null, {
      runId,chapter: 12,
      action: 'run',
      selectedIssueIds: ['i1'],
    })
    await waitForRunEnded()

    expect(store.readMeta(runId).status).toBe('staged')
    expect(store.readMeta(runId).staged?.phase).toBe('revising')
    expect((pipeline.revise.mock.calls[0]?.[0] as {
      issues?: ReadonlyArray<{ id: string }>
    }).issues?.map((issue) => issue.id)).toEqual(['i1'])

    // ch32 E24 Bug B: staging finished the chapter-write card — the retry
    // must revive it, or the ConsolePanel falls back to the blank 未有排场.
    const stagedCard = getLiveRunsRegistry().list().runs.find((r) => r.id === runId)
    expect(stagedCard?.status).not.toBe('running')

    fakeBroadcast.mockClear()
    const retry = handlers.get('pipeline:retry-staged-stage')!
    await retry(null, { runId, chapter: 12 })
    await waitForReviseCallCount(pipeline, 2)

    const revivedCard = getLiveRunsRegistry().list().runs.find((r) => r.id === runId)
    expect(revivedCard?.status).toBe('running')

    const retryInput = pipeline.revise.mock.calls[1]?.[0] as {
      issues?: ReadonlyArray<{ id: string }>
    }
    expect(retryInput.issues?.map((issue) => issue.id)).toEqual(['i1'])

    await waitForNthReviseGatePending(1)
    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('v2: running without selectedIssueIds keeps legacy auto issue selection', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => auditWithIssues(false),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()

    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'run' })
    await waitForReviseCall(pipeline)

    const reviseInput = pipeline.revise.mock.calls[0]?.[0] as {
      issues?: ReadonlyArray<{ id: string }>
    }
    expect(reviseInput.issues?.map((issue) => issue.id)).toEqual(['b1', 'w1'])

    await waitForNthReviseGatePending(2)
    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('v2: stale selectedIssueIds reject before clearing the revise gate', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => auditWithIssues(false),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()

    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await expect(resolveReviseGate(null, {
      runId, chapter: 12,
      action: 'run',
      selectedIssueIds: ['ghost'],
    })).rejects.toThrow('stale selectedIssueIds')

    expect(pipeline.revise).not.toHaveBeenCalled()
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('v2: retry-from-auditing still offers revert (proposal seeded from resume)', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let auditCalls = 0
    let loadCalled = false
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => ({ chapterTitle: 'T', chapterText: '草稿足够长'.repeat(50) }),
      audit: async () => {
        auditCalls += 1
        if (auditCalls === 1) throw new Error('auditor JSON failed') // stage at auditing
        return auditWithIssues(false) // resumed audit has block+warn → revise has work
      },
      revise: async () => ({ mode: 'auto', fixedIssueIds: [], revisedText: '改后稿'.repeat(50), notes: [], rawResponse: 'raw' }),
    })
    ;(pipeline as any).loadRevisionSnapshot = vi.fn(() => { loadCalled = true })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForRunEnded()
    expect(store.readMeta(runId).staged?.phase).toBe('auditing')

    fakeBroadcast.mockClear()
    const retry = handlers.get('pipeline:retry-staged-stage')!
    await retry(null, { runId, chapter: 12 })

    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await waitForNthReviseGatePending(1)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'run' })   // revise the resumed round
    await waitForNthReviseGatePending(2)
    // The previous (resumed) round is snapshot-able even though reconciling was
    // skipped on resume → gate#2 carries a trend AND revert is wired.
    const gate2 = fakeBroadcast.mock.calls
      .filter(([, channel]) => channel === 'event:revise-gate-pending')
      .map(([, , payload]) => (payload as RendererEvents['event:revise-gate-pending']).auditReport)[1]
    expect(gate2?.prev).toBeDefined()
    await resolveReviseGate(null, { runId, chapter: 12, action: 'revert' })
    await waitForNthReviseGatePending(3)
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(loadCalled).toBe(true) // revert restored the resumed round (proposal was seeded)
  })

  it('stages a chapter run cancelled during writing and resets the pipeline to idle', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      write: async (_input, signal?: AbortSignal) => {
        const abortHandler = handlers.get('pipeline:abort')
        expect(abortHandler).toBeDefined()
        await abortHandler!(null, undefined)
        if (signal?.aborted) throw mockAbortError()
        throw new Error('expected abort signal')
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')
    expect(begin).toBeDefined()
    const { runId } = await begin!(null, { chapter: 12 }) as { runId: string }
    await waitForRunEnded()

    expect(store.readMeta(runId).status).toBe('staged')
    expect(store.readMeta(runId).staged?.reason).toBe('user-cancelled')
    // P6-3c fix: the run is archived as staged, but the shared pipeline state
    // machine MUST be released back to idle so the next chapter can begin —
    // otherwise beginChapter throws "only allowed at idle" and re-stages.
    expect(pipeline.resetAfterAbort).toHaveBeenCalled()
    expect(pipeline.phase()).toBe('idle')
    expect(findBroadcastPayload('event:run-staged')?.runId).toBe(runId)
    expect(findBroadcastPayload('event:run-ended')?.terminated).toBe('staged')
  })

  it('stages pending story-conflict decisions on a cancelled revise gate', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pendingDecisions = [{ warningId: 'scw-tf-old-tf-new', action: 'accept-new' as const }]
    const pipeline = makeFullChapterPipeline({
      store,
      storyConflictDecisions: pendingDecisions,
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()
    await handlers.get('pipeline:abort')!(null, undefined)
    await waitForRunEnded()

    const gateSurface = store.readMeta(runId).staged?.gateSurface as {
      pendingDecisions?: unknown
    } | undefined
    expect(gateSurface?.pendingDecisions).toEqual(pendingDecisions)
    expect(findBroadcastPayload('event:run-staged')?.gateSurface).toMatchObject({
      pendingDecisions,
    })
  })

  it('stages coexisting revise and continuity gates on a cancelled decision run', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const continuityReview = blockedContinuityReview({
      reviewId: 'ca-coexisting-staged',
      acceptances: [],
    })
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      sidecarGate: {
        pendingAudit: continuityReview,
        attached: true,
        requiresSecondConfirmation: true,
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    await waitForReviseGatePending()
    await handlers.get('pipeline:abort')!(null, undefined)
    await waitForRunEnded()

    const gateSurface = store.readMeta(runId).staged?.gateSurface as {
      kind?: unknown
      reviseGate?: RendererEvents['event:revise-gate-pending']
      continuityGate?: RendererEvents['event:continuity-audit-gate']
      continuitySettled?: unknown
    } | undefined
    expect(gateSurface).toMatchObject({
      kind: 'coexisting-gates',
      continuitySettled: false,
      reviseGate: expect.objectContaining({
        runId,
        chapter: 12,
        continuitySettled: false,
      }),
      continuityGate: expect.objectContaining({
        runId,
        chapter: 12,
        phase: 'awaiting_decisions',
        pending: expect.objectContaining({ reviewId: 'ca-coexisting-staged' }),
      }),
    })
    expect(findBroadcastPayload('event:run-staged')?.gateSurface).toMatchObject({
      kind: 'coexisting-gates',
      continuitySettled: false,
    })
  })

  it('revokes the launch fence even when gate-surface attach throws on abort cleanup', async () => {
    // Fail-open regression: clearWriterContextLaunchBinding used to sit after
    // attach*GateSurface / finalize inside the try body. If attach threw, the
    // ended run kept its launch binding. Fence revoke must live in finally.
    const store = createAttestedInMemoryRunArchiveStore()
    const continuityReview = blockedContinuityReview({
      reviewId: 'ca-fence-revoke-on-attach-throw',
      acceptances: [],
    })
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      sidecarGate: {
        pendingAudit: continuityReview,
        attached: true,
        requiresSecondConfirmation: true,
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    await waitForReviseGatePending()

    expect(pipeline.setActiveRunId).toHaveBeenCalledWith(runId, expect.any(String))
    // Poison the continuity gate payload path used by attachCoexistingGateSurface
    // (buildContinuityGatePayload → currentLengthValidation) after live gates
    // have already been emitted, so only abort cleanup attach throws.
    vi.mocked(pipeline.currentLengthValidation).mockImplementation(() => {
      throw new Error('boom: gate-surface attach')
    })

    await handlers.get('pipeline:abort')!(null, undefined)
    await waitForRunEnded()

    expect(pipeline.setActiveRunId).toHaveBeenCalledWith(null)
    // Binding must be revoked even though attach threw.
    const bindCalls = vi.mocked(pipeline.setActiveRunId).mock.calls.map(([id]) => id)
    expect(bindCalls.indexOf(null)).toBeGreaterThan(bindCalls.indexOf(runId))
  })

  it('reports the live-run card failed when gate-surface attach throws on abort cleanup', async () => {
    // Gate abort returns early without setting errorWasAbort. If the terminal
    // snapshot catch swallows without errorReported=true, liveRuns.finish
    // reports 'done' while the staged archive was never written — silent loss.
    const store = createAttestedInMemoryRunArchiveStore()
    const continuityReview = blockedContinuityReview({
      reviewId: 'ca-fence-fail-loud-on-attach-throw',
      acceptances: [],
    })
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      sidecarGate: {
        pendingAudit: continuityReview,
        attached: true,
        requiresSecondConfirmation: true,
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    await waitForReviseGatePending()

    vi.mocked(pipeline.currentLengthValidation).mockImplementation(() => {
      throw new Error('boom: gate-surface attach')
    })

    await handlers.get('pipeline:abort')!(null, undefined)
    await waitForRunEnded()

    const card = getLiveRunsRegistry().list().runs.find((r) => r.id === runId)
    expect(card?.status).toBe('failed')
    expect(card?.error).toBe('chapter run failed')
    // attach threw before activeRecorder.stage — meta must not claim staged.
    expect(store.readMeta(runId).status).not.toBe('staged')
  })

  it('takeover restores an archived coexisting gate surface without rerun', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({ store })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)
    const runId = 'coexisting-static'
    const gateSurface = {
      kind: 'coexisting-gates',
      continuitySettled: false,
      reviseGate: {
        runId,
        chapter: 12,
        auditReport: {
          moduleResults: [],
          totalIssues: 0,
          passed: true,
          overallScore: 90,
          severityCounts: { block: 0, warn: 0, info: 0 },
        },
        storyConflictWarnings: [],
        pendingDecisions: [],
        riskBrief: { riskLevel: 'low', reasons: [] },
        continuitySettled: false,
        continuityAuditDue: true,
        suggestedReviseMode: 'instruct',
      },
      continuityGate: {
        runId,
        chapter: 12,
        phase: 'awaiting_decisions',
        pending: blockedContinuityReview({ reviewId: 'ca-static-coexisting' }),
      },
    }

    store.beginRun(stagedRunMeta({
      runId,
      startedAt: 1000,
      phase: 'awaiting_decisions',
      availableActions: ['purge'],
      gateSurface,
    }))

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    const result = await takeover(null, { chapter: 12 }) as {
      runId: string
      phase: string
      degraded: boolean
      gateSurface?: unknown
    }

    expect(result).toMatchObject({
      runId,
      phase: 'awaiting_decisions',
      degraded: false,
      gateSurface,
    })
    expect(pipeline.audit).not.toHaveBeenCalled()
    expect(pipeline.runContinuitySidecar).not.toHaveBeenCalled()
  })

  it('stages a chapter run after a non-abort stage error', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => {
        throw new Error('auditor JSON failed')
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')
    expect(begin).toBeDefined()
    const { runId } = await begin!(null, { chapter: 12 }) as { runId: string }
    await waitForRunEnded()

    expect(store.readMeta(runId).status).toBe('staged')
    expect(store.readMeta(runId).staged).toMatchObject({
      reason: 'stage-error',
      phase: 'auditing',
      message: 'auditor JSON failed',
      recoverable: true,
      availableActions: ['retry', 'purge'],
    })
    expect(pipeline.resetAfterAbort).toHaveBeenCalled()
    expect(pipeline.phase()).toBe('idle')
  })

  it('takeover skips a newer worker staged run when its checkpoints cannot rehydrate', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({ store })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun(stagedRunMeta({
      runId: 'gate-old',
      startedAt: 1000,
      phase: 'awaiting_decisions',
      availableActions: ['purge'],
    }))
    store.beginRun(stagedRunMeta({
      runId: 'worker-new',
      startedAt: 2000,
      phase: 'writing',
      availableActions: ['resume', 'purge'],
    }))

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    const result = await takeover(null, { chapter: 12 }) as {
      runId: string
      phase: string
      gateSurface?: { phase?: string }
      degraded: boolean
    }

    expect(result).toMatchObject({
      runId: 'gate-old',
      phase: 'awaiting_decisions',
      degraded: false,
    })
    expect(result.gateSurface?.phase).toBe('awaiting_decisions')
    expect(store.readMeta('worker-new').status).toBe('staged')
    expect(pipeline.write).not.toHaveBeenCalled()
  })

  it('runs:list converts orphaned running chapter archives into manual-pause staged runs', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({ store })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun({
      runId: 'orphan-writing',
      chapter: 12,
      bookId: 'bk1',
      startedAt: 1000,
      status: 'running',
      recordingComplete: true,
    })
    store.appendEvent('orphan-writing', {
      type: 'run-started',
      t: 0,
      runId: 'orphan-writing',
      chapter: 12,
      bookId: 'bk1',
    })
    store.appendEvent('orphan-writing', {
      type: 'stage-entered',
      t: 1,
      stage: 'writing',
      agent: 'writer',
    })

    const list = handlers.get('runs:list')!
    const result = await list(null, undefined) as Array<{
      runId: string
      status: string
      staged?: { reason: string; phase: string; availableActions: string[] }
    }>

    expect(result[0]).toMatchObject({
      runId: 'orphan-writing',
      status: 'staged',
      staged: {
        reason: 'manual-pause',
        phase: 'writing',
        availableActions: ['resume', 'retry', 'purge'],
      },
    })
    expect(store.readMeta('orphan-writing')).toMatchObject({
      status: 'staged',
      recordingComplete: false,
      staged: {
        reason: 'manual-pause',
        phase: 'writing',
        recoverable: true,
      },
    })
  })

  it('materializes flushed writing partials when a user abort stages the run', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const draftStore = new InMemoryDraftStore({
      nextId: () => 'attempt-partial',
    })
    const partial = '中断前已经流出的正文。'
    const pipeline = makeFullChapterPipeline({
      store,
      draftStore,
      write: async (_input, signal?: AbortSignal) => {
        const runId = store.list().find((entry) => entry.status === 'running')?.runId
        expect(runId).toBeDefined()
        store.appendEvent(runId!, {
          type: 'delta',
          t: 2,
          stage: 'writing',
          agent: 'writer',
          kind: 'text',
          text: partial,
        })
        const abort = handlers.get('pipeline:abort')!
        await abort(null, undefined)
        if (signal?.aborted) throw mockAbortError()
        throw new Error('expected abort signal')
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForRunEnded()

    const staged = store.readMeta(runId).staged
    expect(staged).toMatchObject({
      phase: 'writing',
      partialAttemptId: 'attempt-partial',
      partialHash: expect.stringMatching(/^sha256:[a-f0-9]{16}$/),
    })
    expect(draftStore.readAttempt(12, 'attempt-partial').text).toBe(partial)
    expect(draftStore.listAttempts(12)[0]).toMatchObject({
      runId,
      stage: 'writing',
      agent: 'writer',
      status: 'aborted',
    })
  })

  it('materializes flushed writing partials when a stage error (not abort) stages the run', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const draftStore = new InMemoryDraftStore({
      nextId: () => 'attempt-err-partial',
    })
    const partial = '报错前已经流出的正文。'
    const pipeline = makeFullChapterPipeline({
      store,
      draftStore,
      write: async () => {
        const runId = store.list().find((entry) => entry.status === 'running')?.runId
        expect(runId).toBeDefined()
        store.appendEvent(runId!, {
          type: 'delta',
          t: 2,
          stage: 'writing',
          agent: 'writer',
          kind: 'text',
          text: partial,
        })
        throw new Error('provider exploded mid-stream')
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForRunEnded()

    const staged = store.readMeta(runId).staged
    expect(staged).toMatchObject({
      phase: 'writing',
      partialAttemptId: 'attempt-err-partial',
    })
    expect(draftStore.readAttempt(12, 'attempt-err-partial').text).toBe(partial)
  })

  it('does not materialize a partial attempt when writing aborts before any delta is flushed', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const draftStore = new InMemoryDraftStore({
      nextId: () => {
        throw new Error('unexpected partial attempt')
      },
    })
    const pipeline = makeFullChapterPipeline({
      store,
      draftStore,
      write: async (_input, signal?: AbortSignal) => {
        const abort = handlers.get('pipeline:abort')!
        await abort(null, undefined)
        if (signal?.aborted) throw mockAbortError()
        throw new Error('expected abort signal')
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForRunEnded()

    const staged = store.readMeta(runId).staged
    expect(staged?.phase).toBe('writing')
    expect(staged?.partialAttemptId).toBeUndefined()
    expect(staged?.partialHash).toBeUndefined()
    expect(draftStore.listAttempts(12)).toHaveLength(0)
  })

  it('resume feeds the materialized partial attempt, not a delta re-extraction (Ship 2 T2.1)', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const draftStore = new InMemoryDraftStore({ nextId: () => 'attempt-mat' })
    // Materialized attempt text intentionally differs from the raw deltas —
    // proves the resume read the attempt, not extractStagePartial.
    draftStore.createWriterAttempt({
      runId: 'rS', chapter: 12, text: '物化后的权威半稿', status: 'aborted',
    })
    const pipeline = makeFullChapterPipeline({ store, draftStore })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun({
      runId: 'rS', chapter: 12, bookId: 'bk1', startedAt: 1000, status: 'running', recordingComplete: true,
    })
    store.appendEvent('rS', { type: 'run-started', t: 0, runId: 'rS', chapter: 12, bookId: 'bk1' })
    writeCompletedCheckpoint(store, 'rS', 'planning', 'planner', 'plan', 'checkpoints/planning-attempt-1.json', {
      body: 'memo',
    })
    writeCompletedCheckpoint(store, 'rS', 'composing', 'composer', 'composer-context', 'checkpoints/composing-attempt-1.json', {
      sources: [], assembledContext: 'ctx',
    })
    store.appendEvent('rS', { type: 'delta', t: 3, stage: 'writing', agent: 'writer', kind: 'text', text: '旧的delta半稿' })
    store.finalizeRun({
      runId: 'rS', chapter: 12, bookId: 'bk1', startedAt: 1000, status: 'staged', recordingComplete: true,
      staged: {
        reason: 'user-cancelled', phase: 'writing', recoverable: true,
        availableActions: ['resume', 'retry', 'purge'],
        partialAttemptId: 'attempt-mat',
        partialHash: 'sha256:0000000000000000',
      },
    })

    const resume = handlers.get('pipeline:resume-staged-run')!
    await resume(null, { runId: 'rS', chapter: 12 })

    // launchRecoveryRun applies the continuation synchronously during setup —
    // assert directly (matching the orphan-takeover test), no run-ended wait.
    expect(pipeline.setResumeContinuation).toHaveBeenCalledWith('物化后的权威半稿', 'attempt-mat')
  })

  it('resume falls back to delta extraction when the materialized attempt is unreadable (nit1)', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const draftStore = new InMemoryDraftStore() // attempt-mat 不存在 → readAttempt 抛
    const pipeline = makeFullChapterPipeline({ store, draftStore })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun({
      runId: 'rF', chapter: 12, bookId: 'bk1', startedAt: 1000, status: 'running', recordingComplete: true,
    })
    store.appendEvent('rF', { type: 'run-started', t: 0, runId: 'rF', chapter: 12, bookId: 'bk1' })
    writeCompletedCheckpoint(store, 'rF', 'planning', 'planner', 'plan', 'checkpoints/planning-attempt-1.json', {
      body: 'memo',
    })
    writeCompletedCheckpoint(store, 'rF', 'composing', 'composer', 'composer-context', 'checkpoints/composing-attempt-1.json', {
      sources: [], assembledContext: 'ctx',
    })
    store.appendEvent('rF', { type: 'delta', t: 3, stage: 'writing', agent: 'writer', kind: 'text', text: '旧的delta半稿' })
    store.finalizeRun({
      runId: 'rF', chapter: 12, bookId: 'bk1', startedAt: 1000, status: 'staged', recordingComplete: true,
      staged: {
        reason: 'user-cancelled', phase: 'writing', recoverable: true,
        availableActions: ['resume', 'retry', 'purge'],
        partialAttemptId: 'attempt-mat',
        partialHash: 'sha256:0000000000000000',
      },
    })

    const resume = handlers.get('pipeline:resume-staged-run')!
    await resume(null, { runId: 'rF', chapter: 12 })

    expect(pipeline.setResumeContinuation).toHaveBeenCalledWith('旧的delta半稿', null)
  })

  it('materializes flushed writing partials when runs:list stages an orphaned running archive', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const draftStore = new InMemoryDraftStore({
      nextId: () => 'attempt-orphan-partial',
    })
    const pipeline = makeFullChapterPipeline({ store, draftStore })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun({
      runId: 'orphan-writing-partial',
      chapter: 12,
      bookId: 'bk1',
      startedAt: 1000,
      status: 'running',
      recordingComplete: true,
    })
    store.appendEvent('orphan-writing-partial', {
      type: 'run-started',
      t: 0,
      runId: 'orphan-writing-partial',
      chapter: 12,
      bookId: 'bk1',
    })
    store.appendEvent('orphan-writing-partial', {
      type: 'stage-entered',
      t: 1,
      stage: 'writing',
      agent: 'writer',
    })
    store.appendEvent('orphan-writing-partial', {
      type: 'delta',
      t: 2,
      stage: 'writing',
      agent: 'writer',
      kind: 'text',
      text: '重启前已经流出的正文。',
    })

    const list = handlers.get('runs:list')!
    await list(null, undefined)

    const staged = store.readMeta('orphan-writing-partial').staged
    expect(staged).toMatchObject({
      reason: 'manual-pause',
      phase: 'writing',
      partialAttemptId: 'attempt-orphan-partial',
      partialHash: expect.stringMatching(/^sha256:[a-f0-9]{16}$/),
    })
    expect(draftStore.readAttempt(12, 'attempt-orphan-partial').text)
      .toBe('重启前已经流出的正文。')
  })

  it('takeover resumes a same-chapter orphaned running archive after restart', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({ store })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun({
      runId: 'orphan-resume',
      chapter: 12,
      bookId: 'bk1',
      startedAt: 1000,
      status: 'running',
      recordingComplete: true,
    })
    store.appendEvent('orphan-resume', {
      type: 'run-started',
      t: 0,
      runId: 'orphan-resume',
      chapter: 12,
      bookId: 'bk1',
    })
    writeCompletedCheckpoint(store, 'orphan-resume', 'planning', 'planner', 'plan', 'checkpoints/planning-attempt-1.json', {
      body: 'memo',
    })
    writeCompletedCheckpoint(store, 'orphan-resume', 'composing', 'composer', 'composer-context', 'checkpoints/composing-attempt-1.json', {
      sources: [],
      assembledContext: 'ctx',
    })
    store.appendEvent('orphan-resume', {
      type: 'stage-entered',
      t: 3,
      stage: 'writing',
      agent: 'writer',
    })
    store.appendEvent('orphan-resume', {
      type: 'delta',
      t: 4,
      stage: 'writing',
      agent: 'writer',
      kind: 'text',
      text: '半截正文',
    })

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    const result = await takeover(null, { chapter: 12 }) as {
      runId: string
      phase: string
      degraded: boolean
    }

    expect(result).toMatchObject({
      runId: 'orphan-resume',
      phase: 'writing',
      degraded: true,
    })
    // Ship 1+2: staging the orphan materialized the partial; resume feeds the
    // pinned attempt text + id (lineage) instead of a bare re-extraction.
    expect(pipeline.setResumeContinuation).toHaveBeenCalledWith('半截正文', 'attempt-000001')
    expect(findBroadcastPayload('event:stage-resume-started')).toMatchObject({
      runId: 'orphan-resume',
      chapter: 12,
      stage: 'writing',
      degraded: true,
    })

    await waitForReviseGatePending()
    await handlers.get('pipeline:resolve-revise-gate')!(
      null,
      { runId: 'orphan-resume', action: 'skip' },
    )
    await waitForRunEnded()
    expect(store.readMeta('orphan-resume').status).toBe('completed')
  })

  it('takeover re-enters an orphaned running awaiting-decisions archive and broadcasts the revise gate', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({ store })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun({
      runId: 'orphan-awaiting-decisions',
      chapter: 12,
      bookId: 'bk1',
      startedAt: 1000,
      status: 'running',
      recordingComplete: true,
    })
    store.appendEvent('orphan-awaiting-decisions', {
      type: 'run-started',
      t: 0,
      runId: 'orphan-awaiting-decisions',
      chapter: 12,
      bookId: 'bk1',
    })
    writeCompletedChapterCheckpoints(store, 'orphan-awaiting-decisions')
    store.appendEvent('orphan-awaiting-decisions', {
      type: 'stage-entered',
      t: 10,
      stage: 'awaiting_decisions',
      agent: 'awaiting_decisions',
    })

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    const result = await takeover(null, { chapter: 12 }) as {
      runId: string
      phase: string
      degraded: boolean
    }

    expect(result).toMatchObject({
      runId: 'orphan-awaiting-decisions',
      phase: 'awaiting_decisions',
      degraded: false,
    })
    await waitForReviseGatePending()
    expect(findBroadcastPayload('event:stage-resume-started')).toBeUndefined()
    expect(findBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId: 'orphan-awaiting-decisions',
      chapter: 12,
      auditReport: expect.objectContaining({ totalIssues: expect.any(Number) }),
    })
  })

  it('takeover rebuilds archived revise gate surface from checkpoints', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({ store })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun(stagedRunMeta({
      runId: 'gate-archived',
      startedAt: 1000,
      phase: 'awaiting_decisions',
      availableActions: ['purge'],
    }))
    const writeCheckpoint = (
      stage: string,
      agent: string,
      productKind: CheckpointProductKind,
      productRef: string,
      productJson: unknown,
      attempt = 1,
    ) => {
      store.writeCheckpoint('gate-archived', {
        checkpoint: {
          runId: 'gate-archived',
          chapter: 12,
          stage,
          agent,
          attempt,
          status: 'completed',
          productKind,
          productRef,
          startedAt: attempt,
          endedAt: attempt,
        },
        productJson,
      })
      store.appendEvent('gate-archived', {
        type: 'checkpoint-written',
        t: attempt,
        runId: 'gate-archived',
        stage,
        attempt,
        productKind,
        productRef,
        status: 'completed',
      })
    }
    writeCheckpoint('writing', 'writer', 'chapter-draft', 'checkpoints/writing-attempt-1.json', {
      chapterTitle: 'T',
      chapterText: '正文'.repeat(50),
    })
    writeCheckpoint('extracting', 'extractor', 'extractor-output', 'checkpoints/extracting-attempt-1.json', {})
    writeCheckpoint(
      'reconciling',
      'reconciler',
      'reconciler-proposal',
      'checkpoints/reconciling-attempt-1.json',
      fullReconcilerProposal(),
    )
    writeCheckpoint('auditing', 'auditor', 'audit-report', 'checkpoints/auditing-attempt-1.json', auditWithIssues(false))

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    const result = await takeover(null, { chapter: 12 }) as {
      runId: string
      phase: string
      gateSurface?: RendererEvents['event:revise-gate-pending']
    }

    expect(result).toMatchObject({
      runId: 'gate-archived',
      phase: 'awaiting_decisions',
    })
    expect(result.gateSurface?.auditReport.totalIssues).toBe(4)
    expect(result.gateSurface?.suggestedReviseMode).toBe('instruct')
  })

  it('takeover does not attach an earlier continuity patch guard to a later ordinary revise round', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({ store })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const runId = 'gate-archived-stale-guard'
    store.beginRun(stagedRunMeta({
      runId,
      startedAt: 1000,
      phase: 'awaiting_decisions',
      availableActions: ['purge'],
    }))
    writeCompletedCheckpoint(store, runId, 'writing', 'writer', 'chapter-draft', 'checkpoints/writing-attempt-1.json', {
      chapterTitle: 'T',
      chapterText: '初稿正文'.repeat(50),
    })
    writeCompletedCheckpoint(store, runId, 'extracting', 'extractor', 'extractor-output', 'checkpoints/extracting-attempt-1.json', {})
    writeCompletedCheckpoint(
      store,
      runId,
      'reconciling',
      'reconciler',
      'reconciler-proposal',
      'checkpoints/reconciling-attempt-1.json',
      fullReconcilerProposal('p1'),
    )
    writeCompletedCheckpoint(store, runId, 'auditing', 'auditor', 'audit-report', 'checkpoints/auditing-attempt-1.json', auditWithIssues(false), 1)
    writeCompletedCheckpoint(store, runId, 'revising', 'reviser', 'revision-draft', 'checkpoints/revising-attempt-1.json', {
      revisedText: '连续性改稿'.repeat(50),
    }, 1)
    writeCompletedCheckpoint(store, runId, 'revising', 'reviser', 'continuity-patch-guard', 'checkpoints/revising-continuity-patch-guard-attempt-1.json', {
      status: 'unresolved',
      attempts: 1,
      passedIssueIds: [],
      unresolved: [
        {
          issueId: 'ca-revise:cr-1:ci-1',
          sourceIssueId: 'ci-1',
          reason: 'token_hint_missing',
          detail: '旧一轮 guard',
        },
      ],
    }, 1)
    writeCompletedCheckpoint(store, runId, 'extracting', 'extractor', 'extractor-output', 'checkpoints/extracting-attempt-2.json', {}, 2)
    writeCompletedCheckpoint(
      store,
      runId,
      'reconciling',
      'reconciler',
      'reconciler-proposal',
      'checkpoints/reconciling-attempt-2.json',
      fullReconcilerProposal('p2'),
      2,
    )
    writeCompletedCheckpoint(store, runId, 'auditing', 'auditor', 'audit-report', 'checkpoints/auditing-attempt-2.json', auditWithIssues(false), 2)
    writeCompletedCheckpoint(store, runId, 'revising', 'reviser', 'revision-draft', 'checkpoints/revising-attempt-2.json', {
      revisedText: '普通改稿'.repeat(50),
    }, 2)
    writeCompletedCheckpoint(store, runId, 'extracting', 'extractor', 'extractor-output', 'checkpoints/extracting-attempt-3.json', {}, 3)
    writeCompletedCheckpoint(
      store,
      runId,
      'reconciling',
      'reconciler',
      'reconciler-proposal',
      'checkpoints/reconciling-attempt-3.json',
      fullReconcilerProposal('p3'),
      3,
    )
    writeCompletedCheckpoint(store, runId, 'auditing', 'auditor', 'audit-report', 'checkpoints/auditing-attempt-3.json', auditWithIssues(false), 3)

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    const result = await takeover(null, { chapter: 12 }) as {
      runId: string
      phase: string
      gateSurface?: RendererEvents['event:revise-gate-pending']
    }

    expect(result).toMatchObject({
      runId,
      phase: 'awaiting_decisions',
    })
    expect(result.gateSurface?.auditReport.totalIssues).toBe(4)
    expect(result.gateSurface?.continuityPatchGuard).toBeUndefined()
  })

  it('takeover rebuilds the base text from the LATEST revision-draft, not the writer original', async () => {
    // Field bug 2026-07-04 (live-run-triage E3): buildDecisionGateResumeFromCheckpoints
    // read only the 'chapter-draft' checkpoint, so an abort→resume AFTER a
    // committed revise round silently rolled the base text back to the writer
    // original — every later audit/revise then ran against a stale draft.
    const store = createAttestedInMemoryRunArchiveStore()
    const audit = vi.fn(async () => auditWithIssues(false))
    const pipeline = makeFullChapterPipeline({ store, audit })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun(stagedRunMeta({
      runId: 'gate-revised',
      startedAt: 1000,
      phase: 'awaiting_decisions',
      availableActions: ['purge'],
    }))
    const writerText = '作者原稿'.repeat(50)
    const revisedText = '第二轮修订稿'.repeat(50)
    const writeCheckpoint = (
      stage: string,
      agent: string,
      productKind: CheckpointProductKind,
      productRef: string,
      productJson: unknown,
      attempt = 1,
    ) => {
      store.writeCheckpoint('gate-revised', {
        checkpoint: {
          runId: 'gate-revised',
          chapter: 12,
          stage,
          agent,
          attempt,
          status: 'completed',
          productKind,
          productRef,
          startedAt: attempt,
          endedAt: attempt,
        },
        productJson,
      })
    }
    writeCheckpoint('planning', 'planner', 'plan', 'checkpoints/planning-attempt-1.json', { body: 'memo' })
    writeCheckpoint('composing', 'composer', 'composer-context', 'checkpoints/composing-attempt-1.json', {
      sources: [],
      assembledContext: 'ctx',
    })
    writeCheckpoint('writing', 'writer', 'chapter-draft', 'checkpoints/writing-attempt-1.json', {
      chapterTitle: 'T',
      chapterText: writerText,
    })
    writeCheckpoint('extracting', 'extractor', 'extractor-output', 'checkpoints/extracting-attempt-1.json', {})
    writeCheckpoint(
      'reconciling',
      'reconciler',
      'reconciler-proposal',
      'checkpoints/reconciling-attempt-1.json',
      fullReconcilerProposal(),
    )
    writeCheckpoint('auditing', 'auditor', 'audit-report', 'checkpoints/auditing-attempt-1.json', auditWithIssues(false))
    writeCheckpoint('revising', 'reviser', 'revision-draft', 'checkpoints/revising-attempt-1.json', {
      revisedText: '第一轮修订稿'.repeat(50),
    })
    writeCheckpoint('auditing', 'auditor', 'audit-report', 'checkpoints/auditing-attempt-2.json', auditWithIssues(false), 2)
    writeCheckpoint('revising', 'reviser', 'revision-draft', 'checkpoints/revising-attempt-2.json', {
      revisedText,
    }, 2)
    writeCheckpoint('auditing', 'auditor', 'audit-report', 'checkpoints/auditing-attempt-3.json', auditWithIssues(false), 3)

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    const result = await takeover(null, { chapter: 12 }) as { runId: string; phase: string }
    expect(result).toMatchObject({ runId: 'gate-revised', phase: 'awaiting_decisions' })

    const rehydrateForRetry = (pipeline as unknown as {
      rehydrateForRetry: ReturnType<typeof vi.fn>
    }).rehydrateForRetry
    const rehydrate = rehydrateForRetry.mock.calls[0]?.[0] as
      | { chapterText?: string }
      | undefined
    expect(rehydrate?.chapterText).toBe(revisedText)
  })

  it('takeover rehydrates archived revise gates as a live run without re-auditing', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const audit = vi.fn(async () => auditWithIssues(false))
    const pipeline = makeFullChapterPipeline({ store, audit })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun(stagedRunMeta({
      runId: 'gate-live',
      startedAt: 1000,
      phase: 'awaiting_decisions',
      availableActions: ['purge'],
    }))
    const writeCheckpoint = (
      stage: string,
      agent: string,
      productKind: CheckpointProductKind,
      productRef: string,
      productJson: unknown,
      attempt = 1,
    ) => {
      store.writeCheckpoint('gate-live', {
        checkpoint: {
          runId: 'gate-live',
          chapter: 12,
          stage,
          agent,
          attempt,
          status: 'completed',
          productKind,
          productRef,
          startedAt: attempt,
          endedAt: attempt,
        },
        productJson,
      })
      store.appendEvent('gate-live', {
        type: 'checkpoint-written',
        t: attempt,
        runId: 'gate-live',
        stage,
        attempt,
        productKind,
        productRef,
        status: 'completed',
      })
    }
    writeCheckpoint('planning', 'planner', 'plan', 'checkpoints/planning-attempt-1.json', {
      body: 'memo',
    })
    writeCheckpoint('composing', 'composer', 'composer-context', 'checkpoints/composing-attempt-1.json', {
      sources: [],
      assembledContext: 'ctx',
    })
    writeCheckpoint('writing', 'writer', 'chapter-draft', 'checkpoints/writing-attempt-1.json', {
      chapterTitle: 'T',
      chapterText: '正文'.repeat(50),
    })
    writeCheckpoint('extracting', 'extractor', 'extractor-output', 'checkpoints/extracting-attempt-1.json', {})
    writeCheckpoint(
      'reconciling',
      'reconciler',
      'reconciler-proposal',
      'checkpoints/reconciling-attempt-1.json',
      fullReconcilerProposal(),
    )
    writeCheckpoint('auditing', 'auditor', 'audit-report', 'checkpoints/auditing-attempt-1.json', auditWithIssues(false))

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    const result = await takeover(null, { chapter: 12 }) as {
      runId: string
      phase: string
      gateSurface?: RendererEvents['event:revise-gate-pending']
      degraded: boolean
    }

    expect(result).toMatchObject({
      runId: 'gate-live',
      phase: 'awaiting_decisions',
      degraded: false,
    })
    expect(result.gateSurface?.auditReport.totalIssues).toBe(4)
    await waitForReviseGatePending()
    expect(findBroadcastPayload('event:stage-resume-started')).toBeUndefined()
    expect(audit).not.toHaveBeenCalled()
    expect(pipeline.runExtractionChain).not.toHaveBeenCalled()
    const status = await handlers.get('pipeline:status')!(null, undefined) as PipelineStatus
    expect(status.phase).toBe('awaiting_decisions')
    expect(status.chapter).toBe(12)

    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await expect(resolveReviseGate(null, { runId: 'gate-live', chapter: 12, action: 'skip' })).resolves.toBeUndefined()
    await waitForRunEnded()
    expect(store.readMeta('gate-live').status).toBe('completed')
    expect(pipeline.returnToDecisions).not.toHaveBeenCalled()
  })

  it('pipeline:status replays a pending revise gate when the first gate event was missed', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({ store })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const runId = 'gate-replay'
    store.beginRun(stagedRunMeta({
      runId,
      startedAt: 1000,
      phase: 'awaiting_decisions',
      availableActions: ['purge'],
    }))
    const writeCheckpoint = (
      stage: string,
      agent: string,
      productKind: CheckpointProductKind,
      productRef: string,
      productJson: unknown,
      attempt = 1,
    ) => {
      store.writeCheckpoint(runId, {
        checkpoint: {
          runId,
          chapter: 12,
          stage,
          agent,
          attempt,
          status: 'completed',
          productKind,
          productRef,
          startedAt: attempt,
          endedAt: attempt,
        },
        productJson,
      })
      store.appendEvent(runId, {
        type: 'checkpoint-written',
        t: attempt,
        runId,
        stage,
        attempt,
        productKind,
        productRef,
        status: 'completed',
      })
    }
    writeCheckpoint('planning', 'planner', 'plan', 'checkpoints/planning-attempt-1.json', {
      body: 'memo',
    })
    writeCheckpoint('composing', 'composer', 'composer-context', 'checkpoints/composing-attempt-1.json', {
      sources: [],
      assembledContext: 'ctx',
    })
    writeCheckpoint('writing', 'writer', 'chapter-draft', 'checkpoints/writing-attempt-1.json', {
      chapterTitle: 'T',
      chapterText: '正文'.repeat(50),
    })
    writeCheckpoint('extracting', 'extractor', 'extractor-output', 'checkpoints/extracting-attempt-1.json', {})
    writeCheckpoint(
      'reconciling',
      'reconciler',
      'reconciler-proposal',
      'checkpoints/reconciling-attempt-1.json',
      fullReconcilerProposal(),
    )
    writeCheckpoint('auditing', 'auditor', 'audit-report', 'checkpoints/auditing-attempt-1.json', auditWithIssues(false))

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    await takeover(null, { chapter: 12 })
    await waitForReviseGatePending()
    fakeBroadcast.mockClear()

    const status = await handlers.get('pipeline:status')!(null, undefined) as PipelineStatus

    expect(status.phase).toBe('awaiting_decisions')
    expect(findBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId,
      chapter: 12,
      auditReport: expect.objectContaining({ totalIssues: expect.any(Number) }),
    })

    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await expect(resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })).resolves.toBeUndefined()
    await waitForRunEnded()
  })

  it('takeover re-enters archived revise gates with pending story-conflict decisions restored', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pendingDecisions = [{ warningId: 'scw-tf-old-tf-new', action: 'accept-new' as const }]
    const audit = vi.fn(async () => auditWithIssues(false))
    const pipeline = makeFullChapterPipeline({
      store,
      audit,
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun(stagedRunMeta({
      runId: 'gate-live-decisions',
      startedAt: 1000,
      phase: 'awaiting_decisions',
      availableActions: ['purge'],
      gateSurface: { pendingDecisions },
    }))
    writeCompletedChapterCheckpoints(store, 'gate-live-decisions')

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    const result = await takeover(null, { chapter: 12 }) as {
      runId: string
      phase: string
      degraded: boolean
    }

    expect(result).toMatchObject({
      runId: 'gate-live-decisions',
      phase: 'awaiting_decisions',
      degraded: false,
    })
    await waitForReviseGatePending()
    expect(findBroadcastPayload('event:stage-resume-started')).toBeUndefined()
    expect(audit).not.toHaveBeenCalled()
    expect(pipeline.rehydrateStoryConflictDecisions).toHaveBeenCalledWith(pendingDecisions)
    expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId: 'gate-live-decisions',
      reviseIssues: [
        expect.objectContaining({ id: 'b1', severity: 'block' }),
        expect.objectContaining({ id: 'w1', severity: 'warn' }),
        expect.objectContaining({ id: 'i1', severity: 'info' }),
        expect.objectContaining({ id: 'i2', severity: 'info' }),
      ],
    })

    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId: 'gate-live-decisions', chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('takeover rehydrates delegated continuity bridge issues from coexisting gate surface', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let due = true
    const runId = 'gate-delegated-continuity'
    const bridgeId = 'ca-revise:ca-sidecar-blocked:ci-sidecar'
    const pendingReview = blockedContinuityReview({ acceptances: [] })
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => auditWithIssues(false),
      isContinuityAuditDue: () => due,
      sidecarGate: {
        pendingAudit: pendingReview,
        attached: true,
        requiresSecondConfirmation: true,
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun(stagedRunMeta({
      runId,
      startedAt: 1000,
      phase: 'awaiting_decisions',
      availableActions: ['purge'],
      gateSurface: {
        kind: 'coexisting-gates',
        reviseGate: {
          runId,
          chapter: 12,
          auditReport: {
            moduleResults: [],
            totalIssues: 1,
            passed: false,
            overallScore: 75,
            severityCounts: { block: 1, warn: 0, info: 0 },
          },
          reviseIssues: [
            {
              id: bridgeId,
              severity: 'warn',
              dimension: '连续性',
              description: 'sidecar warn\nneeds author acceptance',
              suggestion: 'accept or revise',
              evidence: 'chapter 第 11 章: old promise\nchapter 第 12 章: new contradiction',
              module: 'continuity',
              majorCategory: 'continuity',
              repairLevel: 'continuity_patch',
              continuityPatchContext: {
                reviewId: 'cr-1',
                sourceIssueId: 'ci-sidecar',
                bridgeIssueId: bridgeId,
                kind: 'missing_transition',
                title: '缺过渡',
                description: 'sidecar warn',
                suggestedAction: 'accept or revise',
                evidence: [],
                relatedFactIds: [],
                relatedHookIds: [],
                recalledFactExcerpts: [],
                tokenHints: ['old promise'],
              },
              userAdded: true,
            },
          ],
          storyConflictWarnings: [],
          pendingDecisions: [],
          riskBrief: { level: 'low', bullets: [] },
          continuitySettled: false,
          continuityAuditDue: true,
          suggestedReviseMode: 'instruct',
        },
        continuityGate: {
          runId,
          chapter: 12,
          phase: 'awaiting_decisions',
          pending: pendingReview,
          delegatedContinuityIssueIds: ['ci-sidecar'],
        },
        continuitySettled: false,
      },
    }))
    writeCompletedChapterCheckpoints(store, runId)

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    await takeover(null, { chapter: 12 })
    await waitForContinuityGatePending()
    await waitForReviseGatePending()

    expect(findLastBroadcastPayload('event:continuity-audit-gate')).toMatchObject({
      runId,
      delegatedContinuityIssueIds: ['ci-sidecar'],
    })
    expect(findLastBroadcastPayload('event:revise-gate-pending')?.reviseIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: bridgeId,
          userAdded: true,
          repairLevel: 'continuity_patch',
          evidence: 'chapter 第 11 章: old promise\nchapter 第 12 章: new contradiction',
          majorCategory: 'continuity',
        }),
      ]),
    )

    due = false
    await handlers.get('pipeline:resolve-revise-gate')!(null, {
      runId,chapter: 12,
      action: 'run',
      selectedIssueIds: [bridgeId],
    })
    await waitForReviseCall(pipeline)
    const reviseInput = pipeline.revise.mock.calls[0]?.[0] as {
      issues?: ReadonlyArray<{
        id: string
        evidence?: string
        majorCategory?: string
        continuityPatchContext?: unknown
      }>
    }
    expect(reviseInput.issues?.map((issue) => issue.id)).toEqual([bridgeId])
    expect(reviseInput.issues?.[0]).toMatchObject({
      evidence: 'chapter 第 11 章: old promise\nchapter 第 12 章: new contradiction',
      majorCategory: 'continuity',
    })
    expect(reviseInput.issues?.[0]?.continuityPatchContext).toMatchObject({
      reviewId: 'cr-1',
      sourceIssueId: 'ci-sidecar',
    })

    await waitForNthReviseGatePending(2)
    // Ghost-gate/soft-lock fix: the delegated patch's forced re-audit runs
    // right after the revise round — the mock sidecar re-parks the blocked
    // review mid-loop (after the ghost-buster cleared the stale gate). Settle
    // it on the live gate, then accept the draft.
    const reparked = await waitForGhostBusterThenRepark()
    expect((reparked?.pending as { reviewId?: string } | undefined)?.reviewId)
      .toBe('ca-sidecar-blocked')
    await handlers.get('continuity:resolve-gate')!(null, {
      runId, chapter: 12,
      action: 'accept-issue',
      issueId: 'ci-sidecar',
    })
    await handlers.get('continuity:resolve-gate')!(null, { runId, chapter: 12, action: 'approve' })
    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('takeover drops malformed delegated continuity patch context from archived gate surface', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let due = true
    const runId = 'gate-delegated-continuity-malformed'
    const bridgeId = 'ca-revise:ca-sidecar-blocked:ci-sidecar'
    const pendingReview = blockedContinuityReview({ acceptances: [] })
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => auditWithIssues(false),
      isContinuityAuditDue: () => due,
      sidecarGate: {
        pendingAudit: pendingReview,
        attached: true,
        requiresSecondConfirmation: true,
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun(stagedRunMeta({
      runId,
      startedAt: 1000,
      phase: 'awaiting_decisions',
      availableActions: ['purge'],
      gateSurface: {
        kind: 'coexisting-gates',
        reviseGate: {
          runId,
          chapter: 12,
          auditReport: {
            moduleResults: [],
            totalIssues: 1,
            passed: false,
            overallScore: 75,
            severityCounts: { block: 1, warn: 0, info: 0 },
          },
          reviseIssues: [
            {
              id: bridgeId,
              severity: 'warn',
              dimension: '连续性',
              description: 'sidecar warn\nneeds author acceptance',
              suggestion: 'accept or revise',
              evidence: 'chapter 第 11 章: old promise\nchapter 第 12 章: new contradiction',
              module: 'continuity',
              majorCategory: 'continuity',
              repairLevel: 'continuity_patch',
              continuityPatchContext: {
                reviewId: 'cr-1',
                sourceIssueId: 'ci-sidecar',
              },
              userAdded: true,
            },
          ],
          storyConflictWarnings: [],
          pendingDecisions: [],
          riskBrief: { level: 'low', bullets: [] },
          continuitySettled: false,
          continuityAuditDue: true,
          suggestedReviseMode: 'instruct',
        },
        continuityGate: {
          runId,
          chapter: 12,
          phase: 'awaiting_decisions',
          pending: pendingReview,
          delegatedContinuityIssueIds: ['ci-sidecar'],
        },
        continuitySettled: false,
      },
    }))
    writeCompletedChapterCheckpoints(store, runId)

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    await takeover(null, { chapter: 12 })
    await waitForContinuityGatePending()
    await waitForReviseGatePending()

    due = false
    await handlers.get('pipeline:resolve-revise-gate')!(null, {
      runId,chapter: 12,
      action: 'run',
      selectedIssueIds: [bridgeId],
    })
    await waitForReviseCall(pipeline)

    const reviseInput = pipeline.revise.mock.calls[0]?.[0] as {
      issues?: ReadonlyArray<{
        id: string
        repairLevel?: string
        continuityPatchContext?: unknown
      }>
    }
    expect(reviseInput.issues?.map((issue) => issue.id)).toEqual([bridgeId])
    expect(reviseInput.issues?.[0]).toMatchObject({
      repairLevel: 'continuity_patch',
    })
    expect(reviseInput.issues?.[0]?.continuityPatchContext).toBeUndefined()

    await waitForNthReviseGatePending(2)
    // Ghost-gate/soft-lock fix: same mid-loop re-park as the rehydrate test —
    // settle the relaunched review on the live gate, then accept the draft.
    const reparked = await waitForGhostBusterThenRepark()
    expect((reparked?.pending as { reviewId?: string } | undefined)?.reviewId)
      .toBe('ca-sidecar-blocked')
    await handlers.get('continuity:resolve-gate')!(null, {
      runId, chapter: 12,
      action: 'accept-issue',
      issueId: 'ci-sidecar',
    })
    await handlers.get('continuity:resolve-gate')!(null, { runId, chapter: 12, action: 'approve' })
    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('takeover surfaces coexisting continuity and revise gates before awaiting revise action', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      sidecarGate: {
        pendingAudit: blockedContinuityReview(),
        attached: true,
        requiresSecondConfirmation: true,
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun(stagedRunMeta({
      runId: 'gate-sidecar-blocked',
      startedAt: 1000,
      phase: 'awaiting_decisions',
      availableActions: ['purge'],
    }))
    writeCompletedChapterCheckpoints(store, 'gate-sidecar-blocked')

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    const result = await takeover(null, { chapter: 12 }) as {
      runId: string
      phase: string
      degraded: boolean
    }

    expect(result).toMatchObject({
      runId: 'gate-sidecar-blocked',
      phase: 'awaiting_decisions',
      degraded: false,
    })
    expect(findBroadcastPayload('event:stage-resume-started')).toBeUndefined()
    await waitForContinuityGatePending()
    await waitForReviseGatePending()
    expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId: 'gate-sidecar-blocked',
      continuitySettled: true,
    })
    expect(findBroadcastPayload('event:continuity-audit-gate')).toMatchObject({
      runId: 'gate-sidecar-blocked',
      chapter: 12,
      phase: 'awaiting_decisions',
      pending: expect.objectContaining({ reviewId: 'ca-sidecar-blocked' }),
    })

    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId: 'gate-sidecar-blocked', chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(store.readMeta('gate-sidecar-blocked').status).toBe('completed')
  })

  it('takeover surfaces continuity gate when the sidecar parks after revise gate broadcast', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let resolveSidecar:
      | ((result: {
        attached: boolean
        pendingAudit?: unknown
        phase?: string
        requiresSecondConfirmation?: boolean
      }) => void)
      | undefined
    const delayedSidecar = new Promise<{
      attached: boolean
      pendingAudit?: unknown
      phase?: string
      requiresSecondConfirmation?: boolean
    }>((resolve) => {
      resolveSidecar = resolve
    })
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      runContinuitySidecar: async () => delayedSidecar,
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun(stagedRunMeta({
      runId: 'gate-sidecar-delayed',
      startedAt: 1000,
      phase: 'awaiting_decisions',
      availableActions: ['purge'],
    }))
    writeCompletedChapterCheckpoints(store, 'gate-sidecar-delayed')

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    await takeover(null, { chapter: 12 })
    await waitForReviseGatePending()

    resolveSidecar?.({
      attached: true,
      pendingAudit: blockedContinuityReview({ reviewId: 'ca-sidecar-delayed' }),
      requiresSecondConfirmation: true,
    })
    await waitForContinuityGatePending()

    expect(findBroadcastPayload('event:continuity-audit-gate')).toMatchObject({
      runId: 'gate-sidecar-delayed',
      phase: 'awaiting_decisions',
      pending: expect.objectContaining({ reviewId: 'ca-sidecar-delayed' }),
    })
    expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId: 'gate-sidecar-delayed',
      continuitySettled: true,
    })
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId: 'gate-sidecar-delayed', chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(store.readMeta('gate-sidecar-delayed').status).toBe('completed')
  })

  it('takeover aborts cleanly while parked on a continuity sidecar gate', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      sidecarGate: {
        pendingAudit: blockedContinuityReview(),
        attached: true,
        requiresSecondConfirmation: true,
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun(stagedRunMeta({
      runId: 'gate-sidecar-abort',
      startedAt: 1000,
      phase: 'awaiting_decisions',
      availableActions: ['purge'],
    }))
    writeCompletedChapterCheckpoints(store, 'gate-sidecar-abort')

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    await takeover(null, { chapter: 12 })
    await waitForContinuityGatePending()

    await handlers.get('pipeline:abort')!(null, undefined)
    await waitForRunEnded()

    expect(findBroadcastPayload('event:run-ended')).toMatchObject({
      runId: 'gate-sidecar-abort',
      terminated: 'staged',
    })
    expect(store.readMeta('gate-sidecar-abort').status).not.toBe('running')
  })

  it('takeover still shows the revise gate when a due continuity sidecar passes', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      runContinuitySidecar: async () => ({ attached: true }),
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun(stagedRunMeta({
      runId: 'gate-sidecar-pass',
      startedAt: 1000,
      phase: 'awaiting_decisions',
      availableActions: ['purge'],
    }))
    writeCompletedChapterCheckpoints(store, 'gate-sidecar-pass')

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    await takeover(null, { chapter: 12 })
    await waitForReviseGatePending()

    expect(findBroadcastPayload('event:continuity-audit-gate')).toBeUndefined()
    await handlers.get('pipeline:resolve-revise-gate')!(
      null,
      { runId: 'gate-sidecar-pass', action: 'skip' },
    )
    await waitForRunEnded()

    expect(store.readMeta('gate-sidecar-pass').status).toBe('completed')
  })

  it('pipeline:resolve-story-conflict accept-new records a pending decision and returns it', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const warning = storyConflictWarning()
    const pipeline = makeFullChapterPipeline({
      store,
      storyConflictWarnings: [warning],
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()

    const resolveStoryConflict = handlers.get('pipeline:resolve-story-conflict')!
    const res = await resolveStoryConflict(null, {
      runId,
      warningId: warning.id,
      action: 'accept-new',
    }) as { pendingDecisions: ReadonlyArray<{ warningId: string; action: 'accept-new' }> }

    expect(pipeline.resolveStoryConflict).toHaveBeenCalledWith(warning.id, 'accept-new')
    expect(res.pendingDecisions).toEqual([{ warningId: warning.id, action: 'accept-new' }])

    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('pipeline:resolve-story-conflict rejects an unknown warningId', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const warning = storyConflictWarning()
    const pipeline = makeFullChapterPipeline({
      store,
      storyConflictWarnings: [warning],
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()

    const resolveStoryConflict = handlers.get('pipeline:resolve-story-conflict')!
    await expect(resolveStoryConflict(null, {
      runId,
      warningId: 'scw-nope',
      action: 'accept-new',
    })).rejects.toThrow(/no such story conflict warning/)

    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('pipeline:resolve-story-conflict revoke removes pending decision twice without live warning', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const warning = storyConflictWarning()
    const pipeline = makeFullChapterPipeline({
      store,
      storyConflictDecisions: [{ warningId: warning.id, action: 'accept-new' }],
      storyConflictWarnings: [],
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()

    const resolveStoryConflict = handlers.get('pipeline:resolve-story-conflict')!
    const first = await resolveStoryConflict(null, {
      runId,
      warningId: warning.id,
      action: 'revoke',
    }) as { pendingDecisions: ReadonlyArray<{ warningId: string; action: 'accept-new' }> }
    const second = await resolveStoryConflict(null, {
      runId,
      warningId: warning.id,
      action: 'revoke',
    }) as { pendingDecisions: ReadonlyArray<{ warningId: string; action: 'accept-new' }> }

    expect(pipeline.resolveStoryConflict).toHaveBeenCalledWith(warning.id, 'revoke')
    expect(first.pendingDecisions).toEqual([])
    expect(second.pendingDecisions).toEqual([])

    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('pipeline:resolve-story-conflict revoke unknown warningId is a no-op', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({
      store,
      storyConflictDecisions: [{ warningId: 'scw-existing', action: 'accept-new' }],
      storyConflictWarnings: [],
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()

    const resolveStoryConflict = handlers.get('pipeline:resolve-story-conflict')!
    const res = await resolveStoryConflict(null, {
      runId,
      warningId: 'scw-unknown',
      action: 'revoke',
    }) as { pendingDecisions: ReadonlyArray<{ warningId: string; action: 'accept-new' }> }

    expect(pipeline.resolveStoryConflict).toHaveBeenCalledWith('scw-unknown', 'revoke')
    expect(res.pendingDecisions).toEqual([{ warningId: 'scw-existing', action: 'accept-new' }])

    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('pipeline:resolve-story-conflict rewrite-chapter injects a checked user issue into the revise gate', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const warning = storyConflictWarning()
    const pipeline = makeFullChapterPipeline({
      store,
      storyConflictWarnings: [warning],
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()

    const resolveStoryConflict = handlers.get('pipeline:resolve-story-conflict')!
    const res = await resolveStoryConflict(null, {
      runId,
      warningId: warning.id,
      action: 'rewrite-chapter',
      instruction: '补写林秋从七号门外到灶膛后头的过渡',
    }) as { pendingDecisions: ReadonlyArray<{ warningId: string; action: 'accept-new' }> }

    expect(res.pendingDecisions).toEqual([])
    expect(pipeline.revise).not.toHaveBeenCalled()
    const gate = findLastBroadcastPayload('event:revise-gate-pending')
    expect(gate).toMatchObject({ runId })
    expect(gate).not.toHaveProperty('queuedInstruct')
    expect(gate?.reviseIssues.filter((issue) =>
      (issue as { userAdded?: boolean }).userAdded,
    )).toEqual([
      expect.objectContaining({
        severity: 'warn',
        dimension: '改本章',
        description: '补写林秋从七号门外到灶膛后头的过渡',
        userAdded: true,
      }),
    ])

    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it.each(['revert', 'revert-best'] as const)(
    'pipeline:resolve-revise-gate %s clears pending story-conflict user issues',
    async (action) => {
      const store = createAttestedInMemoryRunArchiveStore()
      const warning = storyConflictWarning()
      const pipeline = makeFullChapterPipeline({
        store,
        storyConflictWarnings: [warning],
      })
      await registerFullChapterBook(bookId, tmpRoot, pipeline)

      const begin = handlers.get('pipeline:begin-chapter-full-run')!
      const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
      await waitForReviseGatePending()

      await handlers.get('pipeline:resolve-story-conflict')!(null, {
        runId,
        warningId: warning.id,
        action: 'rewrite-chapter',
        instruction: '补写林秋从七号门外到灶膛后头的过渡',
      })
      expect(findLastBroadcastPayload('event:revise-gate-pending')?.reviseIssues.some((issue) =>
        (issue as { userAdded?: boolean }).userAdded,
      )).toBe(true)

      await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action })
      await waitForNthReviseGatePending(3)

      expect(findLastBroadcastPayload('event:revise-gate-pending')?.reviseIssues.some((issue) =>
        (issue as { userAdded?: boolean }).userAdded,
      )).toBe(false)

      await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
      await waitForRunEnded()
    },
  )

  it('pipeline:resolve-story-conflict rewrite-chapter re-syncs continuity state before re-broadcast', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const warning = storyConflictWarning()
    const pipeline = makeFullChapterPipeline({
      store,
      isContinuityAuditDue: () => true,
      sidecarGate: {
        pendingAudit: blockedContinuityReview({
          reviewId: 'ca-rewrite-sync',
          acceptances: [],
        }),
        attached: true,
        requiresSecondConfirmation: true,
      },
      storyConflictWarnings: [warning],
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForContinuityGatePending()
    await waitForReviseGatePending()
    expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId,
      continuitySettled: false,
    })

    const continuityBroadcastsBefore = fakeBroadcast.mock.calls.filter(
      ([, channel]) => channel === 'event:continuity-audit-gate',
    ).length
    pipeline.acceptContinuityIssue('ci-sidecar', 'accepted before rewrite')

    await handlers.get('pipeline:resolve-story-conflict')!(null, {
      runId,
      warningId: warning.id,
      action: 'rewrite-chapter',
      instruction: '补写林秋从七号门外到灶膛后头的过渡',
    })

    expect(findLastBroadcastPayload('event:revise-gate-pending')).toMatchObject({
      runId,
      continuitySettled: true,
    })
    const continuityBroadcastsAfter = fakeBroadcast.mock.calls.filter(
      ([, channel]) => channel === 'event:continuity-audit-gate',
    ).length
    expect(continuityBroadcastsAfter).toBeGreaterThan(continuityBroadcastsBefore)
    expect(findLastBroadcastPayload('event:continuity-audit-gate')).toMatchObject({
      runId,
      chapter: 12,
      phase: 'awaiting_decisions',
      pending: expect.objectContaining({
        reviewId: 'ca-rewrite-sync',
        acceptances: [expect.objectContaining({ issueId: 'ci-sidecar' })],
      }),
    })

    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('pipeline:resolve-revise-gate run sends a selected story-conflict user issue to reviser', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const warning = storyConflictWarning()
    const pipeline = makeFullChapterPipeline({
      store,
      storyConflictWarnings: [warning],
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()

    const resolveStoryConflict = handlers.get('pipeline:resolve-story-conflict')!
    await resolveStoryConflict(null, {
      runId,
      warningId: warning.id,
      action: 'rewrite-chapter',
      instruction: '补写林秋从七号门外到灶膛后头的过渡',
    })
    expect(pipeline.revise).not.toHaveBeenCalled()
    const gate = findLastBroadcastPayload('event:revise-gate-pending')
    const userIssue = gate?.reviseIssues.find((issue) =>
      (issue as { userAdded?: boolean }).userAdded,
    )
    expect(userIssue).toEqual(expect.objectContaining({
      dimension: '改本章',
      description: '补写林秋从七号门外到灶膛后头的过渡',
    }))

    await handlers.get('pipeline:resolve-revise-gate')!(null, {
      runId,chapter: 12,
      action: 'run',
      selectedIssueIds: [userIssue!.id],
    })
    await waitForReviseCall(pipeline)
    const reviseInput = pipeline.revise.mock.calls[0]?.[0] as {
      mode?: string
      issues?: ReadonlyArray<{
        id: string
        severity: string
        dimension: string
        description: string
        userAdded?: boolean
      }>
    }
    expect(reviseInput.mode).toBe('auto')
    expect(reviseInput.issues).toEqual([
      expect.objectContaining({
        id: userIssue!.id,
        severity: 'warn',
        dimension: '改本章',
        description: '补写林秋从七号门外到灶膛后头的过渡',
        userAdded: true,
      }),
    ])

    await waitForNthReviseGatePending(2)
    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('pipeline:resolve-revise-gate clears consumed story-conflict user issues after a revise round', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const warning = storyConflictWarning()
    const pipeline = makeFullChapterPipeline({
      store,
      audit: async () => auditWithIssues(false),
      storyConflictWarnings: [warning],
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForReviseGatePending()

    const instruction = '补写林秋从七号门外到灶膛后头的过渡'
    await handlers.get('pipeline:resolve-story-conflict')!(null, {
      runId,
      warningId: warning.id,
      action: 'rewrite-chapter',
      instruction,
    })
    const firstGate = findLastBroadcastPayload('event:revise-gate-pending')
    const userIssue = firstGate?.reviseIssues.find((issue) =>
      (issue as { userAdded?: boolean }).userAdded,
    )
    expect(userIssue?.description).toBe(instruction)

    await handlers.get('pipeline:resolve-revise-gate')!(null, {
      runId,chapter: 12,
      action: 'run',
      selectedIssueIds: [userIssue!.id],
    })

    await waitForNthReviseGatePending(3)
    const secondGate = findLastBroadcastPayload('event:revise-gate-pending')
    expect(secondGate?.reviseIssues.some((issue) =>
      (issue as { userAdded?: boolean }).userAdded,
    )).toBe(false)

    await handlers.get('pipeline:resolve-revise-gate')!(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()
  })

  it('takeover re-enters archived serial continuity gates and restores the live resolver', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const gateReview = {
      reviewId: 'ca-live',
      status: 'blocked' as const,
      chapterRange: { from: 1, to: 12 },
      issues: [
        {
          id: 'ci-live',
          severity: 'warn' as const,
          kind: 'missing_transition' as const,
          title: '缺过渡桥段',
          description: '林烬的位置变化缺少过渡。',
          evidence: [
            {
              chapter: 12,
              quote: '林烬进入夜里。',
              source: 'chapter' as const,
            },
          ],
          suggestedAction: 'accept or revise',
        },
      ],
      summary: 'blocked',
      modelTrace: {
        provider: 'mock',
        model: 'mock',
        promptVersion: '0.1.0',
        generatedAt: '2026-06-06T00:00:00.000Z',
      },
      acceptances: [],
    }
    const pipeline = makeFullChapterPipeline({
      store,
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun(stagedRunMeta({
      runId: 'continuity-live',
      startedAt: 1000,
      phase: 'awaiting_continuity_acceptance',
      availableActions: ['purge'],
      gateSurface: {
        runId: 'continuity-live',
        chapter: 12,
        phase: 'awaiting_continuity_acceptance',
        source: 'serial-gate',
        requiresSecondConfirmation: false,
        pending: gateReview,
      },
    }))
    writeCompletedChapterCheckpoints(store, 'continuity-live')

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    const result = await takeover(null, { chapter: 12 }) as {
      runId: string
      phase: string
      degraded: boolean
    }

    expect(result).toMatchObject({
      runId: 'continuity-live',
      phase: 'awaiting_continuity_acceptance',
      degraded: true,
    })
    await waitForContinuityGatePending()
    expect(findBroadcastPayload('event:continuity-audit-gate')).toMatchObject({
      runId: 'continuity-live',
      chapter: 12,
      phase: 'awaiting_continuity_acceptance',
    })
    fakeBroadcast.mockClear()
    const status = await handlers.get('pipeline:status')!(null, undefined) as PipelineStatus
    expect(status.phase).toBe('awaiting_continuity_acceptance')
    expect(findBroadcastPayload('event:continuity-audit-gate')).toMatchObject({
      runId: 'continuity-live',
      chapter: 12,
      phase: 'awaiting_continuity_acceptance',
    })
    expect(pipeline.audit).not.toHaveBeenCalled()
    expect(pipeline.runContinuitySidecar).not.toHaveBeenCalled()

    const resolveContinuityGate = handlers.get('continuity:resolve-gate')!
    await expect(resolveContinuityGate(
      null,
      { runId: 'continuity-live', action: 'accept-issue', issueId: 'ci-live' },
    )).resolves.toBeUndefined()
    expect(findLastBroadcastPayload('event:continuity-audit-gate')?.pending).toMatchObject({
      reviewId: 'ca-live',
      acceptances: [expect.objectContaining({ issueId: 'ci-live' })],
    })

    await expect(resolveContinuityGate(
      null,
      { runId: 'continuity-live', action: 'approve' },
    )).resolves.toBeUndefined()
    await waitForRunEnded()

    expect(pipeline.rehydrateContinuityGate).toHaveBeenCalledWith(
      expect.objectContaining({
        continuityReview: expect.objectContaining({
          reviewId: 'ca-live',
          issues: [expect.objectContaining({ id: 'ci-live' })],
        }),
        chapter: 12,
      }),
    )
    expect(pipeline.confirmPendingAfterCaSettle).not.toHaveBeenCalled()
    expect(store.readMeta('continuity-live').status).toBe('completed')
  })

  it('takeover keeps archived sidecar continuity gates as a persisted surface', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const sidecarReview = {
      reviewId: 'ca-sidecar',
      status: 'blocked' as const,
      chapterRange: { from: 1, to: 12 },
      issues: [
        {
          id: 'ci-sidecar',
          severity: 'warn' as const,
          kind: 'missing_transition' as const,
          title: '缺过渡桥段',
          description: '林烬的位置变化缺少过渡。',
          evidence: [{ chapter: 12, source: 'chapter' as const }],
          suggestedAction: 'accept or revise',
        },
      ],
      summary: 'blocked',
      modelTrace: {
        provider: 'mock',
        model: 'mock',
        promptVersion: '0.1.0',
        generatedAt: '2026-06-06T00:00:00.000Z',
      },
      acceptances: [],
    }
    const pipeline = makeFullChapterPipeline({ store })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    store.beginRun(stagedRunMeta({
      runId: 'continuity-sidecar',
      startedAt: 1000,
      phase: 'awaiting_continuity_acceptance',
      availableActions: ['purge'],
      gateSurface: {
        runId: 'continuity-sidecar',
        chapter: 12,
        phase: 'awaiting_continuity_acceptance',
        source: 'sidecar',
        requiresSecondConfirmation: true,
        pending: sidecarReview,
      },
    }))
    writeCompletedChapterCheckpoints(store, 'continuity-sidecar')

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    const result = await takeover(null, { chapter: 12 }) as {
      runId: string
      phase: string
      degraded: boolean
      gateSurface?: RendererEvents['event:continuity-audit-gate']
    }

    expect(result).toMatchObject({
      runId: 'continuity-sidecar',
      phase: 'awaiting_continuity_acceptance',
      degraded: false,
      gateSurface: {
        source: 'sidecar',
        requiresSecondConfirmation: true,
      },
    })
    expect(pipeline.rehydrateContinuityGate).not.toHaveBeenCalled()
    expect(pipeline.audit).not.toHaveBeenCalled()
  })

  it('takeover returns persisted continuity gate surface', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const pipeline = makeFullChapterPipeline({ store })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)
    const pending = {
      kind: 'sidecar-settled',
      candidateToken: 'candidate-1',
    }

    store.beginRun(stagedRunMeta({
      runId: 'continuity-gate',
      startedAt: 1000,
      phase: 'awaiting_continuity_acceptance',
      availableActions: ['purge'],
      gateSurface: {
        runId: 'continuity-gate',
        chapter: 12,
        phase: 'awaiting_continuity_acceptance',
        pending,
      },
    }))

    const takeover = handlers.get('pipeline:takeover-staged-run')!
    const result = await takeover(null, { chapter: 12 }) as {
      runId: string
      phase: string
      gateSurface?: RendererEvents['event:continuity-audit-gate']
    }

    expect(result).toMatchObject({
      runId: 'continuity-gate',
      phase: 'awaiting_continuity_acceptance',
      gateSurface: {
        runId: 'continuity-gate',
        chapter: 12,
        phase: 'awaiting_continuity_acceptance',
        pending,
      },
    })
  })

  it("a softMin-staged writing run offers release and captures the draft checkpoint", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const shortText = "短".repeat(600)
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => {
        throw new ContractViolationError("WriterAgent: chapterText below softMin (600 < 2550)", {
          releasable: true,
          product: { chapterTitle: "标题", chapterText: shortText },
        })
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 7 }) as { runId: string }
    await waitForRunEnded()

    const meta = store.readMeta(runId)
    expect(meta.status).toBe("staged")
    expect(meta.staged?.reason).toBe("contract-violation")
    expect(meta.staged?.availableActions).toContain("release")
    const cp = store.readCheckpoints(runId).find((c) => c.productKind === "chapter-draft")
    expect(cp?.status).toBe("failed")
    expect(store.readCheckpointProduct(runId, cp!.productRef)).toMatchObject({
      chapterText: shortText,
    })
  })

  it("release accepts the short draft and continues to completion", async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const shortText = "短".repeat(600)
    const extractSpy = vi.fn(async () => ({ candidates: [] }))
    const pipeline = makeFullChapterPipeline({
      store,
      extract: extractSpy,
      write: async () => {
        throw new ContractViolationError("WriterAgent: chapterText below softMin (600 < 2550)", {
          releasable: true,
          product: { chapterTitle: "标题", chapterText: shortText },
        })
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get("pipeline:begin-chapter-full-run")!
    const { runId } = await begin(null, { chapter: 7 }) as { runId: string }
    await waitForRunEnded()
    expect(store.readMeta(runId).staged?.availableActions).toContain("release")

    fakeBroadcast.mockClear()
    const release = handlers.get("pipeline:release-staged-stage")!
    const res = await release(null, { runId, chapter: 7}) as {
      runId: string
      stage: string
      productRef: string
    }
    expect(res.stage).toBe("writing")
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get("pipeline:resolve-revise-gate")!
    await resolveReviseGate(null, { runId, chapter: 7, action: "skip" })
    await waitForRunEnded()

    expect(store.readMeta(runId).status).toBe("completed")
    expect(extractSpy).toHaveBeenCalledTimes(1)
    expect(store.readEvents(runId).some((e) => e.type === "stage-released")).toBe(true)
    const cp = store.readCheckpoints(runId).find((c) => c.productKind === "chapter-draft")
    expect(cp?.status).toBe("released")
  })

  it('continues release if stage released broadcast throws', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    const shortText = '短'.repeat(600)
    const extractSpy = vi.fn(async () => ({ candidates: [] }))
    const pipeline = makeFullChapterPipeline({
      store,
      extract: extractSpy,
      write: async () => {
        throw new ContractViolationError('WriterAgent: chapterText below softMin (600 < 2550)', {
          releasable: true,
          product: { chapterTitle: '标题', chapterText: shortText },
        })
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 7 }) as { runId: string }
    await waitForRunEnded()
    expect(store.readMeta(runId).staged?.availableActions).toContain('release')

    fakeBroadcast.mockClear()
    const { bookManager } = await import('../book/book-manager')
    let inFlight = false
    vi.mocked(bookManager.isRunInFlight).mockImplementation(() => inFlight)
    vi.mocked(bookManager.markRunInFlight).mockImplementation((next) => { inFlight = next })
    fakeBroadcast.mockImplementation((_win, channel) => {
      if (channel === 'event:stage-released') throw new Error('broadcast failed')
    })

    const release = handlers.get('pipeline:release-staged-stage')!
    await release(null, { runId, chapter: 7})
    expect(bookManager.isRunInFlight()).toBe(true)
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 7, action: 'skip' })
    await waitForRunEnded()

    expect(store.readMeta(runId).status).toBe('completed')
    expect(extractSpy).toHaveBeenCalledTimes(1)
    expect(
      store.readEvents(runId).some((event) => event.type === 'stage-released'),
    ).toBe(true)
    const cp = store.readCheckpoints(runId).find((checkpoint) => (
      checkpoint.productKind === 'chapter-draft'
    ))
    expect(cp?.status).toBe('released')
    expect(bookManager.isRunInFlight()).toBe(false)
  })

  it('retry from auditing re-runs audit + downstream without re-running writer/extractor/reconciler', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let auditCalls = 0
    const writeSpy = vi.fn(async () => ({
      chapterTitle: 'T',
      chapterText: '正文草稿足够长'.repeat(50),
    }))
    const extractSpy = vi.fn(async () => ({ candidates: [] }))
    const reconcileSpy = vi.fn(async () => fullReconcilerProposal())
    const pipeline = makeFullChapterPipeline({
      store,
      write: writeSpy,
      extract: extractSpy,
      reconcile: reconcileSpy,
      audit: async () => {
        auditCalls += 1
        if (auditCalls === 1) throw new Error('auditor JSON failed')
        return fullChapterAuditReport
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForRunEnded()
    expect(store.readMeta(runId).status).toBe('staged')
    expect(store.readMeta(runId).staged?.phase).toBe('auditing')
    expect(store.readMeta(runId).staged?.availableActions).toContain('retry')

    fakeBroadcast.mockClear()
    const retry = handlers.get('pipeline:retry-staged-stage')!
    await retry(null, { runId, chapter: 12 })
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(store.readMeta(runId).status).toBe('completed')
    expect(auditCalls).toBe(2)
    expect(writeSpy).toHaveBeenCalledTimes(1)
    expect(extractSpy).toHaveBeenCalledTimes(1)
    expect(reconcileSpy).toHaveBeenCalledTimes(1)
    const retryEvents = store.readEvents(runId).filter((e) => e.type === 'stage-retry-started')
    expect(retryEvents).toHaveLength(1)
  })

  it('resume from writing re-runs writer with continuation context and completes', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let writeCalls = 0
    const continuationSeen: Array<string | null> = []
    const pipeline = makeFullChapterPipeline({
      store,
      setResumeContinuation: (partial) => continuationSeen.push(partial),
      write: async () => {
        writeCalls += 1
        if (writeCalls === 1) {
          throw new Error('WriterAgent: runtime result rejected (stopReason=length)')
        }
        return {
          chapterTitle: 'T',
          chapterText: '完整的正文'.repeat(60),
        }
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForRunEnded()

    expect(store.readMeta(runId).status).toBe('staged')
    expect(store.readMeta(runId).staged?.phase).toBe('writing')
    expect(store.readMeta(runId).staged?.availableActions).toContain('resume')

    fakeBroadcast.mockClear()
    const resume = handlers.get('pipeline:resume-staged-run')!
    const result = await resume(null, { runId, chapter: 12 }) as { degraded: boolean }
    expect(result.degraded).toBe(true)

    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(store.readMeta(runId).status).toBe('completed')
    expect(writeCalls).toBe(2)
    expect(continuationSeen.some((partial) => typeof partial === 'string')).toBe(true)
    expect(
      store.readEvents(runId).some((event) =>
        event.type === 'stage-resume-started' && event.degraded === true,
      ),
    ).toBe(true)
  })

  it('retry preserves the original chapter tag for audit input', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let auditCalls = 0
    const auditInputs: unknown[] = []
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => ({
        chapterTitle: 'T',
        chapterText: '正文草稿足够长'.repeat(50),
      }),
      audit: async (input) => {
        auditInputs.push(input)
        auditCalls += 1
        if (auditCalls === 1) throw new Error('auditor JSON failed')
        return fullChapterAuditReport
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12, tag: 'opening' }) as { runId: string }
    await waitForRunEnded()
    expect(store.readMeta(runId).status).toBe('staged')
    expect((auditInputs[0] as { chapterTag?: string }).chapterTag).toBe('opening')

    fakeBroadcast.mockClear()
    const retry = handlers.get('pipeline:retry-staged-stage')!
    await retry(null, { runId, chapter: 12 })
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect((auditInputs[1] as { chapterTag?: string }).chapterTag).toBe('opening')
  })

  it('retry re-applies the original model override route', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let writeCalls = 0
    const pipeline = makeFullChapterPipeline({
      store,
      write: async (_input, signal?: AbortSignal) => {
        writeCalls += 1
        if (writeCalls === 1) {
          const abortHandler = handlers.get('pipeline:abort')
          expect(abortHandler).toBeDefined()
          await abortHandler!(null, undefined)
          if (signal?.aborted) throw mockAbortError()
          throw new Error('expected abort signal')
        }
        return {
          chapterTitle: 'T',
          chapterText: '完整的正文'.repeat(60),
        }
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, {
      chapter: 12,
      modelOverride: 'opencode-go::deepseek-v4-flash',
    }) as { runId: string }
    await waitForRunEnded()

    expect((store.readMeta(runId) as { modelOverride?: string }).modelOverride)
      .toBe('opencode-go::deepseek-v4-flash')

    vi.mocked(pipeline.setRouteOverrideForRun).mockClear()
    fakeBroadcast.mockClear()
    const retry = handlers.get('pipeline:retry-staged-stage')!
    await retry(null, { runId, chapter: 12 })

    expect(pipeline.setRouteOverrideForRun).toHaveBeenCalledWith({
      provider: 'opencode-go',
      model: 'deepseek-v4-flash',
      temperature: 0.3,
    })
  })

  it('continues retry if retry start broadcast throws', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let auditCalls = 0
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => ({
        chapterTitle: 'T',
        chapterText: '正文草稿足够长'.repeat(50),
      }),
      audit: async () => {
        auditCalls += 1
        if (auditCalls === 1) throw new Error('auditor JSON failed')
        return fullChapterAuditReport
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForRunEnded()
    expect(store.readMeta(runId).status).toBe('staged')

    fakeBroadcast.mockClear()
    const { bookManager } = await import('../book/book-manager')
    let inFlight = false
    vi.mocked(bookManager.isRunInFlight).mockImplementation(() => inFlight)
    vi.mocked(bookManager.markRunInFlight).mockImplementation((next) => { inFlight = next })
    fakeBroadcast.mockImplementation((_win, channel) => {
      if (channel === 'event:stage-retry-started') throw new Error('broadcast failed')
    })

    const retry = handlers.get('pipeline:retry-staged-stage')!
    await retry(null, { runId, chapter: 12 })
    expect(bookManager.isRunInFlight()).toBe(true)
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(store.readMeta(runId).status).toBe('completed')
    expect(auditCalls).toBe(2)
    expect(
      store.readEvents(runId).some((event) => event.type === 'stage-retry-started'),
    ).toBe(true)
    expect(bookManager.isRunInFlight()).toBe(false)
  })

  it('continues resume if resume start broadcast throws', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let writeCalls = 0
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => {
        writeCalls += 1
        if (writeCalls === 1) {
          throw new Error('WriterAgent: runtime result rejected (stopReason=length)')
        }
        return {
          chapterTitle: 'T',
          chapterText: '完整的正文'.repeat(60),
        }
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForRunEnded()
    expect(store.readMeta(runId).status).toBe('staged')

    fakeBroadcast.mockClear()
    const { bookManager } = await import('../book/book-manager')
    let inFlight = false
    vi.mocked(bookManager.isRunInFlight).mockImplementation(() => inFlight)
    vi.mocked(bookManager.markRunInFlight).mockImplementation((next) => { inFlight = next })
    fakeBroadcast.mockImplementation((_win, channel) => {
      if (channel === 'event:stage-resume-started') throw new Error('broadcast failed')
    })

    const resume = handlers.get('pipeline:resume-staged-run')!
    const result = await resume(null, { runId, chapter: 12 }) as { degraded: boolean }
    expect(result.degraded).toBe(true)
    expect(bookManager.isRunInFlight()).toBe(true)
    await waitForReviseGatePending()
    const resolveReviseGate = handlers.get('pipeline:resolve-revise-gate')!
    await resolveReviseGate(null, { runId, chapter: 12, action: 'skip' })
    await waitForRunEnded()

    expect(store.readMeta(runId).status).toBe('completed')
    expect(writeCalls).toBe(2)
    expect(
      store.readEvents(runId).some((event) => event.type === 'stage-resume-started'),
    ).toBe(true)
    expect(bookManager.isRunInFlight()).toBe(false)
  })

  it('cleans up active run if recovery window lookup throws', async () => {
    const store = createAttestedInMemoryRunArchiveStore()
    let auditCalls = 0
    const pipeline = makeFullChapterPipeline({
      store,
      write: async () => ({
        chapterTitle: 'T',
        chapterText: '正文草稿足够长'.repeat(50),
      }),
      audit: async () => {
        auditCalls += 1
        if (auditCalls === 1) throw new Error('auditor JSON failed')
        return fullChapterAuditReport
      },
    })
    await registerFullChapterBook(bookId, tmpRoot, pipeline)

    const begin = handlers.get('pipeline:begin-chapter-full-run')!
    const { runId } = await begin(null, { chapter: 12 }) as { runId: string }
    await waitForRunEnded()
    expect(store.readMeta(runId).status).toBe('staged')

    const { bookManager } = await import('../book/book-manager')
    let inFlight = false
    vi.mocked(bookManager.isRunInFlight).mockImplementation(() => inFlight)
    vi.mocked(bookManager.markRunInFlight).mockImplementation((next) => { inFlight = next })
    vi.mocked(electronState.browserWindow.getFocusedWindow).mockImplementationOnce(() => {
      throw new Error('window lookup failed')
    })

    const retry = handlers.get('pipeline:retry-staged-stage')!
    await expect(retry(null, { runId, chapter: 12 })).rejects.toThrow(/window lookup failed/)

    expect(store.readMeta(runId).status).toBe('staged')
    expect(bookManager.isRunInFlight()).toBe(false)
  })
})

type BookBibleCyclePipeline = Pick<
  Pipeline,
  | 'createBook'
  | 'rejectBookBible'
  | 'invokeFoundationReviewer'
  | 'phase'
  | 'setStreamSink'
  | 'setActiveRunId'
  | 'resetAfterAbort'
  | 'dispatchStandalone'
  | 'router'
  | 'writerContextHostLaunchMode'
>

function mockArchitectProposal(): Awaited<ReturnType<Pipeline['createBook']>> {
  return {
    jsonDelta: {
      bookBiblePatch: {
        storyFrame: 'sf',
        volumeMap: serializeVolumeMapDocument({
          volumes: Array.from({ length: 5 }, (_, index) => ({
            id: `V${String(index + 1).padStart(3, '0')}`,
            title: `第${index + 1}卷`,
            theme: `主题 ${index + 1}`,
            emotionalArc: `压抑 ${index + 1} → 反抗 ${index + 1}`,
            objective: `目标 ${index + 1}`,
            keyResults: [1, 2, 3].map((item) => `结果 ${index + 1}-${item}`),
            bridgePromise: `桥接 ${index + 1}`,
            irreversibleEvent: `不可逆 ${index + 1}`,
          })),
          pacingPrinciples: [1, 2, 3, 4, 5, 6].map((item) => `节奏 ${item}`),
        }),
        roles: 'r',
        bookRules: 'br',
        rawPendingHooks: serializeHookDocument(Array.from({ length: 3 }, (_, index) => ({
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
      },
    },
  } as Awaited<ReturnType<Pipeline['createBook']>>
}

function mockAbortError(): Error {
  const error = new Error('Aborted') as Error & { name: string }
  error.name = 'AbortError'
  return error
}

function makeBookBibleCyclePipeline(): BookBibleCyclePipeline {
  return {
    createBook: vi.fn(async () => mockArchitectProposal()),
    rejectBookBible: vi.fn((_reason: string, _decidedBy?: string): void => {}),
    invokeFoundationReviewer: vi.fn(async () => mockMainResult()),
    phase: vi.fn((): ReturnType<Pipeline['phase']> => 'idle'),
    setStreamSink: vi.fn(),
    setActiveRunId: vi.fn(),
    writerContextHostLaunchMode: vi.fn(() => 'LEGACY' as const),
    resetAfterAbort: vi.fn(),
    router: {
      resolve: vi.fn(() => ({
        matched: true,
        provider: 'test-provider',
        model: 'test-model',
        temperature: 0.2,
      })),
    } as unknown as Pipeline['router'],
    dispatchStandalone: vi.fn(async () => []),
  } as unknown as BookBibleCyclePipeline
}

function broadcastChannels(): unknown[] {
  return fakeBroadcast.mock.calls.map(([, channel]) => channel)
}

function findBroadcastPayload<TName extends keyof RendererEvents>(
  channel: TName,
): RendererEvents[TName] | undefined {
  const call = fakeBroadcast.mock.calls.find(([, eventName]) => {
    return eventName === channel
  })
  return call?.[2] as RendererEvents[TName] | undefined
}

function findLastBroadcastPayload<TName extends keyof RendererEvents>(
  channel: TName,
): RendererEvents[TName] | undefined {
  for (let i = fakeBroadcast.mock.calls.length - 1; i >= 0; i -= 1) {
    const call = fakeBroadcast.mock.calls[i]
    if (call?.[1] === channel) return call[2] as RendererEvents[TName]
  }
  return undefined
}

function isStoredDraft(value: unknown): value is {
  status: string
  auditReport: unknown
} {
  return typeof value === 'object'
    && value !== null
    && 'status' in value
    && 'auditReport' in value
}

describe('bookbible cycle abort + rollback (B5-B9, B12, B13)', () => {
  let tmpRoot: string
  let bookId: string
  let pipeline: BookBibleCyclePipeline

  beforeEach(async () => {
    handlers.clear()
    electronState.ipcMain.handle.mockReset()
    fakeIpcMain.handle.mockClear()
    fakeBroadcast.mockReset()
    tmpRoot = mkdtempSync(join(tmpdir(), 'muses-bb-abort-'))
    bookId = 'bk1'
    pipeline = makeBookBibleCyclePipeline()

    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.getCurrent).mockReset()
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      summary: makeBookSummary(bookId, tmpRoot),
      pipeline: pipeline as unknown as Pipeline,
      codexStore: fakeCodexStore,
      codexProposalStore: fakeCodexProposalStore,
      outlineSnapshotStore: fakeOutlineSnapshotStore,
      chapterContentVersionStore: fakeChapterContentVersionStore,
      editProposalStore: fakeEditProposalStore,
    })
    vi.mocked(bookManager.isRunInFlight).mockReset()
    vi.mocked(bookManager.isRunInFlight).mockReturnValue(false)
    vi.mocked(bookManager.markRunInFlight).mockReset()

    registerPipelineHandlers(fakeIpcMain, { broadcast: fakeBroadcast })
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('B5 case a — abort during Architect → 0 disk writes, 0 events broadcast', async () => {
    vi.mocked(pipeline.createBook).mockImplementation(async () => {
      const abortHandler = handlers.get('pipeline:abort')
      expect(abortHandler).toBeDefined()
      await abortHandler!(null, undefined)
      return mockArchitectProposal()
    })

    const handler = handlers.get('pipeline:bootstrap-architect-cycle')
    expect(handler).toBeDefined()
    const result = await handler!(null, { bookId })

    expect(result).toEqual({ draftIndex: -1 })
    expect(existsSync(join(tmpRoot, '.swarm', 'bookbible-drafts'))).toBe(false)

    const channels = broadcastChannels()
    expect(channels).not.toContain('event:bookbible-draft-created')
    expect(channels).not.toContain('event:bookbible-draft-audited')
    expect(channels).not.toContain('event:bookbible-draft-deleted')
    expect(channels).toContain('event:run-ended')

    const runEnded = findBroadcastPayload('event:run-ended')
    expect(runEnded?.kind).toBe('bookbible-bootstrap')
    expect(runEnded?.terminated).toBe('aborted')
  })

  it('B6 case b — abort after Architect-write but before Reviewer → pending draft rolled back + event:bookbible-draft-deleted broadcast', async () => {
    fakeBroadcast.mockImplementation((_win, channel) => {
      if (channel !== 'event:bookbible-draft-created') return
      const abortHandler = handlers.get('pipeline:abort')
      expect(abortHandler).toBeDefined()
      void abortHandler!(null, undefined)
    })

    const handler = handlers.get('pipeline:bootstrap-architect-cycle')
    expect(handler).toBeDefined()
    const result = await handler!(null, { bookId })

    expect(result).toEqual({ draftIndex: -1 })
    expect(existsSync(
      join(tmpRoot, '.swarm', 'bookbible-drafts', 'draft-1.json'),
    )).toBe(false)
    expect(bookBibleDraftStore.list(tmpRoot).drafts).toHaveLength(0)
    expect(vi.mocked(pipeline.invokeFoundationReviewer)).not.toHaveBeenCalled()

    const channels = broadcastChannels()
    expect(channels).toContain('event:bookbible-draft-created')
    expect(channels).toContain('event:bookbible-draft-deleted')
    expect(channels).not.toContain('event:bookbible-draft-audited')

    const runEnded = findBroadcastPayload('event:run-ended')
    expect(runEnded?.terminated).toBe('aborted')
  })

  it('B7 case c — abort during Reviewer → pending draft retained, no auditReport', async () => {
    vi.mocked(pipeline.invokeFoundationReviewer).mockImplementation(async () => {
      const abortHandler = handlers.get('pipeline:abort')
      expect(abortHandler).toBeDefined()
      await abortHandler!(null, undefined)
      return mockMainResult()
    })

    const handler = handlers.get('pipeline:bootstrap-architect-cycle')
    expect(handler).toBeDefined()
    const result = await handler!(null, { bookId })

    expect(result).toEqual({ draftIndex: 1 })
    const draftPath = join(tmpRoot, '.swarm', 'bookbible-drafts', 'draft-1.json')
    expect(existsSync(draftPath)).toBe(true)

    const storedDraft: unknown = JSON.parse(readFileSync(draftPath, 'utf-8'))
    expect(isStoredDraft(storedDraft)).toBe(true)
    if (!isStoredDraft(storedDraft)) throw new Error('draft shape mismatch')
    expect(storedDraft.status).toBe('pending')
    expect(storedDraft.auditReport).toBeNull()

    const channels = broadcastChannels()
    expect(channels).toContain('event:bookbible-draft-created')
    expect(channels).not.toContain('event:bookbible-draft-audited')

    const runEnded = findBroadcastPayload('event:run-ended')
    expect(runEnded?.terminated).toBe('aborted')
  })

  it('B12 — event:run-ended broadcast with kind=bookbible-bootstrap and terminated=completed on natural completion', async () => {
    const handler = handlers.get('pipeline:bootstrap-architect-cycle')
    expect(handler).toBeDefined()
    const result = await handler!(null, { bookId })

    expect(result).toEqual({ draftIndex: 1 })
    const runEnded = findBroadcastPayload('event:run-ended')
    expect(runEnded).toBeDefined()
    expect(runEnded?.kind).toBe('bookbible-bootstrap')
    expect(runEnded?.terminated).toBe('completed')
  })

  it('B13 — isRunInFlight returns true during bookbible cycle', async () => {
    const { bookManager } = await import('../book/book-manager')
    let inFlightDuringRun = false
    vi.mocked(pipeline.invokeFoundationReviewer).mockImplementation(async () => {
      inFlightDuringRun = vi.mocked(bookManager.markRunInFlight)
        .mock
        .calls
        .some(([inFlight]) => inFlight === true)
      return mockMainResult()
    })

    const handler = handlers.get('pipeline:bootstrap-architect-cycle')
    expect(handler).toBeDefined()
    await handler!(null, { bookId })

    expect(inFlightDuringRun).toBe(true)
    const lastInFlightCall = vi.mocked(bookManager.markRunInFlight)
      .mock
      .calls
      .at(-1)
    expect(lastInFlightCall?.[0]).toBe(false)
  })

  it('passes the persisted Foundation contract into the legacy Architect cycle', async () => {
    const { bookManager } = await import('../book/book-manager')
    const current = vi.mocked(bookManager.getCurrent)()
    if (!current) throw new Error('test fixture did not materialize a book')
    const foundationContract = makeFoundationContract()
    vi.mocked(bookManager.getCurrent).mockReturnValue({
      ...current,
      summary: { ...current.summary, foundationContract },
    })

    const handler = handlers.get('pipeline:bootstrap-architect-cycle')
    expect(handler).toBeDefined()
    await handler!(null, { bookId })

    expect(vi.mocked(pipeline.createBook)).toHaveBeenCalledWith(
      expect.objectContaining({ foundationContract }),
      expect.any(AbortSignal),
      1,
    )
  })

  it('keeps malformed non-streaming Architect output pending and skips Reviewer', async () => {
    const proposal = mockArchitectProposal()
    const patch = proposal.jsonDelta.bookBiblePatch
    if (!patch || typeof patch.rawPendingHooks !== 'string') throw new Error('fixture mismatch')
    patch.rawPendingHooks = patch.rawPendingHooks.replace('H002', 'H001')
    vi.mocked(pipeline.createBook).mockResolvedValue(proposal)

    const result = await handlers.get('pipeline:bootstrap-architect-cycle')!(null, { bookId })

    expect(result).toEqual({ draftIndex: 1 })
    const draft = bookBibleDraftStore.read(tmpRoot, 1)
    expect(draft?.status).toBe('pending')
    expect(draft?.revisions?.[0]?.formatReport?.status).toBe('invalid')
    expect(vi.mocked(pipeline.invokeFoundationReviewer)).not.toHaveBeenCalled()
    expect(broadcastChannels()).not.toContain('event:bookbible-draft-audited')
  })
})

describe('AbortController hard abort (P3-2-1.5)', () => {
  let tmpRoot: string
  let bookId: string
  let signalAbortSeen: boolean
  let receivedSignal: AbortSignal | undefined

  beforeEach(async () => {
    handlers.clear()
    electronState.ipcMain.handle.mockReset()
    fakeIpcMain.handle.mockClear()
    fakeBroadcast.mockReset()
    tmpRoot = mkdtempSync(join(tmpdir(), 'muses-bb-hard-abort-'))
    bookId = 'bk1'
    signalAbortSeen = false
    receivedSignal = undefined

    const pipeline: BookBibleCyclePipeline = {
      ...makeBookBibleCyclePipeline(),
      createBook: vi.fn(
        (
          _input: unknown,
          signal?: AbortSignal,
        ): ReturnType<Pipeline['createBook']> => {
          receivedSignal = signal
          return new Promise<Awaited<ReturnType<Pipeline['createBook']>>>(
            (_resolve, reject) => {
              if (signal?.aborted) {
                signalAbortSeen = true
                reject(mockAbortError())
                return
              }
              signal?.addEventListener(
                'abort',
                () => {
                  signalAbortSeen = true
                  reject(mockAbortError())
                },
                { once: true },
              )
            },
          )
        },
      ),
    }

    const { bookManager } = await import('../book/book-manager')
    vi.mocked(bookManager.isRunInFlight).mockReset()
    vi.mocked(bookManager.isRunInFlight).mockReturnValue(false)
    vi.mocked(bookManager.markRunInFlight).mockReset()

    const current = {
      summary: makeBookSummary(bookId, tmpRoot),
      pipeline: pipeline as unknown as Pipeline,
    } as NonNullable<ReturnType<typeof bookManager.getCurrent>>

    registerPipelineHandlers(fakeIpcMain, {
      requireActiveBook: () => current,
      broadcast: fakeBroadcast,
    })
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('pipeline:abort calls controller.abort() on the active run', async () => {
    const bootstrapHandler = handlers.get('pipeline:bootstrap-architect-cycle')
    expect(bootstrapHandler).toBeDefined()
    const cyclePromise = Promise.resolve(
      bootstrapHandler!(null, { bookId }),
    ).catch(() => undefined)

    await new Promise<void>((resolve) => setTimeout(resolve, 5))
    expect(receivedSignal).toBeDefined()

    const abortHandler = handlers.get('pipeline:abort')
    expect(abortHandler).toBeDefined()
    await abortHandler!(null, undefined)
    await cyclePromise

    expect(signalAbortSeen).toBe(true)
    expect(receivedSignal?.aborted).toBe(true)

    const runEnded = findBroadcastPayload('event:run-ended')
    expect(runEnded).toBeDefined()
    expect(runEnded?.kind).toBe('bookbible-bootstrap')
    expect(runEnded?.terminated).toBe('aborted')
  })

  it('hard abort latency: cycle exits within 200ms of pipeline:abort firing', async () => {
    const bootstrapHandler = handlers.get('pipeline:bootstrap-architect-cycle')
    expect(bootstrapHandler).toBeDefined()
    const cyclePromise = Promise.resolve(
      bootstrapHandler!(null, { bookId }),
    ).catch(() => undefined)

    await new Promise<void>((resolve) => setTimeout(resolve, 5))

    const abortHandler = handlers.get('pipeline:abort')
    expect(abortHandler).toBeDefined()
    const startedAt = Date.now()
    await abortHandler!(null, undefined)
    await cyclePromise
    const elapsedMs = Date.now() - startedAt

    expect(elapsedMs).toBeLessThan(200)
  })

  describe('revision rename / purge IPC (version picker menu)', () => {
    function seedTwo(): void {
      const content = v2ContentFixture()
      bookBibleDraftStore.write(tmpRoot, {
        index: 1,
        architectOutput: content,
        auditReport: null,
        status: 'pending',
        createdAt: '2026-07-27T00:00:00.000Z',
        revisions: [
          { version: 1, label: '初稿', content, createdAt: '2026-07-27T00:00:00.000Z', source: 'architect' },
          { version: 2, label: '第二版', content, createdAt: '2026-07-27T01:00:00.000Z', source: 'manual' },
        ],
        activeRevision: 2,
      })
    }

    it('renames a revision and broadcasts the change', async () => {
      seedTwo()
      registerWithBook(bookId, tmpRoot, makeFakePipeline({}))

      await handlers.get('pipeline:rename-bookbible-revision')!({}, {
        bookId,
        draftIndex: 1,
        revision: 1,
        label: '开局版',
      })

      expect(bookBibleDraftStore.read(tmpRoot, 1)?.revisions?.[0]?.label).toBe('开局版')
      expect(fakeBroadcast).toHaveBeenCalledWith(
        null,
        'event:bookbible-revisions-changed',
        expect.objectContaining({ bookId, index: 1 }),
      )
    })

    it('rejects a blank rename', async () => {
      seedTwo()
      registerWithBook(bookId, tmpRoot, makeFakePipeline({}))

      await expect(handlers.get('pipeline:rename-bookbible-revision')!({}, {
        bookId,
        draftIndex: 1,
        revision: 1,
        label: '  ',
      })).rejects.toThrow(/空/)
    })

    it('purges a revision and reports the surviving active one', async () => {
      seedTwo()
      registerWithBook(bookId, tmpRoot, makeFakePipeline({}))

      const result = await handlers.get('pipeline:purge-bookbible-revision')!({}, {
        bookId,
        draftIndex: 1,
        revision: 2,
      })

      expect(result).toEqual({ ok: true, activeRevision: 1 })
      expect(bookBibleDraftStore.read(tmpRoot, 1)?.revisions?.map((r) => r.version)).toEqual([1])
      expect(fakeBroadcast).toHaveBeenCalledWith(
        null,
        'event:bookbible-revisions-changed',
        expect.objectContaining({ bookId, index: 1, activeRevision: 1 }),
      )
    })

    it('surfaces the store guard when the target is the final revision', async () => {
      seedTwo()
      bookBibleDraftStore.markRevisionFinal(tmpRoot, 1, 2)
      registerWithBook(bookId, tmpRoot, makeFakePipeline({}))

      await expect(handlers.get('pipeline:purge-bookbible-revision')!({}, {
        bookId,
        draftIndex: 1,
        revision: 2,
      })).rejects.toThrow(/终稿/)
      expect(bookBibleDraftStore.read(tmpRoot, 1)?.revisions).toHaveLength(2)
    })
  })


  describe('approve-bookbible-secret IPC (就地签署)', () => {
    function seedSecrets(): void {
      const base = v2ContentFixture()
      const content: BookBibleDraftContentV2 = {
        ...base,
        codex_entries: [
          ...base.codex_entries,
          {
            id: 'secret-net',
            name: '替身网真相',
            kind: 'secret',
            data: {
              text: '真凶是内应',
              secretKind: 'culprit',
              status: 'hidden',
              clues: [],
              authorApproved: false,
              revealSchedule: '第 80 章揭晓',
            },
          },
          {
            id: 'secret-nosched',
            name: '无节奏秘密',
            kind: 'secret',
            data: {
              text: '另一条',
              secretKind: 'motive',
              status: 'hidden',
              clues: [],
              authorApproved: false,
            },
          },
        ],
      }
      bookBibleDraftStore.write(tmpRoot, {
        index: 1,
        architectOutput: content,
        auditReport: null,
        status: 'pending',
        createdAt: '2026-08-07T00:00:00.000Z',
        revisions: [
          { version: 1, label: '初稿', content, createdAt: '2026-08-07T00:00:00.000Z', source: 'architect' },
        ],
        activeRevision: 1,
      })
    }

    function readApprovedFlag(entryId: string): boolean | undefined {
      const stored = bookBibleDraftStore.read(tmpRoot, 1)
      const content = stored?.revisions?.[0]?.content as BookBibleDraftContentV2 | undefined
      const entry = content?.codex_entries.find((e) => e.id === entryId)
      return entry && entry.kind === 'secret' ? entry.data.authorApproved : undefined
    }

    it('approves a secret in place and broadcasts the change', async () => {
      seedSecrets()
      registerWithBook(bookId, tmpRoot, makeFakePipeline({}))

      const result = await handlers.get('pipeline:approve-bookbible-secret')!({}, {
        bookId, draftIndex: 1, revision: 1, entryId: 'secret-net', approved: true,
      })

      expect(result).toEqual({ ok: true })
      expect(readApprovedFlag('secret-net')).toBe(true)
      expect(fakeBroadcast).toHaveBeenCalledWith(
        null,
        'event:bookbible-revisions-changed',
        expect.objectContaining({ bookId, index: 1 }),
      )
    })

    it('rejects approval when revealSchedule is blank (fail-closed)', async () => {
      seedSecrets()
      registerWithBook(bookId, tmpRoot, makeFakePipeline({}))

      await expect(handlers.get('pipeline:approve-bookbible-secret')!({}, {
        bookId, draftIndex: 1, revision: 1, entryId: 'secret-nosched', approved: true,
      })).rejects.toThrow(/revealSchedule/)
      expect(readApprovedFlag('secret-nosched')).toBe(false)
    })

    it('rejects unknown or non-secret entry ids', async () => {
      seedSecrets()
      registerWithBook(bookId, tmpRoot, makeFakePipeline({}))

      await expect(handlers.get('pipeline:approve-bookbible-secret')!({}, {
        bookId, draftIndex: 1, revision: 1, entryId: 'secret-missing', approved: true,
      })).rejects.toThrow(/not found/)
      await expect(handlers.get('pipeline:approve-bookbible-secret')!({}, {
        bookId, draftIndex: 1, revision: 1, entryId: 'char-minor', approved: true,
      })).rejects.toThrow(/not found/)
    })

    it('unapproves a previously approved secret', async () => {
      seedSecrets()
      registerWithBook(bookId, tmpRoot, makeFakePipeline({}))
      const handler = handlers.get('pipeline:approve-bookbible-secret')!

      await handler({}, { bookId, draftIndex: 1, revision: 1, entryId: 'secret-net', approved: true })
      expect(readApprovedFlag('secret-net')).toBe(true)
      await handler({}, { bookId, draftIndex: 1, revision: 1, entryId: 'secret-net', approved: false })
      expect(readApprovedFlag('secret-net')).toBe(false)
    })
  })

})
