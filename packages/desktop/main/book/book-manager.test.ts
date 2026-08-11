import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FoundationContractV1 } from '@muses/writing-agents'

interface MockProviderProfile {
  id: string
  label: string
  kind: 'preset' | 'custom'
  presetId?: string
  baseURL: string
  apiKeySource: 'env' | 'manual'
  apiKeyEnv?: string
  apiKey: string
  models: MockModelEntry[]
  temperature: number
  maxTokens?: number
  isEnabled: boolean
}

interface MockModelEntry {
  slug: string
  name: string
  enabled: boolean
  capabilities?: string[]
}

interface MockDefaultLLM {
  provider: MockProviderProfile
  model: MockModelEntry
}

interface MockRuntimeState {
  worldClock: { currentChapter: number }
  bookBible: {
    storyFrame: string
    volumeMap?: string
    roles: string
    bookRules?: string
    rawPendingHooks?: string
  }
  summaries: readonly unknown[]
}

interface MockSnapshot {
  chapter: number
  text?: string
  truth: MockRuntimeState
}

interface MockBookTransactionContext {
  coordinator: { readonly store: unknown }
  chapterContentVersionStore: unknown
  rewind?: {
    readonly bookRoot: string
    readonly codexAutoJournalStore: { readonly list: () => unknown[] }
  }
}

interface MockPipelineOptions {
  bus: unknown
  router: unknown
  snapshotStore: unknown
  registry: unknown
  bookId: string
  archiveStore: unknown
  runtime: unknown
  codexStore?: unknown
  initialState?: MockRuntimeState
  initialChapter?: number
  bookTransactionContext?: MockBookTransactionContext
  generationReadinessGuard?: () => void
  /** Pipeline-internal mint path for issuance-capable run archives. */
  runArchiveRootDir?: string
  chapterSpecRuntimeDependencies?: {
    readonly pinPlanningCatalog: (request: Record<string, unknown>) => unknown
    readonly pinPlanningInputSnapshot: (request: Record<string, unknown>) => unknown
    readonly pinValidationSupportRegistry: (request: Record<string, unknown>) => unknown
    readonly detectUnboundMentions: (input: Record<string, unknown>) => readonly unknown[]
    readonly prepareRevision: (request: Record<string, unknown>) => unknown
    readonly commitRevision: (request: Record<string, unknown>) => void
  }
}

interface MockHostReadiness {
  status: 'complete' | 'blocked'
  blockers?: ReadonlyArray<{ code: string; message: string }>
}

interface MockEnsureCall {
  bookRoot: string
  bookId: string
  foundationVersion: 1 | 2
  state: MockRuntimeState
  codexStore: unknown
  coordinator: unknown
  now: string
}

interface MockAuthorCommitCall {
  bookId: string
  transactionId: string
  now: string
  intents: readonly unknown[]
  codexStore: unknown
  manifestStore: unknown
  coordinator: unknown
}

interface MockHydrateCall {
  truth: MockRuntimeState
  chapter: number
  bookBibleDraft?: {
    storyFrame: string
    volumeMap: string
    roles: string
    bookRules: string
    pendingHooks: string
  }
  bookBibleCreatedAt?: string
  context?: string
}

interface MockPipelineInstance {
  readonly options: MockPipelineOptions
  readonly runArchiveStore: { readonly rootDir: string } | undefined
  readonly applyBookBibleDraftTransaction: ReturnType<typeof vi.fn>
  readonly applyLiveBibleEdit: ReturnType<typeof vi.fn>
  readonly assertCanRefreshAfterBookDiskReload: ReturnType<typeof vi.fn>
  readonly refreshAfterBookDiskReload: ReturnType<typeof vi.fn>
  phase(): string
  chapter(): number
  runtimeState(): MockRuntimeState
}

interface MockDecisionsLogInstance {
  readonly rootDir: string
  readonly attach: ReturnType<typeof vi.fn>
  readonly detach: ReturnType<typeof vi.fn>
}

interface MockRegistryInstance {
  readonly registeredNames: string[]
}

interface BookCreateInput {
  path: string
  bookTitle: string
  genre: string
  platform: string
  targetChapters: number
  chapterWordCount: number
  synopsis?: string
  brief?: string
  foundationContract?: FoundationContractV1
  foundationBriefRef?: {
    sessionId: string
    interviewId: string
    briefId: string
    revision: number
    basisFingerprint: string
    contentHash?: string
    generatedAgainstFingerprint?: string
    confirmationId?: string
    confirmedAgainstFingerprint?: string
    confirmationMode?: 'confirm_generated' | 'carry_forward' | 'legacy_import'
  }
}

interface BookJson {
  bookId: string
  bookTitle: string
  foundationVersion?: 1 | 2 | number | string
  genre: string
  platform: string
  targetChapters: number
  chapterWordCount: number
  synopsis?: string
  synopsisState?: {
    phase: string
    activeVersion: number
    versions: unknown[]
  }
  brief?: string
  foundationContract?: unknown
  foundationBriefRef?: {
    sessionId: string
    interviewId: string
    briefId: string
    revision: number
    basisFingerprint: string
    contentHash?: string
    generatedAgainstFingerprint?: string
    confirmationId?: string
    confirmedAgainstFingerprint?: string
    confirmationMode?: 'confirm_generated' | 'carry_forward' | 'legacy_import'
  }
  createdAt?: string
}

const testState = vi.hoisted(() => ({
  activeProfile: null as MockProviderProfile | null,
  defaultLLM: null as MockDefaultLLM | null,
  pipelineInstances: [] as MockPipelineInstance[],
  registryInstances: [] as MockRegistryInstance[],
  agentConstructions: [] as Array<{
    name: string
    options: Record<string, never> | undefined
  }>,
  snapshotsByRoot: new Map<string, readonly MockSnapshot[]>(),
  codexStoresByRoot: new Map<string, unknown>(),
  codexProposalStoresByRoot: new Map<string, unknown>(),
  outlineSnapshotStoresByRoot: new Map<string, unknown>(),
  chapterContentVersionStoresByRoot: new Map<string, unknown>(),
  editProposalStoresByRoot: new Map<string, unknown>(),
  decisionsLogInstances: [] as MockDecisionsLogInstance[],
  setLogsTailRoot: vi.fn(),
  buildAgentRuntime: vi.fn((bus: unknown): { kind: 'runtime'; bus: unknown } => {
    testState.globalOrder.push('buildAgentRuntime')
    testState.constructOrder.push('buildAgentRuntime')
    return {
      kind: 'runtime',
      bus,
    }
  }),
  routingListeners: new Set<(cfg: any) => void>(),
  routingConfig: {
    schemaVersion: 2,
    agents: {},
    defaults: { provider: 'provider-1', model: 'test-model', temperature: 0.7 },
    allowStyleClassMixing: false,
  } as any,
  hostBusEvents: [] as unknown[],
  hostBus: {
    emit: vi.fn((event: unknown) => {
      testState.hostBusEvents.push(event)
    }),
  },
  /** Ordered construction markers for recoverAll-before-stores locking. */
  constructOrder: [] as string[],
  /**
   * Single timeline for cold + cache seam ordering (readiness / runtime /
   * Pipeline / recover / hydrate / ensure / refresh). Cross-array index
   * compares are invalid — use this only.
   */
  globalOrder: [] as string[],
  /** Last object returned by hydrateRuntimeState (identity for ensure/Pipeline). */
  lastHydratedTruth: null as MockRuntimeState | null,
  /** Last truth arg passed to pipeline.refreshAfterBookDiskReload. */
  lastRefreshTruth: null as MockRuntimeState | null,
  /**
   * Observable busBridge unsubscribe count — each EventBus.onAny() teardown
   * increments this (evictInstance calls busBridge()).
   */
  busBridgeUnsubCount: 0,
  /** All BookTransactionManifestStore instances constructed this test. */
  manifestStores: [] as Array<{
    readonly bookRoot: string
    readonly expectedBookId: string
  }>,
  /** All BookTransactionCoordinator instances (hold .store identity). */
  coordinators: [] as Array<{ readonly store: { readonly bookRoot: string } }>,
  /** Durable file plans passed through the retained transaction coordinator. */
  transactionExecutions: [] as Array<{
    readonly bookRoot: string
    readonly files: ReadonlyArray<{ readonly path: string; readonly content: string }>
  }>,
  /** All CodexAutoJournalStore instances for rewind seam ordering. */
  journalStores: [] as Array<{
    readonly bookRoot: string
    readonly bookId: string
    list: () => unknown[]
  }>,
  /**
   * Cache-hit refresh order markers (recoverAll / reloadFromDisk / pipeline.refresh).
   * Cleared independently from constructOrder in tests.
   */
  refreshOrder: [] as string[],
  hydrateCalls: [] as MockHydrateCall[],
  ensureCalls: [] as MockEnsureCall[],
  authorCommitCalls: [] as MockAuthorCommitCall[],
  authorCommitThrowMessage: null as string | null,
  existingManifestsByTxId: new Map<string, { createdAt: string; intents: unknown[] }>(),
  /** Default ensure outcome: ready for generation (existing tests stay green). */
  ensureReady: true,
  ensureOutcome: 'already_complete' as string,
  ensureBlockers: [] as Array<{ code: string; message: string }>,
  ensureThrowMessage: null as string | null,
  readinessByBookId: new Map<string, MockHostReadiness>(),
  readinessOrder: [] as Array<{
    op: 'set' | 'update' | 'clear'
    bookId: string
    readiness?: MockHostReadiness
  }>,
  setBookGenerationReadiness: vi.fn(
    (bookId: string, readiness: MockHostReadiness) => {
      const blockerCode = readiness.blockers?.[0]?.code
      testState.globalOrder.push(
        blockerCode
          ? `setBookGenerationReadiness:${bookId}:${readiness.status}:${blockerCode}`
          : `setBookGenerationReadiness:${bookId}:${readiness.status}`,
      )
      testState.readinessOrder.push({ op: 'set', bookId, readiness })
      testState.readinessByBookId.set(bookId, readiness)
    },
  ),
  updateBookGenerationReadiness: vi.fn(
    (bookId: string, readiness: MockHostReadiness) => {
      const blockerCode = readiness.blockers?.[0]?.code
      testState.globalOrder.push(
        blockerCode
          ? `updateBookGenerationReadiness:${bookId}:${readiness.status}:${blockerCode}`
          : `updateBookGenerationReadiness:${bookId}:${readiness.status}`,
      )
      testState.readinessOrder.push({ op: 'update', bookId, readiness })
      testState.readinessByBookId.set(bookId, readiness)
    },
  ),
  clearBookGenerationReadiness: vi.fn((bookId: string) => {
    testState.globalOrder.push(`clearBookGenerationReadiness:${bookId}`)
    testState.readinessOrder.push({ op: 'clear', bookId })
    testState.readinessByBookId.delete(bookId)
  }),
  assertBookGenerationReady: vi.fn((bookId: string) => {
    const readiness = testState.readinessByBookId.get(bookId)
    if (!readiness || readiness.status === 'complete') return
    const error = new Error(`generation_blocked: book "${bookId}"`) as Error & {
      code: string
      bookId: string
      blockers: ReadonlyArray<{ code: string; message: string }>
    }
    error.code = 'generation_blocked'
    error.bookId = bookId
    error.blockers = readiness.blockers ?? []
    throw error
  }),
  reloadFaults: {
    snapshot: null as string | null,
    codex: null as string | null,
    proposal: null as string | null,
  },
  /** Mock Pipeline phase override for gate tests (null = idle). */
  pipelinePhaseOverride: null as string | null,
  transactionRecover: {
    recovered: [] as string[],
    failed: [] as Array<{ txId: string; error: string }>,
    /** If set, recoverAll throws instead of returning failed[]. */
    throwMessage: null as string | null,
    /**
     * Written during recoverAll so subsequent Snapshot.list / CodexStore.load
     * can prove hydrate sees roll-forward (not mere identity).
     */
    rollForwardMarkerByRoot: new Map<string, string>(),
  },
}))

vi.mock('@muses/writing-contracts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@muses/writing-contracts')>()
  return {
    ...actual,
    isBlankBook: (state: MockRuntimeState): boolean =>
      state.bookBible.storyFrame === '' && state.bookBible.roles === '',
  }
})

vi.mock('@muses/writing-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@muses/writing-core')>()
  class BookTransactionManifestStore {
    readonly bookRoot: string
    readonly expectedBookId: string

    constructor(options: { bookRoot: string; expectedBookId: string }) {
      this.bookRoot = options.bookRoot
      this.expectedBookId = options.expectedBookId
      testState.constructOrder.push(`BookTransactionManifestStore:${options.bookRoot}`)
      testState.manifestStores.push(this)
    }

    /**
     * Author commits consult this to decide whether to replay frozen intents.
     * Defaults to "no prior transaction"; tests set
     * testState.existingManifestsByTxId to model a committed retry.
     */
    readManifest(txId: string): unknown {
      return testState.existingManifestsByTxId.get(txId) ?? null
    }

    recoverAll(): {
      recovered: string[]
      failed: Array<{ txId: string; error: string }>
    } {
      testState.constructOrder.push(`recoverAll:${this.bookRoot}`)
      testState.refreshOrder.push(`recoverAll:${this.bookRoot}`)
      testState.globalOrder.push(`recoverAll:${this.bookRoot}`)
      if (testState.transactionRecover.throwMessage) {
        throw new Error(testState.transactionRecover.throwMessage)
      }
      // Observable roll-forward fixture: subsequent hydrate/load must see this.
      const marker = `rolled-forward:${this.bookRoot}`
      testState.transactionRecover.rollForwardMarkerByRoot.set(this.bookRoot, marker)
      if (testState.transactionRecover.recovered.length > 0) {
        testState.snapshotsByRoot.set(this.bookRoot, [
          {
            chapter: 7,
            text: marker,
            truth: {
              worldClock: { currentChapter: 7 },
              bookBible: {
                storyFrame: marker,
                roles: '',
              },
              summaries: [],
            },
          },
        ])
      }
      return {
        recovered: [...testState.transactionRecover.recovered],
        failed: [...testState.transactionRecover.failed],
      }
    }
  }

  class BookTransactionCoordinator {
    readonly store: { readonly bookRoot: string }

    constructor(store: { readonly bookRoot: string }) {
      this.store = store
      testState.constructOrder.push(`BookTransactionCoordinator:${store.bookRoot}`)
      testState.coordinators.push(this)
    }

    execute(input: {
      files: ReadonlyArray<{ readonly path: string; readonly content: string }>
    }): void {
      testState.transactionExecutions.push({
        bookRoot: this.store.bookRoot,
        files: input.files,
      })
      for (const file of input.files) {
        const target = path.join(this.store.bookRoot, file.path)
        mkdirSync(path.dirname(target), { recursive: true })
        writeFileSync(target, file.content, 'utf-8')
      }
    }
  }

  class CodexAutoJournalStore {
    readonly bookRoot: string
    readonly bookId: string

    constructor(options: { bookRoot: string; bookId: string }) {
      this.bookRoot = options.bookRoot
      this.bookId = options.bookId
      testState.constructOrder.push(`CodexAutoJournalStore:${options.bookRoot}`)
      testState.journalStores.push(this)
    }

    list(): unknown[] {
      return []
    }
  }

  class EventBus {
    private readonly listeners = new Set<(event: unknown) => void>()

    constructor() {
      testState.constructOrder.push('EventBus')
    }

    onAny(listener: (event: unknown) => void): () => void {
      this.listeners.add(listener)
      return () => {
        this.listeners.delete(listener)
        testState.busBridgeUnsubCount += 1
      }
    }

    emit(event: unknown): void {
      for (const listener of this.listeners) listener(event)
    }

    listenerCount(): number {
      return this.listeners.size
    }
  }

  class FileSystemSnapshotStore {
    readonly rootDir: string
    readonly chapterSeam: unknown

    constructor(options: { rootDir: string; chapterSeam?: unknown }) {
      this.rootDir = options.rootDir
      this.chapterSeam = options.chapterSeam
      testState.constructOrder.push(`FileSystemSnapshotStore:${options.rootDir}`)
    }

    list(): readonly MockSnapshot[] {
      return testState.snapshotsByRoot.get(this.rootDir) ?? []
    }

    reloadFromDisk(): void {
      testState.refreshOrder.push(`snapshot.reloadFromDisk:${this.rootDir}`)
      if (testState.reloadFaults.snapshot) {
        throw new Error(testState.reloadFaults.snapshot)
      }
    }
  }

  class FileSystemArchiveStore {
    readonly rootDir: string

    constructor(options: { rootDir: string }) {
      this.rootDir = options.rootDir
      testState.constructOrder.push(`FileSystemArchiveStore:${options.rootDir}`)
    }
  }

  class FsRunArchiveStore {
    readonly rootDir: string

    constructor(options: { rootDir: string }) {
      this.rootDir = options.rootDir
      testState.constructOrder.push(`FsRunArchiveStore:${options.rootDir}`)
    }
  }

  class FsDraftStore {
    readonly rootDir: string

    constructor(options: { rootDir: string }) {
      this.rootDir = options.rootDir
      testState.constructOrder.push(`FsDraftStore:${options.rootDir}`)
    }
  }

  class CodexStore {
    readonly rootDir: string
    /** Set at load from recoverAll roll-forward marker (hydrate visibility). */
    readonly seenRollForward: string | null

    private constructor(rootDir: string, seenRollForward: string | null) {
      this.rootDir = rootDir
      this.seenRollForward = seenRollForward
    }

    static load(rootDir: string): CodexStore {
      testState.constructOrder.push(`CodexStore.load:${rootDir}`)
      const existing = testState.codexStoresByRoot.get(rootDir)
      if (existing) return existing as CodexStore
      const seen =
        testState.transactionRecover.rollForwardMarkerByRoot.get(rootDir) ?? null
      const store = new CodexStore(rootDir, seen)
      testState.codexStoresByRoot.set(rootDir, store)
      return store
    }

    list(): unknown[] {
      return []
    }

    reloadFromDisk(): void {
      testState.refreshOrder.push(`codex.reloadFromDisk:${this.rootDir}`)
      if (testState.reloadFaults.codex) {
        throw new Error(testState.reloadFaults.codex)
      }
    }
  }

  class OutlineSnapshotStore {
    readonly rootDir: string

    private constructor(rootDir: string) {
      this.rootDir = rootDir
    }

    static load(rootDir: string): OutlineSnapshotStore {
      testState.constructOrder.push(`OutlineSnapshotStore.load:${rootDir}`)
      const existing = testState.outlineSnapshotStoresByRoot.get(rootDir)
      if (existing) return existing as OutlineSnapshotStore
      const store = new OutlineSnapshotStore(rootDir)
      testState.outlineSnapshotStoresByRoot.set(rootDir, store)
      return store
    }
  }

  class ChapterContentVersionStore {
    readonly rootDir: string

    constructor(options: { rootDir: string }) {
      this.rootDir = options.rootDir
      testState.constructOrder.push(`ChapterContentVersionStore:${options.rootDir}`)
      testState.chapterContentVersionStoresByRoot.set(options.rootDir, this)
    }
  }

  class EditProposalStore {
    readonly rootDir: string

    private constructor(rootDir: string) {
      this.rootDir = rootDir
    }

    static load(rootDir: string): EditProposalStore {
      testState.constructOrder.push(`EditProposalStore.load:${rootDir}`)
      const existing = testState.editProposalStoresByRoot.get(rootDir)
      if (existing) return existing as EditProposalStore
      const store = new EditProposalStore(rootDir)
      testState.editProposalStoresByRoot.set(rootDir, store)
      return store
    }
  }

  class CodexProposalStore {
    readonly rootDir: string

    private constructor(rootDir: string) {
      this.rootDir = rootDir
    }

    static load(rootDir: string): CodexProposalStore {
      testState.constructOrder.push(`CodexProposalStore.load:${rootDir}`)
      const existing = testState.codexProposalStoresByRoot.get(rootDir)
      if (existing) return existing as CodexProposalStore
      const store = new CodexProposalStore(rootDir)
      testState.codexProposalStoresByRoot.set(rootDir, store)
      return store
    }

    reloadFromDisk(): void {
      testState.refreshOrder.push(`proposal.reloadFromDisk:${this.rootDir}`)
      if (testState.reloadFaults.proposal) {
        throw new Error(testState.reloadFaults.proposal)
      }
    }
  }

  class Router {
    readonly config: unknown

    constructor(config: unknown) {
      this.config = config
    }
  }

  class AgentRegistry implements MockRegistryInstance {
    readonly registeredNames: string[] = []

    constructor() {
      testState.registryInstances.push(this)
    }

    register(handler: { readonly name: string }): void {
      this.registeredNames.push(handler.name)
    }
  }

  class Pipeline implements MockPipelineInstance {
    readonly options: MockPipelineOptions
    readonly runArchiveStore: { readonly rootDir: string } | undefined
    router: Router
    private _chapter: number
    private _state: MockRuntimeState

    constructor(options: MockPipelineOptions) {
      this.options = options
      this.router = options.router as Router
      this._chapter = options.initialChapter ?? 0
      this._state = options.initialState ?? emptyRuntimeState()
      // Mirror production: issuance-capable archive is constructed inside Pipeline.
      if (options.runArchiveRootDir !== undefined) {
        this.runArchiveStore = new FsRunArchiveStore({ rootDir: options.runArchiveRootDir })
      } else {
        this.runArchiveStore = undefined
      }
      testState.constructOrder.push('Pipeline')
      testState.globalOrder.push('Pipeline')
      testState.pipelineInstances.push(this)
    }

    setRouter(router: Router) {
      this.router = router
    }

    readonly applyBookBibleDraftTransaction = vi.fn(
      (content: { storyFrame: string; roles: string }) => {
        this._state = {
          ...this._state,
          bookBible: {
            storyFrame: content.storyFrame,
            roles: content.roles,
          },
        }
        return { undo: vi.fn(), commit: vi.fn(), state: this._state }
      },
    )
    readonly applyLiveBibleEdit = vi.fn()

    readonly assertCanRefreshAfterBookDiskReload = vi.fn(() => {
      const phase = this.phase()
      if (phase !== 'idle' && phase !== 'completed' && phase !== 'failed') {
        throw new Error(
          `Pipeline.refreshAfterBookDiskReload: only allowed at idle/completed/failed, current phase is ${phase} (fail-closed)`,
        )
      }
    })

    readonly refreshAfterBookDiskReload = vi.fn(
      (input: {
        truth: MockRuntimeState
        chapter: number
        bookBibleDraft?: {
          storyFrame: string
          volumeMap: string
          roles: string
          bookRules: string
          pendingHooks: string
        }
      }) => {
        this.assertCanRefreshAfterBookDiskReload()
        testState.refreshOrder.push('pipeline.refreshAfterBookDiskReload')
        testState.globalOrder.push('pipeline.refreshAfterBookDiskReload')
        testState.lastRefreshTruth = input.truth
        let next = input.truth
        if (input.bookBibleDraft) {
          const blank =
            !next.bookBible?.storyFrame && !next.bookBible?.roles
          if (blank || next.bookBible?.storyFrame !== input.bookBibleDraft.storyFrame) {
            next = {
              ...next,
              bookBible: {
                storyFrame: input.bookBibleDraft.storyFrame,
                volumeMap: input.bookBibleDraft.volumeMap,
                roles: input.bookBibleDraft.roles,
                bookRules: input.bookBibleDraft.bookRules,
                rawPendingHooks: input.bookBibleDraft.pendingHooks,
              },
            }
          }
        }
        this._state = next
        this._chapter = input.chapter
        return this._state
      },
    )

    phase(): string {
      return testState.pipelinePhaseOverride ?? 'idle'
    }

    chapter(): number {
      return this._chapter
    }

    runtimeState(): MockRuntimeState {
      return this._state
    }
  }

  class DecisionsLog implements MockDecisionsLogInstance {
    readonly rootDir: string
    readonly attach = vi.fn(() => this.detach)
    readonly detach = vi.fn()

    constructor(options: { rootDir: string }) {
      this.rootDir = options.rootDir
      testState.decisionsLogInstances.push(this)
    }
  }

  class PiAiAgentRuntime {
    readonly providerStore: unknown
    readonly bus: unknown
    constructor(providerStore: unknown, bus: unknown) {
      this.providerStore = providerStore
      this.bus = bus
    }
    async execute() {
      return { content: '', sessionId: 'session-mock' }
    }
  }

  function hydrateRuntimeState(input: MockHydrateCall): MockRuntimeState {
    testState.constructOrder.push('hydrateRuntimeState')
    testState.refreshOrder.push('hydrateRuntimeState')
    testState.globalOrder.push('hydrateRuntimeState')
    testState.hydrateCalls.push(input)
    // Always return a fresh object so ensure.state === Pipeline initialState /
    // refresh.truth fails if callers pass raw snapshot truth instead of the
    // hydrate return value.
    let out: MockRuntimeState
    if (input.bookBibleDraft !== undefined) {
      if (
        typeof input.bookBibleCreatedAt !== 'string'
        || input.bookBibleCreatedAt.length === 0
      ) {
        throw new Error(
          `${input.context ?? 'hydrateRuntimeState'}: bookBibleCreatedAt must be a non-empty string when bookBibleDraft is provided`,
        )
      }
      out = {
        ...input.truth,
        bookBible: {
          storyFrame: input.bookBibleDraft.storyFrame,
          volumeMap: input.bookBibleDraft.volumeMap,
          roles: input.bookBibleDraft.roles,
          bookRules: input.bookBibleDraft.bookRules,
          rawPendingHooks: input.bookBibleDraft.pendingHooks,
        },
      }
    } else {
      out = {
        ...input.truth,
        bookBible: { ...input.truth.bookBible },
        summaries: [...input.truth.summaries],
        worldClock: { ...input.truth.worldClock },
      }
    }
    testState.lastHydratedTruth = out
    return out
  }

  function ensureLegacyCodexMigration(input: MockEnsureCall) {
    testState.constructOrder.push('ensureLegacyCodexMigration')
    testState.refreshOrder.push('ensureLegacyCodexMigration')
    testState.globalOrder.push('ensureLegacyCodexMigration')
    testState.ensureCalls.push(input)
    if (testState.ensureThrowMessage) {
      throw new Error(testState.ensureThrowMessage)
    }
    return {
      attemptPlan: { outcome: testState.ensureOutcome },
      plan: { outcome: testState.ensureOutcome },
      meta: {
        status: testState.ensureReady ? 'complete' : 'needs_input',
        blockers: [],
      },
      readinessBlockers: [...testState.ensureBlockers],
      readyForGeneration: testState.ensureReady,
      transactionId: null,
      transaction: null,
    }
  }

  /**
   * Records exactly what the manager seam injected, so tests can assert the
   * helper received the SAME retained store/coordinator identities rather than
   * freshly constructed ones.
   */
  function executeAuthorCodexTransaction(input: MockAuthorCommitCall) {
    testState.authorCommitCalls.push(input)
    if (testState.authorCommitThrowMessage) {
      throw new Error(testState.authorCommitThrowMessage)
    }
    return {
      changedIds: ['codex:secret:committed'],
      entries: [],
      transaction: { manifest: { id: input.transactionId }, resumed: false },
    }
  }

  const testHash = `sha256:${'a'.repeat(64)}`
  function sha256CanonicalJson(): string {
    return testHash
  }

  function buildValidationSupportRegistryEnvelopeV0(payload: unknown) {
    return { registryHash: testHash, payload }
  }

  function surfaceProjectionRegistrySnapshotV0() {
    return {
      registryVersion: 'surface-projection-registry-v0',
      entries: [{
        claimSchemaId: 'claim.m1.scalar.number',
        claimSchemaVersion: 0,
        matcherVersion: 'matcher.m1.scalar.number.v0',
        matcherKind: 'TYPED_COMPARATOR',
        deltaSchemaId: 'delta.m1.scalar.number',
        deltaSchemaVersion: 0,
      }],
    }
  }

  return {
    ...actual,
    AgentRegistry,
    buildValidationSupportRegistryEnvelopeV0,
    BookTransactionCoordinator,
    BookTransactionManifestStore,
    ChapterContentVersionStore,
    CodexStore,
    CodexProposalStore,
    CodexAutoJournalStore,
    DecisionsLog,
    EditProposalStore,
    ensureLegacyCodexMigration,
    EventBus,
    executeAuthorCodexTransaction,
    FileSystemArchiveStore,
    FileSystemSnapshotStore,
    FsDraftStore,
    FsRunArchiveStore,
    hydrateRuntimeState,
    OutlineSnapshotStore,
    PiAiAgentRuntime,
    Pipeline,
    Router,
    sha256CanonicalJson,
    surfaceProjectionRegistrySnapshotV0,
  }
})

vi.mock('@muses/writing-agents', () => {
  function makeAgent(name: string) {
    return class {
      readonly name = name

      constructor(options?: Record<string, never>) {
        testState.agentConstructions.push({ name, options })
      }
    }
  }

  return {
    ArchitectAgent: makeAgent('architect'),
    SynopsisAgent: makeAgent('synopsis'),
    PlannerAgent: makeAgent('planner'),
    ComposerAgent: makeAgent('composer'),
    WriterAgent: makeAgent('writer'),
    ExtractorAgent: makeAgent('extractor'),
    ReconcilerAgent: makeAgent('reconciler'),
    AuditorAgent: makeAgent('auditor'),
    ContinuityAuditorAgent: makeAgent('auditor-consistency'),
    ReviserAgent: makeAgent('reviser'),
    ConsolidatorAgent: makeAgent('consolidator'),
    MarkerAgent: makeAgent('marker'),
  }
})

vi.mock('../providers/provider-store', () => ({
  providerStore: {
    getActive: vi.fn((): MockProviderProfile | null => testState.activeProfile),
    getDefaultLLM: vi.fn((): MockDefaultLLM | null => testState.defaultLLM),
    getRoutingConfig: vi.fn(() => testState.routingConfig),
    onRoutingChanged: vi.fn((cb: any) => {
      testState.routingListeners.add(cb)
      return () => testState.routingListeners.delete(cb)
    }),
    setRoutingConfig: vi.fn((cfg: any) => {
      testState.routingConfig = cfg
      for (const cb of testState.routingListeners) {
        cb(cfg)
      }
    }),
    getContinuityConfig: vi.fn(() => ({ intervalChapters: 10 })),
  },
}))

vi.mock('../ipc/logs-tail', () => ({
  setLogsTailRoot: testState.setLogsTailRoot,
}))

vi.mock('../pipeline-host', () => ({
  PipelineHost: {
    get: vi.fn(() => ({
      bus: testState.hostBus,
      buildAgentRuntime: testState.buildAgentRuntime,
      setBookGenerationReadiness: testState.setBookGenerationReadiness,
      updateBookGenerationReadiness: testState.updateBookGenerationReadiness,
      clearBookGenerationReadiness: testState.clearBookGenerationReadiness,
      assertBookGenerationReady: testState.assertBookGenerationReady,
    })),
  },
}))

const tempRoots: string[] = []

function emptyRuntimeState(): MockRuntimeState {
  return {
    worldClock: { currentChapter: 0 },
    bookBible: { storyFrame: '', roles: '' },
    summaries: [],
  }
}

function makeProfile(overrides: Partial<MockProviderProfile> = {}): MockProviderProfile {
  return {
    id: 'provider-1',
    label: 'Provider 1',
    kind: 'custom',
    baseURL: 'https://example.test/v1',
    apiKeySource: 'manual',
    apiKey: 'secret-key',
    models: [
      { slug: 'test-model', name: 'test-model', enabled: true, capabilities: [] },
    ],
    temperature: 0.7,
    isEnabled: true,
    ...overrides,
  }
}

function makeDefaultLLM(profile: MockProviderProfile): MockDefaultLLM {
  const model = profile.models.find((m) => m.enabled)
  if (!model) throw new Error(`No enabled model for test profile: ${profile.id}`)
  return { provider: profile, model }
}

function makeCreateInput(
  rootDir: string,
  overrides: Partial<Omit<BookCreateInput, 'path'>> = {},
): BookCreateInput {
  return {
    path: rootDir,
    bookTitle: 'Test Book',
    genre: '玄幻',
    platform: '起点',
    targetChapters: 300,
    chapterWordCount: 2000,
    brief: 'A focused premise.',
    ...overrides,
  }
}

function makeBookJson(overrides: Partial<BookJson> = {}): BookJson {
  return {
    bookId: 'book-1',
    bookTitle: 'Existing Book',
    genre: '都市',
    platform: '番茄',
    targetChapters: 120,
    chapterWordCount: 1800,
    brief: 'Existing premise.',
    createdAt: '2026-05-24T00:00:00.000Z',
    ...overrides,
  }
}

const TEST_FOUNDATION_CONTENT_HASH = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const TEST_FOUNDATION_BASIS_FINGERPRINT = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
const TEST_EVIDENCE_CONTENT_HASH = 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd'
const TEST_EVIDENCE_EXCERPT_HASH = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
const TEST_CARRY_FORWARD_LIVE_BASIS_FINGERPRINT = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'

function makeFoundationContract(): FoundationContractV1 {
  const anchorRef = { kind: 'anchor' as const, key: 'premise_hook' }
  const supplementalRef = { kind: 'supplemental' as const, id: 'supplement-1' }
  const option = {
    id: 'option-1',
    label: 'Option one',
    description: 'A durable world rule.',
    consequence: 'It carries a visible cost.',
    slotId: 'world-rule',
  }
  return {
    version: 1,
    canonicalDecisions: [
      {
        ref: anchorRef,
        label: 'World rule',
        status: 'answered',
        option,
        fusion: {
          generation: 2,
          sourceOptions: [option],
          strategy: 'causal',
          instruction: 'Keep the cost visible.',
        },
      },
      {
        ref: supplementalRef,
        label: 'Supplemental choice',
        status: 'custom',
        customText: 'The author selected a custom tradeoff.',
      },
    ],
    groundedSupplements: [
      {
        decisionRef: anchorRef,
        text: 'This supplement is evidence-grounded.',
        status: 'grounded',
        evidenceRefs: [{
          artifactId: 'artifact-1',
          revision: 4,
          contentHash: TEST_EVIDENCE_CONTENT_HASH,
          excerptHash: TEST_EVIDENCE_EXCERPT_HASH,
        }],
      },
    ],
    derivedSynthesis: {
      projectDefinition: {
        text: 'A project definition.',
        decisionRefs: [anchorRef],
      },
      coherenceClaims: [{
        text: 'A coherence claim.',
        decisionRefs: [anchorRef, supplementalRef],
      }],
      serializationLogic: {
        repeatableLoop: {
          text: 'A repeatable loop.',
          decisionRefs: [anchorRef],
        },
        escalationPath: {
          text: 'An escalation path.',
          decisionRefs: [supplementalRef],
        },
        oppositionPressure: {
          text: 'Opposition pressure.',
          decisionRefs: [anchorRef],
        },
        costPropagation: {
          text: 'Cost propagation.',
          decisionRefs: [anchorRef, supplementalRef],
        },
      },
      terminalPromise: {
        text: 'A terminal promise.',
        decisionRefs: [anchorRef],
      },
    },
    acceptedRisks: [{
      id: 'risk-1',
      kind: 'unsupported_bridge',
      statement: 'The bridge needs author acceptance.',
      decisionRefs: [supplementalRef],
      severity: 'watch',
      missingInformation: 'A later reveal.',
      disposition: {
        kind: 'accept_risk',
        note: 'The author accepts this risk.',
        disposedAt: '2026-08-02T00:00:00.000Z',
      },
    }],
    deferredCreativeDecisions: [{
      id: 'gap-1',
      kind: 'serialization_gap',
      statement: 'The escalation order is delegated to the Architect.',
      decisionRefs: [anchorRef],
      missingInformation: 'Which volume resolves it.',
      disposition: {
        kind: 'mark_non_blocking',
        note: 'Let the architect pace it.',
        disposedAt: '2026-08-02T00:00:03.000Z',
      },
    }],
    negativePreferences: ['No effortless victories.'],
    unresolved: ['comment-1'],
    provenance: {
      briefId: 'brief-1',
      revision: 4,
      basisFingerprint: TEST_FOUNDATION_BASIS_FINGERPRINT,
      contentHash: TEST_FOUNDATION_CONTENT_HASH,
      createdAt: '2026-08-02T00:00:00.000Z',
    },
  }
}

function makeFoundationBriefRef(
  overrides: Partial<NonNullable<BookJson['foundationBriefRef']>> = {},
): NonNullable<BookJson['foundationBriefRef']> {
  return {
    sessionId: 'session-1',
    interviewId: 'interview-1',
    briefId: 'brief-1',
    revision: 4,
    basisFingerprint: TEST_FOUNDATION_BASIS_FINGERPRINT,
    contentHash: TEST_FOUNDATION_CONTENT_HASH,
    generatedAgainstFingerprint: TEST_FOUNDATION_BASIS_FINGERPRINT,
    ...overrides,
  }
}

async function makeTempRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'book-manager-'))
  tempRoots.push(root)
  return root
}

async function writeBookJson(rootDir: string, data: BookJson = makeBookJson()): Promise<void> {
  const swarmDir = path.join(rootDir, '.swarm')
  await mkdir(swarmDir, { recursive: true })
  await writeFile(
    path.join(swarmDir, 'book.json'),
    `${JSON.stringify(data, null, 2)}\n`,
    'utf-8',
  )
}

async function loadBookManager() {
  return import('./book-manager')
}

describe('bookManager', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    const activeProfile = makeProfile()
    testState.activeProfile = activeProfile
    testState.defaultLLM = makeDefaultLLM(activeProfile)
    testState.pipelineInstances.length = 0
    testState.registryInstances.length = 0
    testState.agentConstructions.length = 0
    testState.snapshotsByRoot.clear()
    testState.codexStoresByRoot.clear()
    testState.codexProposalStoresByRoot.clear()
    testState.outlineSnapshotStoresByRoot.clear()
    testState.chapterContentVersionStoresByRoot.clear()
    testState.editProposalStoresByRoot.clear()
    testState.decisionsLogInstances.length = 0
    testState.constructOrder.length = 0
    testState.refreshOrder.length = 0
    testState.globalOrder.length = 0
    testState.lastHydratedTruth = null
    testState.lastRefreshTruth = null
    testState.hydrateCalls.length = 0
    testState.ensureCalls.length = 0
    testState.authorCommitCalls.length = 0
    testState.authorCommitThrowMessage = null
    testState.existingManifestsByTxId.clear()
    testState.ensureReady = true
    testState.ensureOutcome = 'already_complete'
    testState.ensureBlockers = []
    testState.ensureThrowMessage = null
    testState.readinessByBookId.clear()
    testState.readinessOrder.length = 0
    testState.setBookGenerationReadiness.mockClear()
    testState.updateBookGenerationReadiness.mockClear()
    testState.clearBookGenerationReadiness.mockClear()
    testState.assertBookGenerationReady.mockClear()
    testState.reloadFaults.snapshot = null
    testState.reloadFaults.codex = null
    testState.reloadFaults.proposal = null
    testState.pipelinePhaseOverride = null
    testState.busBridgeUnsubCount = 0
    testState.manifestStores.length = 0
    testState.coordinators.length = 0
    testState.transactionExecutions.length = 0
    testState.journalStores.length = 0
    testState.transactionRecover.recovered = []
    testState.transactionRecover.failed = []
    testState.transactionRecover.throwMessage = null
    testState.transactionRecover.rollForwardMarkerByRoot.clear()
    testState.setLogsTailRoot.mockClear()
    testState.buildAgentRuntime.mockClear()
    testState.hostBusEvents.length = 0
    testState.hostBus.emit.mockClear()
    testState.routingConfig = {
      schemaVersion: 2,
      agents: {},
      defaults: { provider: 'provider-1', model: 'test-model', temperature: 0.7 },
      allowStyleClassMixing: false,
    }
  })

  afterEach(async () => {
    await Promise.all(
      tempRoots.map((root) => rm(root, { recursive: true, force: true })),
    )
    tempRoots.length = 0
  })

  it('create + open round-trip in tmpdir (composes bookRoot = parent/title)', async () => {
    const { bookManager } = await loadBookManager()
    const parentDir = await makeTempRoot()
    // Book root is composed inside the picked parent directory.
    const expectedRoot = path.join(path.resolve(parentDir), 'Test Book')

    const created = await bookManager.create(makeCreateInput(parentDir))

    expect(created).toMatchObject({
      path: expectedRoot,
      bookTitle: 'Test Book',
      foundationVersion: 2,
      genre: '玄幻',
      platform: '起点',
      targetChapters: 300,
      chapterWordCount: 2000,
      brief: 'A focused premise.',
      currentChapter: null,
      currentPhase: 'idle',
      totalChapters: 0,
      hasBookBible: false,
    })
    expect(created.bookId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    )
    expect(Date.parse(created.lastOpenedAt)).not.toBeNaN()
    expect(existsSync(path.join(expectedRoot, '.swarm', 'chapters'))).toBe(true)
    expect(existsSync(path.join(expectedRoot, '.swarm', 'archive'))).toBe(true)
    expect(existsSync(path.join(expectedRoot, '.swarm', 'truth'))).toBe(true)
    // Parent directory itself should NOT have its own .swarm.
    expect(existsSync(path.join(parentDir, '.swarm'))).toBe(false)

    const stored = JSON.parse(
      await readFile(path.join(expectedRoot, '.swarm', 'book.json'), 'utf-8'),
    ) as BookJson & { path: string }
    expect(stored.path).toBe(expectedRoot)
    expect(stored.bookId).toBe(created.bookId)
    expect(stored.bookTitle).toBe('Test Book')
    expect(stored.foundationVersion).toBe(2)

    bookManager.close()
    const reopened = await bookManager.open(expectedRoot)

    expect(reopened.bookId).toBe(created.bookId)
    expect(bookManager.getCurrent()?.summary).toEqual(reopened)
    const pipeline = testState.pipelineInstances.at(-1)
    expect(testState.buildAgentRuntime).toHaveBeenCalledWith(pipeline?.options.bus)
    expect(pipeline?.options.runtime).toEqual({
      kind: 'runtime',
      bus: pipeline?.options.bus,
    })
    expect(testState.registryInstances.at(-1)?.registeredNames).toEqual([
      'architect',
      'synopsis',
      'planner',
      'composer',
      'extractor',
      'reconciler',
      'auditor-consistency',
      'consolidator',
      'marker',
      'writer',
      'auditor',
      'reviser',
    ])
  })

  it('opens book.json synopsis into BookSummary without requiring brief', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    const metadata = makeBookJson({ synopsis: 'Canonical synopsis.' })
    delete metadata.brief
    await writeBookJson(rootDir, metadata)

    const opened = await bookManager.open(rootDir)

    expect(opened).toMatchObject({
      synopsis: 'Canonical synopsis.',
    })
    expect('brief' in opened).toBe(false)
    expect(bookManager.getCurrent()?.summary.synopsis).toBe('Canonical synopsis.')
  })

  it('normalizes an unversioned legacy book to foundationVersion 1', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir, makeBookJson())

    const opened = await bookManager.open(rootDir)

    expect(opened.foundationVersion).toBe(1)
    expect(bookManager.getCurrent()?.summary.foundationVersion).toBe(1)
  })

  it('upgrades an explicit V1 source draft through one durable transaction without starting Architect', async () => {
    const { BookBibleDraftStore } = await import('../sessions/bookbible-draft-store')
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir, makeBookJson({ foundationVersion: 1 }))
    const draftStore = new BookBibleDraftStore()
    draftStore.write(rootDir, {
      index: 1,
      architectOutput: {
        storyFrame: 'legacy frame',
        volumeMap: 'legacy map',
        roles: 'legacy roles',
        bookRules: 'legacy rules',
        pendingHooks: 'legacy hooks',
      },
      auditReport: null,
      status: 'audited',
      createdAt: '2026-07-23T00:00:00.000Z',
    })
    await bookManager.open(rootDir)

    const result = await bookManager.upgradeFoundationToV2({
      bookId: 'book-1',
      sourceDraftIndex: 1,
    })

    expect(result.summary.foundationVersion).toBe(2)
    expect(result.draftIndex).toBe(2)
    expect(testState.transactionExecutions).toHaveLength(1)
    expect(testState.transactionExecutions[0]?.files.map((file) => file.path)).toEqual([
      '.swarm/book.json',
      '.swarm/bookbible-drafts/draft-1.json',
      '.swarm/bookbible-drafts/draft-2.json',
      '.swarm/bookbible-drafts/draft-2.progress.json',
      '.swarm/bookbible-drafts/index.json',
    ])
    expect(JSON.parse(await readFile(path.join(rootDir, '.swarm', 'book.json'), 'utf-8')))
      .toMatchObject({ foundationVersion: 2 })
    expect(draftStore.read(rootDir, 1)?.status).toBe('superseded')
    expect(draftStore.read(rootDir, 2)).toMatchObject({
      status: 'generating',
      stalled: true,
      architectOutput: { schemaVersion: 2 },
    })
    expect(testState.pipelineInstances.at(-1)?.refreshAfterBookDiskReload)
      .toHaveBeenCalledWith(expect.objectContaining({ foundationVersion: 2 }))
  })

  it('rejects an explicit unsupported foundationVersion', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir, makeBookJson({ foundationVersion: 3 }))

    await expect(bookManager.open(rootDir)).rejects.toThrow(/invalid book\.json/)
  })

  it('keeps legacy brief separate and does not auto-copy it into synopsis', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir, makeBookJson({
      brief: 'Legacy brief only.',
    }))

    const opened = await bookManager.open(rootDir)

    expect(opened.brief).toBe('Legacy brief only.')
    expect('synopsis' in opened).toBe(false)
  })

  it('preserves both synopsis and legacy brief when both exist', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir, makeBookJson({
      synopsis: 'Canonical synopsis.',
      brief: 'Legacy brief.',
    }))

    const opened = await bookManager.open(rootDir)

    expect(opened.synopsis).toBe('Canonical synopsis.')
    expect(opened.brief).toBe('Legacy brief.')
  })

  it('create keeps the author synopsis separate from internal brief', async () => {
    const { bookManager } = await loadBookManager()
    const parentDir = await makeTempRoot()
    const input = makeCreateInput(parentDir, {
      synopsis: 'New canonical synopsis.',
    })
    delete input.brief

    const created = await bookManager.create(input)

    expect(created.synopsis).toBe('New canonical synopsis.')
    expect(created.brief).toBeUndefined()
    const stored = JSON.parse(
      await readFile(path.join(created.path, '.swarm', 'book.json'), 'utf-8'),
    ) as BookJson
    expect(stored.synopsis).toBe('New canonical synopsis.')
    expect(stored.brief).toBeUndefined()
    expect(stored.synopsisState).toMatchObject({
      phase: 'pre-bible',
      activeVersion: 1,
    })
  })

  it('create with old brief preserves it as internal material and initializes an empty synopsis', async () => {
    const { bookManager } = await loadBookManager()
    const parentDir = await makeTempRoot()

    const created = await bookManager.create(makeCreateInput(parentDir, {
      brief: 'Old caller brief.',
    }))

    expect(created.brief).toBe('Old caller brief.')
    expect(created.synopsis).toBe('')
    const stored = JSON.parse(
      await readFile(path.join(created.path, '.swarm', 'book.json'), 'utf-8'),
    ) as BookJson
    expect(stored.brief).toBe('Old caller brief.')
    expect(stored.synopsis).toBe('')
    expect(stored.synopsisState).toMatchObject({
      phase: 'pre-bible',
      activeVersion: 0,
      versions: [],
    })
  })

  it('persists the Foundation Brief identity used for canonical book creation', async () => {
    const { bookManager } = await loadBookManager()
    const parentDir = await makeTempRoot()
    const foundationBriefRef = {
      sessionId: 'session-source',
      interviewId: 'foundation-source',
      briefId: 'brief-source',
      revision: 3,
      basisFingerprint: 'basis-source',
      contentHash: 'brief-content-source',
      generatedAgainstFingerprint: 'basis-generated-source',
      confirmationId: 'confirmation-source',
      confirmedAgainstFingerprint: 'basis-source',
      confirmationMode: 'carry_forward' as const,
    }

    const created = await bookManager.create(makeCreateInput(parentDir, {
      brief: '# Foundation Brief\n\nCanonical handoff.',
      foundationBriefRef,
    }))
    const stored = JSON.parse(
      await readFile(path.join(created.path, '.swarm', 'book.json'), 'utf-8'),
    ) as Record<string, unknown>
    expect(stored['foundationBriefRef']).toEqual(foundationBriefRef)

    await expect(bookManager.open(created.path)).resolves.toMatchObject({
      brief: expect.stringContaining('Canonical handoff'),
    })
  })

  it('persists, reloads, and exposes the structured Foundation contract', async () => {
    const { bookManager } = await loadBookManager()
    const parentDir = await makeTempRoot()
    const foundationContract = makeFoundationContract()

    const created = await bookManager.create(makeCreateInput(parentDir, {
      foundationContract,
      foundationBriefRef: makeFoundationBriefRef(),
    }))
    const stored = JSON.parse(
      await readFile(path.join(created.path, '.swarm', 'book.json'), 'utf-8'),
    ) as BookJson
    expect(stored.foundationContract).toEqual(foundationContract)
    expect(created.foundationContract).toEqual(foundationContract)

    bookManager.close()
    const reopened = await bookManager.open(created.path)
    expect(reopened.foundationContract).toEqual(foundationContract)
    expect(bookManager.getCurrent()?.summary.foundationContract).toEqual(foundationContract)
  })

  it('accepts a carry-forward Brief ref when its live basis differs from immutable contract provenance', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir, makeBookJson({
      foundationContract: makeFoundationContract(),
      foundationBriefRef: makeFoundationBriefRef({
        basisFingerprint: TEST_CARRY_FORWARD_LIVE_BASIS_FINGERPRINT,
        generatedAgainstFingerprint: TEST_FOUNDATION_BASIS_FINGERPRINT,
        confirmedAgainstFingerprint: TEST_CARRY_FORWARD_LIVE_BASIS_FINGERPRINT,
        confirmationMode: 'carry_forward',
      }),
    }))

    await expect(bookManager.open(rootDir)).resolves.toMatchObject({
      foundationContract: expect.objectContaining({
        provenance: expect.objectContaining({
          basisFingerprint: TEST_FOUNDATION_BASIS_FINGERPRINT,
        }),
      }),
    })
  })

  it('drops raw evidence snapshots from a persisted Foundation contract', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    const contract = makeFoundationContract()
    const persistedContract = {
      ...contract,
      groundedSupplements: contract.groundedSupplements.map((supplement) => ({
        ...supplement,
        evidenceRefs: supplement.evidenceRefs.map((evidence) => ({
          ...evidence,
          excerptSnapshot: 'Raw interview text must not reach Architect.',
        })),
      })),
    }
    await writeBookJson(rootDir, makeBookJson({
      foundationContract: persistedContract,
      foundationBriefRef: makeFoundationBriefRef(),
    }))

    const opened = await bookManager.open(rootDir)

    expect(opened.foundationContract?.groundedSupplements[0]?.evidenceRefs[0])
      .not.toHaveProperty('excerptSnapshot')
  })

  it('rejects malformed or cross-shaped persisted Foundation contracts', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir, makeBookJson({
      foundationContract: {
        version: 1,
        canonicalDecisions: [{
          ref: { kind: 'anchor', key: 'world_rule', id: 'not-an-anchor-field' },
          label: 'World rule',
          status: 'answered',
        }],
      },
    }))

    await expect(bookManager.open(rootDir)).rejects.toThrow(/invalid book\.json/)
  })

  it('rejects a persisted Foundation contract whose provenance hash differs from its Brief ref', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir, makeBookJson({
      foundationContract: makeFoundationContract(),
      foundationBriefRef: makeFoundationBriefRef({
        contentHash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      }),
    }))

    await expect(bookManager.open(rootDir)).rejects.toThrow(/invalid book\.json/)
  })

  it('rejects a persisted Foundation contract with a malformed provenance hash', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    const contract = makeFoundationContract()
    const invalidContract: FoundationContractV1 = {
      ...contract,
      provenance: {
        ...contract.provenance,
        basisFingerprint: 'not-a-sha256-hash',
      },
    }
    await writeBookJson(rootDir, makeBookJson({
      foundationContract: invalidContract,
      foundationBriefRef: makeFoundationBriefRef(),
    }))

    await expect(bookManager.open(rootDir)).rejects.toThrow(/invalid book\.json/)
  })

  it('rejects a persisted Foundation contract with duplicate canonical decision identities', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    const contract = makeFoundationContract()
    const firstDecision = contract.canonicalDecisions[0]
    if (!firstDecision) throw new Error('Foundation contract fixture unexpectedly has no decisions')
    const invalidContract: FoundationContractV1 = {
      ...contract,
      canonicalDecisions: [...contract.canonicalDecisions, { ...firstDecision }],
    }
    await writeBookJson(rootDir, makeBookJson({
      foundationContract: invalidContract,
      foundationBriefRef: makeFoundationBriefRef(),
    }))

    await expect(bookManager.open(rootDir)).rejects.toThrow(/invalid book\.json/)
  })

  it('rejects a persisted Foundation contract whose derived claim references no canonical decision', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    const contract = makeFoundationContract()
    const invalidContract: FoundationContractV1 = {
      ...contract,
      derivedSynthesis: {
        ...contract.derivedSynthesis,
        projectDefinition: {
          ...contract.derivedSynthesis.projectDefinition,
          decisionRefs: [{ kind: 'anchor', key: 'emotional_promise' }],
        },
      },
    }
    await writeBookJson(rootDir, makeBookJson({
      foundationContract: invalidContract,
      foundationBriefRef: makeFoundationBriefRef(),
    }))

    await expect(bookManager.open(rootDir)).rejects.toThrow(/invalid book\.json/)
  })

  it('rejects a persisted Foundation contract whose accepted risk references no canonical decision', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    const contract = makeFoundationContract()
    const invalidContract: FoundationContractV1 = {
      ...contract,
      acceptedRisks: contract.acceptedRisks.map((risk) => ({
        ...risk,
        decisionRefs: [{ kind: 'supplemental', id: 'missing-decision' }],
      })),
    }
    await writeBookJson(rootDir, makeBookJson({
      foundationContract: invalidContract,
      foundationBriefRef: makeFoundationBriefRef(),
    }))

    await expect(bookManager.open(rootDir)).rejects.toThrow(/invalid book\.json/)
  })

  it('rejects a persisted Foundation contract whose deferred decision references no canonical decision', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    const contract = makeFoundationContract()
    const invalidContract: FoundationContractV1 = {
      ...contract,
      deferredCreativeDecisions: (contract.deferredCreativeDecisions ?? []).map((decision) => ({
        ...decision,
        decisionRefs: [{ kind: 'supplemental', id: 'missing-decision' }],
      })),
    }
    await writeBookJson(rootDir, makeBookJson({
      foundationContract: invalidContract,
      foundationBriefRef: makeFoundationBriefRef(),
    }))

    await expect(bookManager.open(rootDir)).rejects.toThrow(/invalid book\.json/)
  })

  it('rejects a persisted Foundation contract whose grounded supplement references no canonical decision', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    const contract = makeFoundationContract()
    const invalidContract: FoundationContractV1 = {
      ...contract,
      groundedSupplements: contract.groundedSupplements.map((supplement) => ({
        ...supplement,
        decisionRef: { kind: 'anchor', key: 'emotional_promise' },
      })),
    }
    await writeBookJson(rootDir, makeBookJson({
      foundationContract: invalidContract,
      foundationBriefRef: makeFoundationBriefRef(),
    }))

    await expect(bookManager.open(rootDir)).rejects.toThrow(/invalid book\.json/)
  })

  it('rejects a persisted Foundation contract with a malformed evidence hash', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    const contract = makeFoundationContract()
    const invalidContract: FoundationContractV1 = {
      ...contract,
      groundedSupplements: contract.groundedSupplements.map((supplement) => ({
        ...supplement,
        evidenceRefs: supplement.evidenceRefs.map((evidence) => ({
          ...evidence,
          excerptHash: 'not-a-sha256-hash',
        })),
      })),
    }
    await writeBookJson(rootDir, makeBookJson({
      foundationContract: invalidContract,
      foundationBriefRef: makeFoundationBriefRef(),
    }))

    await expect(bookManager.open(rootDir)).rejects.toThrow(/invalid book\.json/)
  })

  it('create refuses when book.json already exists at composed subfolder', async () => {
    const { bookManager } = await loadBookManager()
    const parentDir = await makeTempRoot()
    // Pre-seed the composed subfolder (parent/Test Book) to simulate a name clash.
    const composedRoot = path.join(parentDir, 'Test Book')
    await writeBookJson(composedRoot)

    await expect(bookManager.create(makeCreateInput(parentDir))).rejects.toThrow(
      `BookManager: book already exists at ${path.join(path.resolve(parentDir), 'Test Book')}`,
    )
  })

  it('create rejects when sanitized title is empty', async () => {
    const { bookManager } = await loadBookManager()
    const parentDir = await makeTempRoot()

    // Whitespace-only collapses to '' via .trim().
    await expect(
      bookManager.create(makeCreateInput(parentDir, { bookTitle: '   ' })),
    ).rejects.toThrow(/book title contains no filesystem-safe characters/)
    // Trailing dots get stripped on Windows; "..." sanitizes to ''.
    await expect(
      bookManager.create(makeCreateInput(parentDir, { bookTitle: '...' })),
    ).rejects.toThrow(/book title contains no filesystem-safe characters/)
  })

  it('create sanitizes filesystem-unsafe chars in title (slashes → underscores)', async () => {
    const { bookManager } = await loadBookManager()
    const parentDir = await makeTempRoot()
    // Forward + back slash + colon get replaced with `_`; title stays intact in metadata.
    const created = await bookManager.create(
      makeCreateInput(parentDir, { bookTitle: 'A/B:C\\D' }),
    )
    expect(created.path).toBe(path.join(path.resolve(parentDir), 'A_B_C_D'))
    expect(created.bookTitle).toBe('A/B:C\\D')
    expect(existsSync(path.join(created.path, '.swarm', 'book.json'))).toBe(true)
  })

  it('create escapes Windows reserved device names (CON / COM1 / LPT9 etc.)', async () => {
    const { bookManager } = await loadBookManager()

    // Plain reserved name.
    const a = await bookManager.create(
      makeCreateInput(await makeTempRoot(), { bookTitle: 'CON' }),
    )
    expect(path.basename(a.path)).toBe('_CON')
    expect(a.bookTitle).toBe('CON') // metadata preserves user-facing title

    // Lowercase still detected (case-insensitive match).
    const b = await bookManager.create(
      makeCreateInput(await makeTempRoot(), { bookTitle: 'aux' }),
    )
    expect(path.basename(b.path)).toBe('_aux')

    // Reserved basename + extension.
    const c = await bookManager.create(
      makeCreateInput(await makeTempRoot(), { bookTitle: 'COM1.txt' }),
    )
    expect(path.basename(c.path)).toBe('_COM1.txt')

    // Non-reserved superset stays intact.
    const d = await bookManager.create(
      makeCreateInput(await makeTempRoot(), { bookTitle: 'CONS' }),
    )
    expect(path.basename(d.path)).toBe('CONS')

    // LPT9 (highest reserved port number).
    const e = await bookManager.create(
      makeCreateInput(await makeTempRoot(), { bookTitle: 'LPT9' }),
    )
    expect(path.basename(e.path)).toBe('_LPT9')
  })

  it('open refuses when book.json is missing', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()

    await expect(bookManager.open(rootDir)).rejects.toThrow(
      `BookManager: no book.json found at ${path.resolve(rootDir)}`,
    )
  })

  it('open swaps the current pipeline', async () => {
    const { bookManager } = await loadBookManager()
    const firstRoot = await makeTempRoot()
    const secondRoot = await makeTempRoot()
    await writeBookJson(firstRoot, makeBookJson({ bookId: 'book-1' }))
    await writeBookJson(secondRoot, makeBookJson({ bookId: 'book-2' }))

    await bookManager.open(firstRoot)
    const firstPipeline = bookManager.getCurrent()?.pipeline
    await bookManager.open(secondRoot)
    const current = bookManager.getCurrent()

    expect(current?.summary.bookId).toBe('book-2')
    expect(current?.summary.path).toBe(path.resolve(secondRoot))
    expect(current?.pipeline).not.toBe(firstPipeline)
  })

  describe('commitAuthorCodexTransaction (manager-owned author write seam)', () => {
    const INTENTS = [
      { action: 'create', entry: { id: 'secret-fixed', kind: 'secret' } },
    ] as never

    function commitArgs(bookId: string) {
      return {
        bookId,
        transactionId: 'authortx-deadbeef',
        now: '2026-07-20T00:00:00.000Z',
        intents: INTENTS,
      }
    }

    it('injects the retained codexStore, manifest store and coordinator of the open book', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-1' }))
      await bookManager.open(rootDir)

      const result = bookManager.commitAuthorCodexTransaction(commitArgs('book-1'))

      expect(testState.authorCommitCalls).toHaveLength(1)
      const call = testState.authorCommitCalls[0]!
      expect(call.bookId).toBe('book-1')
      expect(call.transactionId).toBe('authortx-deadbeef')
      expect(call.now).toBe('2026-07-20T00:00:00.000Z')
      // Same identities the rest of this book's lifecycle uses — not new ones.
      expect(call.codexStore).toBe(bookManager.getCurrent()?.codexStore)
      expect(call.manifestStore).toBe(testState.manifestStores.at(-1))
      expect(call.coordinator).toBe(testState.coordinators.at(-1))
      expect(result.changedIds).toEqual(['codex:secret:committed'])
    })

    it('refuses a stale bookId after focus moves to another book, writing nothing', async () => {
      const { bookManager } = await loadBookManager()
      const firstRoot = await makeTempRoot()
      const secondRoot = await makeTempRoot()
      await writeBookJson(firstRoot, makeBookJson({ bookId: 'book-1' }))
      await writeBookJson(secondRoot, makeBookJson({ bookId: 'book-2' }))

      await bookManager.open(firstRoot)
      await bookManager.open(secondRoot)
      testState.authorCommitCalls.length = 0

      // A call approved against book-1 must not land on the now-current book-2.
      expect(() => bookManager.commitAuthorCodexTransaction(commitArgs('book-1'))).toThrow(
        /refusing write for book book-1/,
      )
      expect(testState.authorCommitCalls).toHaveLength(0)

      // The book that IS current still works, proving the refusal is targeted.
      bookManager.commitAuthorCodexTransaction(commitArgs('book-2'))
      expect(testState.authorCommitCalls).toHaveLength(1)
      expect(testState.authorCommitCalls[0]!.bookId).toBe('book-2')
    })

    it('refuses an unknown bookId, writing nothing', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-1' }))
      await bookManager.open(rootDir)
      testState.authorCommitCalls.length = 0

      expect(() => bookManager.commitAuthorCodexTransaction(commitArgs('book-nope'))).toThrow(
        /refusing write for book book-nope/,
      )
      expect(testState.authorCommitCalls).toHaveLength(0)
    })

    it('refuses when no book is open at all, writing nothing', async () => {
      const { bookManager } = await loadBookManager()

      expect(() => bookManager.commitAuthorCodexTransaction(commitArgs('book-1'))).toThrow(
        /current book is none/,
      )
      expect(testState.authorCommitCalls).toHaveLength(0)
    })

    it('replays the frozen manifest intents on a retry instead of the rebuilt ones', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-1' }))
      await bookManager.open(rootDir)
      // A prior committed attempt for this id, recorded against version 1.
      testState.existingManifestsByTxId.set('authortx-deadbeef', {
        createdAt: '2026-07-19T00:00:00.000Z',
        intents: [{ action: 'update', id: 'secret-fixed', expectedVersion: 1 }],
      })
      testState.authorCommitCalls.length = 0

      // Caller re-derives an intent against the advanced version 2.
      bookManager.commitAuthorCodexTransaction({
        bookId: 'book-1',
        transactionId: 'authortx-deadbeef',
        now: '2026-07-20T00:00:00.000Z',
        intents: [{ action: 'update', id: 'secret-fixed', expectedVersion: 2 }] as never,
      })

      const call = testState.authorCommitCalls[0]!
      expect(call.intents).toEqual([
        { action: 'update', id: 'secret-fixed', expectedVersion: 1 },
      ])
      // The original stamp travels with the original plan.
      expect(call.now).toBe('2026-07-19T00:00:00.000Z')
    })

    it('uses the caller intents when no manifest exists yet', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-1' }))
      await bookManager.open(rootDir)
      testState.authorCommitCalls.length = 0

      bookManager.commitAuthorCodexTransaction(commitArgs('book-1'))

      const call = testState.authorCommitCalls[0]!
      expect(call.intents).toEqual(INTENTS)
      expect(call.now).toBe('2026-07-20T00:00:00.000Z')
    })

    it('propagates a helper failure instead of reporting a phantom success', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-1' }))
      await bookManager.open(rootDir)
      testState.authorCommitThrowMessage = 'coordinator unavailable'

      expect(() => bookManager.commitAuthorCodexTransaction(commitArgs('book-1'))).toThrow(
        'coordinator unavailable',
      )
    })
  })

  it('open injects the same CodexStore into Pipeline and getCurrent()', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir)

    await bookManager.open(rootDir)

    const current = bookManager.getCurrent()
    const constructed = testState.pipelineInstances.at(-1)?.options.codexStore
    expect(current?.codexStore).toBeDefined()
    expect(constructed).toBe(current?.codexStore)
  })

  describe('constructInstance transaction recoverAll (cache-miss only)', () => {
    it('calls recoverAll before EventBus, ChapterContentVersion, Snapshot, Codex, Proposal, Pipeline; hydrate sees roll-forward', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir)
      const resolved = path.resolve(rootDir)
      testState.transactionRecover.recovered = ['tx-committing-1']

      await bookManager.open(rootDir)

      const order = testState.constructOrder
      const recoverIdx = order.indexOf(`recoverAll:${resolved}`)
      const busIdx = order.indexOf('EventBus')
      const chapterSeamIdx = order.indexOf(`ChapterContentVersionStore:${resolved}`)
      const snapIdx = order.indexOf(`FileSystemSnapshotStore:${resolved}`)
      const archiveIdx = order.indexOf(`FileSystemArchiveStore:${resolved}`)
      const draftIdx = order.indexOf(`FsDraftStore:${resolved}`)
      const codexIdx = order.indexOf(`CodexStore.load:${resolved}`)
      const proposalIdx = order.indexOf(`CodexProposalStore.load:${resolved}`)
      const outlineIdx = order.indexOf(`OutlineSnapshotStore.load:${resolved}`)
      const editIdx = order.indexOf(`EditProposalStore.load:${resolved}`)
      const coordIdx = order.indexOf(`BookTransactionCoordinator:${resolved}`)
      const journalIdx = order.indexOf(`CodexAutoJournalStore:${resolved}`)
      const pipeIdx = order.indexOf('Pipeline')
      expect(recoverIdx).toBeGreaterThanOrEqual(0)
      expect(recoverIdx).toBeLessThan(busIdx)
      expect(recoverIdx).toBeLessThan(chapterSeamIdx)
      expect(recoverIdx).toBeLessThan(snapIdx)
      // Secondary stores all constructed strictly after recoverAll.
      // Run archive is minted inside Pipeline (not a BookManager-side FsRunArchiveStore).
      expect(recoverIdx).toBeLessThan(archiveIdx)
      const runArchiveIdx = order.indexOf(`FsRunArchiveStore:${resolved}`)
      expect(recoverIdx).toBeLessThan(draftIdx)
      expect(recoverIdx).toBeLessThan(codexIdx)
      expect(recoverIdx).toBeLessThan(proposalIdx)
      expect(recoverIdx).toBeLessThan(outlineIdx)
      expect(recoverIdx).toBeLessThan(editIdx)
      expect(recoverIdx).toBeLessThan(coordIdx)
      expect(recoverIdx).toBeLessThan(journalIdx)
      expect(journalIdx).toBeLessThan(pipeIdx)
      expect(coordIdx).toBeLessThan(pipeIdx)
      expect(recoverIdx).toBeLessThan(pipeIdx)
      // Pipeline mints the issuance-capable archive during construction (before
      // the Pipeline marker is recorded).
      expect(runArchiveIdx).toBeGreaterThan(recoverIdx)
      expect(runArchiveIdx).toBeLessThan(pipeIdx)
      expect(testState.pipelineInstances.at(-1)?.options.runArchiveRootDir).toBe(resolved)
      expect(testState.pipelineInstances.at(-1)?.runArchiveStore?.rootDir).toBe(resolved)

      const marker = `rolled-forward:${resolved}`
      // Snapshot list (and thus Pipeline initialState) sees recoverAll fixture.
      expect(testState.pipelineInstances.at(-1)?.options.initialChapter).toBe(7)
      expect(
        testState.pipelineInstances.at(-1)?.options.initialState?.bookBible.storyFrame,
      ).toBe(marker)
      // CodexStore.load captured the same roll-forward marker after recoverAll.
      const codex = testState.codexStoresByRoot.get(resolved) as {
        seenRollForward: string | null
      }
      expect(codex.seenRollForward).toBe(marker)
      expect(bookManager.getCurrent()?.codexStore).toBe(codex)
    })

    it('reuses one ManifestStore for recoverAll and Coordinator; injects context seam identity', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir)
      const resolved = path.resolve(rootDir)

      await bookManager.open(rootDir)

      // Exactly one ManifestStore constructed for this root (not a second for coordinator).
      const manifestsForRoot = testState.manifestStores.filter(
        (s) => s.bookRoot === resolved,
      )
      expect(manifestsForRoot).toHaveLength(1)
      expect(manifestsForRoot[0]!.expectedBookId).toBe('book-1')
      expect(testState.coordinators).toHaveLength(1)
      expect(testState.coordinators[0]!.store).toBe(manifestsForRoot[0])

      const ctx = testState.pipelineInstances.at(-1)?.options.bookTransactionContext
      expect(ctx).toBeDefined()
      expect(ctx!.coordinator).toBe(testState.coordinators[0])
      expect(ctx!.coordinator.store).toBe(manifestsForRoot[0])
      const chapterSeam = testState.chapterContentVersionStoresByRoot.get(resolved)
      expect(chapterSeam).toBeDefined()
      expect(ctx!.chapterContentVersionStore).toBe(chapterSeam)
      expect(bookManager.getCurrent()?.chapterContentVersionStore).toBe(chapterSeam)

      // Managed instance retains the cold coordinator; store identity matches
      // transactionManifestStore. Not exposed on BookView.
      const managed = bookManager.instanceForRoot(resolved) as {
        transactionManifestStore: unknown
        transactionCoordinator: { readonly store: unknown }
      } | null
      expect(managed).not.toBeNull()
      expect(managed!.transactionCoordinator).toBe(testState.coordinators[0])
      expect(managed!.transactionCoordinator.store).toBe(managed!.transactionManifestStore)
      expect(managed!.transactionManifestStore).toBe(manifestsForRoot[0])
      expect(
        (bookManager.getCurrent() as Record<string, unknown> | null)?.transactionCoordinator,
      ).toBeUndefined()
      expect(
        (bookManager.getCurrent() as Record<string, unknown> | null)?.transactionManifestStore,
      ).toBeUndefined()

      // Exactly one journal store; rewind seam injects identity + bookRoot.
      expect(testState.journalStores).toHaveLength(1)
      expect(testState.journalStores[0]!.bookRoot).toBe(resolved)
      expect(testState.journalStores[0]!.bookId).toBe('book-1')
      expect(ctx!.rewind).toBeDefined()
      expect(ctx!.rewind!.bookRoot).toBe(resolved)
      expect(ctx!.rewind!.codexAutoJournalStore).toBe(testState.journalStores[0])
      // Not exposed through BookView / getCurrent().
      expect(
        (bookManager.getCurrent() as Record<string, unknown> | null)?.codexAutoJournalStore,
      ).toBeUndefined()
      expect(
        (bookManager.getCurrent() as Record<string, unknown> | null)?.rewind,
      ).toBeUndefined()
    })

    it('cache-hit retains the same BookTransactionCoordinator identity', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir)
      const resolved = path.resolve(rootDir)

      await bookManager.open(rootDir)
      const managedBefore = bookManager.instanceForRoot(resolved) as {
        transactionCoordinator: unknown
        transactionManifestStore: unknown
      } | null
      expect(managedBefore).not.toBeNull()
      const coordinatorBefore = managedBefore!.transactionCoordinator
      expect(testState.coordinators).toHaveLength(1)

      await bookManager.open(rootDir)
      const managedAfter = bookManager.instanceForRoot(resolved) as {
        transactionCoordinator: unknown
        transactionManifestStore: unknown
      } | null
      expect(managedAfter!.transactionCoordinator).toBe(coordinatorBefore)
      expect(managedAfter!.transactionCoordinator).toBe(testState.coordinators[0])
      expect(
        (managedAfter!.transactionCoordinator as { store: unknown }).store,
      ).toBe(managedAfter!.transactionManifestStore)
      expect(testState.coordinators).toHaveLength(1)
    })

    it('failed recovery throws and constructs zero stores/pipeline', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir)
      const resolved = path.resolve(rootDir)
      testState.transactionRecover.failed = [
        { txId: 'tx-bad', error: 'missing staged payload' },
      ]

      await expect(bookManager.open(rootDir)).rejects.toThrow(
        /transaction recovery failed|missing staged/i,
      )

      expect(testState.pipelineInstances).toHaveLength(0)
      expect(testState.codexStoresByRoot.has(resolved)).toBe(false)
      expect(testState.codexProposalStoresByRoot.has(resolved)).toBe(false)
      expect(testState.coordinators).toHaveLength(0)
      expect(
        testState.constructOrder.some((s) => s.startsWith('EventBus')),
      ).toBe(false)
      expect(
        testState.constructOrder.some((s) => s.startsWith('Pipeline')),
      ).toBe(false)
      expect(
        testState.constructOrder.some((s) =>
          s.startsWith('BookTransactionCoordinator:'),
        ),
      ).toBe(false)
      // Zero post-recoverAll construction markers (fail-closed before hydrate).
      expect(
        testState.constructOrder.some((s) =>
          s.startsWith('ChapterContentVersionStore:'),
        ),
      ).toBe(false)
      expect(
        testState.constructOrder.some((s) =>
          s.startsWith('FileSystemSnapshotStore:'),
        ),
      ).toBe(false)
      expect(
        testState.constructOrder.some((s) => s.startsWith('CodexStore.load:')),
      ).toBe(false)
      expect(
        testState.constructOrder.some((s) =>
          s.startsWith('CodexProposalStore.load:'),
        ),
      ).toBe(false)
      // Secondary stores never constructed on failed recovery.
      expect(
        testState.constructOrder.some((s) =>
          s.startsWith('FileSystemArchiveStore:'),
        ),
      ).toBe(false)
      expect(
        testState.constructOrder.some((s) => s.startsWith('FsRunArchiveStore:')),
      ).toBe(false)
      expect(
        testState.constructOrder.some((s) => s.startsWith('FsDraftStore:')),
      ).toBe(false)
      expect(
        testState.constructOrder.some((s) =>
          s.startsWith('OutlineSnapshotStore.load:'),
        ),
      ).toBe(false)
      expect(
        testState.constructOrder.some((s) =>
          s.startsWith('EditProposalStore.load:'),
        ),
      ).toBe(false)
      expect(
        testState.constructOrder.some((s) =>
          s.startsWith('CodexAutoJournalStore:'),
        ),
      ).toBe(false)
      expect(testState.journalStores).toHaveLength(0)
      // Only recover path ran (manifest + recoverAll), nothing after — including no coordinator.
      expect(testState.constructOrder).toEqual([
        `BookTransactionManifestStore:${resolved}`,
        `recoverAll:${resolved}`,
      ])
      expect(bookManager.getCurrent()).toBeNull()
    })

    it.each([
      {
        label: 'recoverAll throw',
        setup: () => {
          testState.transactionRecover.throwMessage = 'kernel hard fail'
        },
        expectError: /transaction recovery threw|kernel hard fail/i,
      },
      {
        label: 'recovery.failed[]',
        setup: () => {
          testState.transactionRecover.failed = [
            { txId: 'tx-bad', error: 'missing staged payload' },
          ]
        },
        expectError: /transaction recovery failed|missing staged/i,
      },
    ] as const)(
      'A→B $label: keeps same instance A, no detach/busBridge unsub, zero B stores',
      async ({ setup, expectError }) => {
        const { bookManager } = await loadBookManager()
        const rootA = await makeTempRoot()
        const rootB = await makeTempRoot()
        await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
        await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))
        const resolvedA = path.resolve(rootA)
        const resolvedB = path.resolve(rootB)

        await bookManager.open(rootA)
        const pipelineA = bookManager.getCurrent()?.pipeline
        const codexA = bookManager.getCurrent()?.codexStore
        const instanceA = bookManager.instanceForRoot(resolvedA)
        const decisionsLogA = testState.decisionsLogInstances.at(-1)
        const busA = testState.pipelineInstances.at(-1)?.options.bus as {
          listenerCount: () => number
        }
        expect(pipelineA).toBeDefined()
        expect(instanceA).not.toBeNull()
        expect(decisionsLogA).toBeDefined()
        expect(decisionsLogA?.detach).toHaveBeenCalledTimes(0)
        expect(testState.busBridgeUnsubCount).toBe(0)
        expect(busA.listenerCount()).toBe(1)

        setup()
        await expect(bookManager.open(rootB)).rejects.toThrow(expectError)

        // A remains complete current — not null, not evicted; same instance identity.
        expect(bookManager.getCurrent()?.summary.bookId).toBe('book-a')
        expect(bookManager.getCurrent()?.pipeline).toBe(pipelineA)
        expect(bookManager.getCurrent()?.codexStore).toBe(codexA)
        expect(bookManager.instanceForRoot(resolvedA)).toBe(instanceA)
        // No detach / busBridge unsubscribe for A (evict only after B success).
        expect(decisionsLogA?.detach).toHaveBeenCalledTimes(0)
        expect(testState.busBridgeUnsubCount).toBe(0)
        expect(busA.listenerCount()).toBe(1)
        // B never entered cache / stores.
        expect(bookManager.instanceForRoot(resolvedB)).toBeNull()
        expect(testState.codexStoresByRoot.has(resolvedA)).toBe(true)
        expect(testState.codexStoresByRoot.has(resolvedB)).toBe(false)
        expect(
          testState.pipelineInstances.some((p) => p.options.bookId === 'book-b'),
        ).toBe(false)
        expect(
          testState.constructOrder.some(
            (s) => s === `ChapterContentVersionStore:${resolvedB}`,
          ),
        ).toBe(false)
        expect(
          testState.constructOrder.some(
            (s) => s === `FileSystemSnapshotStore:${resolvedB}`,
          ),
        ).toBe(false)
        expect(
          testState.constructOrder.some(
            (s) => s === `CodexAutoJournalStore:${resolvedB}`,
          ),
        ).toBe(false)
        expect(
          testState.journalStores.filter((s) => s.bookRoot === resolvedB),
        ).toHaveLength(0)
      },
    )

    it('relative open path: BookTransactionManifestStore receives resolved absolute root', async () => {
      const { bookManager } = await loadBookManager()
      // Stay under cwd so the open input can be a basename (no `..`). Avoid
      // process.chdir — forks/threads pool + shared cwd are unsafe.
      const rootDir = await mkdtemp(path.join(process.cwd(), 'book-manager-rel-'))
      tempRoots.push(rootDir)
      await writeBookJson(rootDir)
      const resolved = path.resolve(rootDir)
      const relativeInput = path.basename(rootDir)
      expect(path.isAbsolute(relativeInput)).toBe(false)
      expect(relativeInput.includes('..')).toBe(false)
      expect(path.resolve(relativeInput)).toBe(resolved)

      await bookManager.open(relativeInput)

      expect(testState.constructOrder).toContain(
        `BookTransactionManifestStore:${resolved}`,
      )
      expect(testState.constructOrder).toContain(`recoverAll:${resolved}`)
      expect(bookManager.getCurrent()?.summary.path).toBe(resolved)
      expect(bookManager.instanceForRoot(resolved)).not.toBeNull()
    })

    it('cold materializeBackground is recovery-first; failure stays out of cache and focus', async () => {
      const { bookManager } = await loadBookManager()
      const rootA = await makeTempRoot()
      const rootB = await makeTempRoot()
      await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
      await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))
      const resolvedB = path.resolve(rootB)

      await bookManager.open(rootA)
      const focusBefore = bookManager.getCurrent()?.summary.bookId

      testState.transactionRecover.failed = [
        { txId: 'tx-bg', error: 'missing staged payload' },
      ]
      await expect(bookManager.materializeBackground(rootB)).rejects.toThrow(
        /transaction recovery failed/i,
      )

      expect(bookManager.getCurrent()?.summary.bookId).toBe(focusBefore)
      expect(bookManager.instanceForRoot(resolvedB)).toBeNull()
      expect(testState.codexStoresByRoot.has(resolvedB)).toBe(false)
    })

    it('cache-hit open re-runs recoverAll → reload → pipeline refresh; preserves identity', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir)
      const resolved = path.resolve(rootDir)

      await bookManager.open(rootDir)
      const pipeBefore = testState.pipelineInstances.at(-1)
      const codexBefore = testState.codexStoresByRoot.get(resolved)
      const proposalBefore = testState.codexProposalStoresByRoot.get(resolved)
      const instanceBefore = bookManager.instanceForRoot(resolved)
      expect(pipeBefore).toBeDefined()
      expect(instanceBefore).not.toBeNull()

      testState.constructOrder.length = 0
      testState.refreshOrder.length = 0
      await bookManager.open(rootDir)

      expect(testState.refreshOrder).toEqual([
        `recoverAll:${resolved}`,
        `snapshot.reloadFromDisk:${resolved}`,
        `codex.reloadFromDisk:${resolved}`,
        `proposal.reloadFromDisk:${resolved}`,
        'hydrateRuntimeState',
        'ensureLegacyCodexMigration',
        'pipeline.refreshAfterBookDiskReload',
      ])
      // No second Pipeline / EventBus construct.
      expect(testState.constructOrder.filter((s) => s === 'Pipeline')).toHaveLength(0)
      expect(testState.constructOrder.filter((s) => s === 'EventBus')).toHaveLength(0)
      expect(testState.pipelineInstances.at(-1)).toBe(pipeBefore)
      expect(testState.codexStoresByRoot.get(resolved)).toBe(codexBefore)
      expect(testState.codexProposalStoresByRoot.get(resolved)).toBe(proposalBefore)
      expect(bookManager.instanceForRoot(resolved)).toBe(instanceBefore)
      expect(testState.manifestStores).toHaveLength(1)
    })

    it('cache-hit materializeBackground refreshes without touching focus/log tail', async () => {
      const { bookManager } = await loadBookManager()
      const rootA = await makeTempRoot()
      const rootB = await makeTempRoot()
      await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
      await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))
      const resolvedB = path.resolve(rootB)

      await bookManager.open(rootA)
      await bookManager.materializeBackground(rootB)
      const focusBefore = bookManager.getCurrent()?.summary.bookId
      const pipeB = testState.pipelineInstances.find(
        (p) => (p.options.snapshotStore as { rootDir?: string }).rootDir === resolvedB,
      )
      expect(pipeB).toBeDefined()

      testState.setLogsTailRoot.mockClear()
      testState.refreshOrder.length = 0
      const view = await bookManager.materializeBackground(rootB)

      expect(testState.refreshOrder[0]).toBe(`recoverAll:${resolvedB}`)
      expect(testState.refreshOrder.at(-1)).toBe('pipeline.refreshAfterBookDiskReload')
      expect(view.pipeline).toBe(pipeB)
      expect(bookManager.getCurrent()?.summary.bookId).toBe(focusBefore)
      expect(testState.setLogsTailRoot).not.toHaveBeenCalled()
    })

    it('cache-hit materializeBackground soft-skips live-bound active phase; survives missing book.json', async () => {
      const { bookManager } = await loadBookManager()
      const rootA = await makeTempRoot()
      const rootB = await makeTempRoot()
      await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
      await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))
      const resolvedB = path.resolve(rootB)

      await bookManager.open(rootA)
      await bookManager.materializeBackground(rootB)
      const focusBefore = bookManager.getCurrent()?.summary.bookId
      const pipeB = testState.pipelineInstances.find(
        (p) => (p.options.snapshotStore as { rootDir?: string }).rootDir === resolvedB,
      )
      expect(pipeB).toBeDefined()

      bookManager.setRunBindingsProbe((id) => id === 'book-b')
      testState.pipelinePhaseOverride = 'writing'
      await rm(path.join(resolvedB, '.swarm', 'book.json'), { force: true })

      testState.setLogsTailRoot.mockClear()
      testState.refreshOrder.length = 0
      const view = await bookManager.materializeBackground(rootB)

      expect(testState.refreshOrder).toEqual([])
      expect(pipeB!.assertCanRefreshAfterBookDiskReload).not.toHaveBeenCalled()
      expect(pipeB!.refreshAfterBookDiskReload).not.toHaveBeenCalled()
      expect(view.pipeline).toBe(pipeB)
      expect(bookManager.getCurrent()?.summary.bookId).toBe(focusBefore)
      expect(testState.setLogsTailRoot).not.toHaveBeenCalled()
    })

    it('cache-hit open skips refresh under live bindings; refuses non-idle with zero reload IO', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-bound' }))
      const resolved = path.resolve(rootDir)

      await bookManager.open(rootDir)
      bookManager.setRunBindingsProbe((bookId) => bookId === 'book-bound')
      testState.refreshOrder.length = 0
      // SP-K T2: open must succeed; refresh is skipped (no recover/reload).
      await bookManager.open(rootDir)
      expect(testState.refreshOrder).toEqual([])
      expect(bookManager.getCurrent()?.summary.path).toBe(resolved)

      bookManager.setRunBindingsProbe(() => false)
      testState.pipelinePhaseOverride = 'writing'
      testState.refreshOrder.length = 0
      await expect(bookManager.open(rootDir)).rejects.toThrow(/idle\/completed\/failed|writing/i)
      expect(testState.refreshOrder).toEqual([])
      expect(bookManager.getCurrent()?.summary.path).toBe(resolved)
      expect(bookManager.instanceForRoot(resolved)).not.toBeNull()
    })

    it('cache-hit mid reload failure skips Pipeline refresh and keeps focus', async () => {
      const { bookManager } = await loadBookManager()
      const rootA = await makeTempRoot()
      const rootB = await makeTempRoot()
      await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
      await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))
      const resolvedB = path.resolve(rootB)

      await bookManager.open(rootA)
      await bookManager.materializeBackground(rootB)
      const focusBefore = bookManager.getCurrent()?.summary.bookId
      const pipesBefore = testState.pipelineInstances.length

      testState.reloadFaults.snapshot = 'snapshot reload boom'
      testState.refreshOrder.length = 0
      await expect(bookManager.open(rootB)).rejects.toThrow(/snapshot reload boom/i)

      expect(testState.refreshOrder).toEqual([
        `recoverAll:${resolvedB}`,
        `snapshot.reloadFromDisk:${resolvedB}`,
      ])
      expect(testState.refreshOrder).not.toContain('pipeline.refreshAfterBookDiskReload')
      expect(bookManager.getCurrent()?.summary.bookId).toBe(focusBefore)
      expect(testState.pipelineInstances).toHaveLength(pipesBefore)
      expect(bookManager.instanceForRoot(resolvedB)).not.toBeNull()
    })

    it.each([
      {
        label: 'missing book.json',
        setup: async (resolvedB: string) => {
          await rm(path.join(resolvedB, '.swarm', 'book.json'), { force: true })
        },
        expectError: /no book\.json found/i,
      },
      {
        label: 'corrupt book.json',
        setup: async (resolvedB: string) => {
          await writeFile(
            path.join(resolvedB, '.swarm', 'book.json'),
            '{not-json',
            'utf-8',
          )
        },
        expectError: /invalid book\.json/i,
      },
      {
        label: 'provider missing',
        setup: async () => {
          testState.defaultLLM = null
        },
        expectError: /no active provider/i,
      },
    ] as const)(
      'cache-hit idle $label: recoverAll first; no Pipeline refresh/current/evict',
      async ({ setup, expectError }) => {
        const { bookManager } = await loadBookManager()
        const rootA = await makeTempRoot()
        const rootB = await makeTempRoot()
        await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
        await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))
        const resolvedA = path.resolve(rootA)
        const resolvedB = path.resolve(rootB)

        await bookManager.open(rootA)
        await bookManager.materializeBackground(rootB)
        const focusBefore = bookManager.getCurrent()?.summary.bookId
        const instanceA = bookManager.instanceForRoot(resolvedA)
        const instanceB = bookManager.instanceForRoot(resolvedB)
        const pipeB = testState.pipelineInstances.find(
          (p) => (p.options.snapshotStore as { rootDir?: string }).rootDir === resolvedB,
        )
        expect(pipeB).toBeDefined()
        const stateBefore = pipeB!.runtimeState()
        const chapterBefore = pipeB!.chapter()
        const decisionsLogA = testState.decisionsLogInstances.find(
          (d) => (d as { rootDir?: string }).rootDir === resolvedA,
        )
        const unsubBefore = testState.busBridgeUnsubCount

        await setup(resolvedB)
        testState.refreshOrder.length = 0
        pipeB!.refreshAfterBookDiskReload.mockClear()

        await expect(bookManager.open(rootB)).rejects.toThrow(expectError)

        // Recovery already applied to durable disk order; reload/Pipeline stopped.
        expect(testState.refreshOrder).toEqual([`recoverAll:${resolvedB}`])
        expect(testState.refreshOrder).not.toContain(
          `snapshot.reloadFromDisk:${resolvedB}`,
        )
        expect(pipeB!.refreshAfterBookDiskReload).not.toHaveBeenCalled()
        expect(pipeB!.runtimeState()).toBe(stateBefore)
        expect(pipeB!.chapter()).toBe(chapterBefore)

        // Focus / cache / eviction invariants.
        expect(bookManager.getCurrent()?.summary.bookId).toBe(focusBefore)
        expect(bookManager.getCurrent()?.summary.bookId).toBe('book-a')
        expect(bookManager.instanceForRoot(resolvedA)).toBe(instanceA)
        expect(bookManager.instanceForRoot(resolvedB)).toBe(instanceB)
        expect(decisionsLogA?.detach).toHaveBeenCalledTimes(0)
        expect(testState.busBridgeUnsubCount).toBe(unsubBefore)
      },
    )

    it.each([
      {
        label: 'recoverAll throw',
        setup: () => {
          testState.transactionRecover.throwMessage = 'kernel hard fail'
        },
        expectError: /transaction recovery threw|kernel hard fail/i,
      },
      {
        label: 'recovery.failed[]',
        setup: () => {
          testState.transactionRecover.failed = [
            { txId: 'tx-cache', error: 'missing staged payload' },
          ]
        },
        expectError: /transaction recovery failed|missing staged/i,
      },
    ] as const)(
      'cache-hit idle $label: recover fails before metadata IO; no reload/focus change',
      async ({ setup, expectError }) => {
        const { bookManager } = await loadBookManager()
        const rootA = await makeTempRoot()
        const rootB = await makeTempRoot()
        await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
        await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))
        const resolvedB = path.resolve(rootB)

        await bookManager.open(rootA)
        await bookManager.materializeBackground(rootB)
        const focusBefore = bookManager.getCurrent()?.summary.bookId
        const pipeB = testState.pipelineInstances.find(
          (p) => (p.options.snapshotStore as { rootDir?: string }).rootDir === resolvedB,
        )
        expect(pipeB).toBeDefined()

        // Corrupt book.json: if metadata were read before recover, parse would win.
        await writeFile(
          path.join(resolvedB, '.swarm', 'book.json'),
          '{not-json',
          'utf-8',
        )
        setup()
        testState.refreshOrder.length = 0
        pipeB!.refreshAfterBookDiskReload.mockClear()

        let caught: unknown
        try {
          await bookManager.open(rootB)
        } catch (error) {
          caught = error
        }
        expect(caught).toBeInstanceOf(Error)
        expect((caught as Error).message).toMatch(expectError)
        expect((caught as Error).message).not.toMatch(/invalid book\.json/i)

        expect(testState.refreshOrder).toEqual([`recoverAll:${resolvedB}`])
        expect(testState.refreshOrder).not.toContain(
          `snapshot.reloadFromDisk:${resolvedB}`,
        )
        expect(pipeB!.refreshAfterBookDiskReload).not.toHaveBeenCalled()
        expect(bookManager.getCurrent()?.summary.bookId).toBe(focusBefore)
        expect(bookManager.instanceForRoot(resolvedB)).not.toBeNull()
      },
    )

    it('cache-hit no-snapshot refresh re-hydrates final BookBible draft', async () => {
      const { bookManager } = await loadBookManager()
      const { bookBibleDraftStore } = await import('../sessions/bookbible-draft-store')
      const rootDir = await makeTempRoot()
      const resolved = path.resolve(rootDir)
      await writeBookJson(rootDir)
      const bible = {
        storyFrame: 'final frame',
        volumeMap: 'map',
        roles: 'roles',
        bookRules: 'rules',
        pendingHooks: 'hooks',
      }
      const envelopeCreatedAt = '2026-06-14T12:34:56.000Z'
      const revisionCreatedAt = '2026-06-14T01:00:00.000Z'
      bookBibleDraftStore.write(rootDir, {
        index: 1,
        architectOutput: bible,
        auditReport: null,
        status: 'manual-edit',
        createdAt: envelopeCreatedAt,
        revisions: [
          {
            version: 1,
            label: '初稿',
            content: bible,
            createdAt: revisionCreatedAt,
            source: 'architect',
          },
        ],
        activeRevision: 1,
      })
      bookBibleDraftStore.markRevisionFinal(rootDir, 1, 1)
      // No snapshots — cold + cache-hit both empty→hydrate.
      testState.snapshotsByRoot.set(resolved, [])

      await bookManager.open(rootDir)
      const pipe = testState.pipelineInstances.at(-1)!
      expect(pipe.runtimeState().bookBible?.storyFrame).toBe('final frame')
      expect(testState.hydrateCalls.at(-1)?.bookBibleCreatedAt).toBe(envelopeCreatedAt)

      // Second open: pure hydrate gets durable envelope createdAt; Pipeline
      // refresh receives already-effective truth (no second draft synthesis).
      pipe.refreshAfterBookDiskReload.mockClear()
      testState.hydrateCalls.length = 0
      await bookManager.open(rootDir)
      expect(pipe.refreshAfterBookDiskReload).toHaveBeenCalled()
      const hydrate = testState.hydrateCalls.at(-1)
      expect(hydrate?.bookBibleDraft?.storyFrame).toBe('final frame')
      expect(hydrate?.bookBibleCreatedAt).toBe(envelopeCreatedAt)
      expect(hydrate?.bookBibleCreatedAt).not.toBe(revisionCreatedAt)
      const call = pipe.refreshAfterBookDiskReload.mock.calls.at(-1)?.[0] as {
        truth: MockRuntimeState
        chapter: number
        bookBibleDraft?: unknown
        bookBibleCreatedAt?: string
      }
      expect(call?.bookBibleDraft).toBeUndefined()
      expect(call?.bookBibleCreatedAt).toBeUndefined()
      expect(call?.truth.bookBible?.storyFrame).toBe('final frame')
      expect(pipe.runtimeState().bookBible?.storyFrame).toBe('final frame')
      expect(bookManager.getCurrent()?.summary.hasBookBible).toBe(true)
    })

    it.each([
      {
        label: 'missing envelope createdAt',
        createdAt: undefined,
        expectError: /final bookBible draft createdAt.*non-empty ISO-8601/i,
      },
      {
        label: 'empty envelope createdAt',
        createdAt: '',
        expectError: /final bookBible draft createdAt.*non-empty ISO-8601/i,
      },
      {
        label: 'invalid envelope createdAt',
        createdAt: 't',
        expectError: /final bookBible draft createdAt.*canonical ISO-8601 UTC timestamp/i,
      },
    ] as const)(
      'cache-hit $label: strict fail-loud; no Pipeline refresh',
      async ({ createdAt, expectError }) => {
        const { bookManager } = await loadBookManager()
        const { bookBibleDraftStore } = await import('../sessions/bookbible-draft-store')
        const rootDir = await makeTempRoot()
        const resolved = path.resolve(rootDir)
        await writeBookJson(rootDir)
        testState.snapshotsByRoot.set(resolved, [])

        await bookManager.open(rootDir)
        const pipe = testState.pipelineInstances.at(-1)!
        const stateBefore = pipe.runtimeState()
        const chapterBefore = pipe.chapter()

        const bible = {
          storyFrame: 'x',
          volumeMap: 'x',
          roles: 'x',
          bookRules: 'x',
          pendingHooks: 'x',
        }
        bookBibleDraftStore.write(rootDir, {
          index: 1,
          architectOutput: bible,
          auditReport: null,
          status: 'manual-edit',
          createdAt: '2026-06-14T00:00:00.000Z',
          revisions: [
            {
              version: 1,
              label: '初稿',
              content: bible,
              createdAt: '2026-06-14T00:00:00.000Z',
              source: 'architect',
            },
          ],
          activeRevision: 1,
        })
        bookBibleDraftStore.markRevisionFinal(rootDir, 1, 1)
        const valid = bookBibleDraftStore.read(rootDir, 1)!
        const readSpy = vi.spyOn(bookBibleDraftStore, 'read').mockReturnValue({
          ...valid,
          ...(createdAt === undefined
            ? { createdAt: undefined as unknown as string }
            : { createdAt }),
        })

        testState.refreshOrder.length = 0
        pipe.refreshAfterBookDiskReload.mockClear()
        await expect(bookManager.open(rootDir)).rejects.toThrow(expectError)
        expect(pipe.refreshAfterBookDiskReload).not.toHaveBeenCalled()
        expect(pipe.runtimeState()).toBe(stateBefore)
        expect(pipe.chapter()).toBe(chapterBefore)
        expect(bookManager.getCurrent()?.summary.path).toBe(resolved)
        readSpy.mockRestore()
      },
    )

    it('cache-hit live soft-skip works when book.json is gone (no metadata IO)', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-live' }))
      const resolved = path.resolve(rootDir)

      await bookManager.open(rootDir)
      const pipe = testState.pipelineInstances.at(-1)
      bookManager.setRunBindingsProbe((id) => id === 'book-live')
      await rm(path.join(resolved, '.swarm', 'book.json'), { force: true })

      testState.refreshOrder.length = 0
      await bookManager.open(rootDir)
      expect(testState.refreshOrder).toEqual([])
      expect(bookManager.getCurrent()?.pipeline).toBe(pipe)
      expect(bookManager.getCurrent()?.summary.bookId).toBe('book-live')
    })

    it('cache-hit non-idle fails before book.json IO', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir)
      const resolved = path.resolve(rootDir)

      await bookManager.open(rootDir)
      const chapterBefore = testState.pipelineInstances.at(-1)!.chapter()
      const stateBefore = testState.pipelineInstances.at(-1)!.runtimeState()

      testState.pipelinePhaseOverride = 'writing'
      await rm(path.join(resolved, '.swarm', 'book.json'), { force: true })
      testState.refreshOrder.length = 0

      await expect(bookManager.open(rootDir)).rejects.toThrow(
        /idle\/completed\/failed|writing/i,
      )
      expect(testState.refreshOrder).toEqual([])
      expect(testState.pipelineInstances.at(-1)!.chapter()).toBe(chapterBefore)
      expect(testState.pipelineInstances.at(-1)!.runtimeState()).toBe(stateBefore)
      expect(bookManager.getCurrent()?.summary.path).toBe(resolved)
    })

    it('cache-hit strict draft failure leaves Pipeline state/chapter unchanged', async () => {
      const { bookManager } = await loadBookManager()
      const { bookBibleDraftStore } = await import('../sessions/bookbible-draft-store')
      const rootDir = await makeTempRoot()
      const resolved = path.resolve(rootDir)
      await writeBookJson(rootDir)
      testState.snapshotsByRoot.set(resolved, [])

      await bookManager.open(rootDir)
      const pipe = testState.pipelineInstances.at(-1)!
      const stateBefore = pipe.runtimeState()
      const chapterBefore = pipe.chapter()

      // Mark final index but leave draft unreadable → strict load throws after
      // store reload order starts; Pipeline refresh must not run.
      bookBibleDraftStore.write(rootDir, {
        index: 1,
        architectOutput: {
          storyFrame: 'x',
          volumeMap: 'x',
          roles: 'x',
          bookRules: 'x',
          pendingHooks: 'x',
        },
        auditReport: null,
        status: 'manual-edit',
        createdAt: '2026-06-14T00:00:00.000Z',
        revisions: [
          {
            version: 1,
            label: '初稿',
            content: {
              storyFrame: 'x',
              volumeMap: 'x',
              roles: 'x',
              bookRules: 'x',
              pendingHooks: 'x',
            },
            createdAt: '2026-06-14T00:00:00.000Z',
            source: 'architect',
          },
        ],
        activeRevision: 1,
      })
      bookBibleDraftStore.markRevisionFinal(rootDir, 1, 1)
      const readSpy = vi.spyOn(bookBibleDraftStore, 'read').mockReturnValue(null)

      testState.refreshOrder.length = 0
      pipe.refreshAfterBookDiskReload.mockClear()
      await expect(bookManager.open(rootDir)).rejects.toThrow(
        /final bookBible draft missing/i,
      )
      expect(pipe.refreshAfterBookDiskReload).not.toHaveBeenCalled()
      expect(pipe.runtimeState()).toBe(stateBefore)
      expect(pipe.chapter()).toBe(chapterBefore)
      expect(bookManager.getCurrent()?.summary.path).toBe(resolved)
      readSpy.mockRestore()
    })

    it.each([
      {
        label: 'corrupt JSON index',
        writeIndex: async (rootDir: string) => {
          const dir = path.join(rootDir, '.swarm', 'bookbible-drafts')
          await mkdir(dir, { recursive: true })
          await writeFile(path.join(dir, 'index.json'), '{not-json', 'utf-8')
        },
        expectError: /draft index unreadable|index JSON invalid/i,
      },
      {
        label: 'schema-shape index',
        writeIndex: async (rootDir: string) => {
          const dir = path.join(rootDir, '.swarm', 'bookbible-drafts')
          await mkdir(dir, { recursive: true })
          await writeFile(
            path.join(dir, 'index.json'),
            `${JSON.stringify({ drafts: 'nope', finalIndex: 1, nextIndex: 2 }, null, 2)}\n`,
            'utf-8',
          )
        },
        expectError: /draft index unreadable|index schema invalid|drafts must be an array/i,
      },
    ] as const)(
      'cache-hit $label: strict fail-loud; no Pipeline refresh/focus/evict',
      async ({ writeIndex, expectError }) => {
        const { bookManager } = await loadBookManager()
        const rootA = await makeTempRoot()
        const rootB = await makeTempRoot()
        await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
        await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))
        const resolvedA = path.resolve(rootA)
        const resolvedB = path.resolve(rootB)

        await bookManager.open(rootA)
        await bookManager.materializeBackground(rootB)
        const focusBefore = bookManager.getCurrent()?.summary.bookId
        const instanceA = bookManager.instanceForRoot(resolvedA)
        const instanceB = bookManager.instanceForRoot(resolvedB)
        const pipeB = testState.pipelineInstances.find(
          (p) => (p.options.snapshotStore as { rootDir?: string }).rootDir === resolvedB,
        )
        expect(pipeB).toBeDefined()
        const stateBefore = pipeB!.runtimeState()
        const chapterBefore = pipeB!.chapter()
        const unsubBefore = testState.busBridgeUnsubCount

        await writeIndex(resolvedB)
        testState.refreshOrder.length = 0
        pipeB!.refreshAfterBookDiskReload.mockClear()

        await expect(bookManager.open(rootB)).rejects.toThrow(expectError)

        expect(testState.refreshOrder[0]).toBe(`recoverAll:${resolvedB}`)
        expect(testState.refreshOrder).toContain(`snapshot.reloadFromDisk:${resolvedB}`)
        expect(testState.refreshOrder).not.toContain('pipeline.refreshAfterBookDiskReload')
        expect(pipeB!.refreshAfterBookDiskReload).not.toHaveBeenCalled()
        expect(pipeB!.runtimeState()).toBe(stateBefore)
        expect(pipeB!.chapter()).toBe(chapterBefore)
        expect(bookManager.getCurrent()?.summary.bookId).toBe(focusBefore)
        expect(bookManager.instanceForRoot(resolvedA)).toBe(instanceA)
        expect(bookManager.instanceForRoot(resolvedB)).toBe(instanceB)
        expect(testState.busBridgeUnsubCount).toBe(unsubBefore)
      },
    )
  })

  it('open owns one OutlineSnapshotStore and ChapterContentVersionStore and injects the seam into snapshots', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir)

    await bookManager.open(rootDir)

    const resolvedRoot = path.resolve(rootDir)
    const current = bookManager.getCurrent()
    const outlineStore = testState.outlineSnapshotStoresByRoot.get(resolvedRoot)
    const chapterSeam = testState.chapterContentVersionStoresByRoot.get(resolvedRoot)
    const snapshotStore = testState.pipelineInstances.at(-1)?.options.snapshotStore as { chapterSeam?: unknown } | undefined
    expect(outlineStore).toBeDefined()
    expect(chapterSeam).toBeDefined()
    expect(current?.outlineSnapshotStore).toBe(outlineStore)
    expect(current?.chapterContentVersionStore).toBe(chapterSeam)
    expect(snapshotStore?.chapterSeam).toBe(chapterSeam)
    expect(bookManager.getCurrent()?.outlineSnapshotStore).toBe(outlineStore)
    expect(bookManager.getCurrent()?.chapterContentVersionStore).toBe(chapterSeam)
  })

  it('open owns one EditProposalStore and returns the same instance via getCurrent()', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir)

    await bookManager.open(rootDir)

    const resolvedRoot = path.resolve(rootDir)
    const current = bookManager.getCurrent()
    const editProposalStore = testState.editProposalStoresByRoot.get(resolvedRoot)
    expect(editProposalStore).toBeDefined()
    expect(current?.editProposalStore).toBe(editProposalStore)
    expect(bookManager.getCurrent()?.editProposalStore).toBe(editProposalStore)
  })

  it('open owns one CodexProposalStore and returns the same instance via getCurrent()', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir)

    await bookManager.open(rootDir)

    const resolvedRoot = path.resolve(rootDir)
    const current = bookManager.getCurrent()
    const proposalStore = testState.codexProposalStoresByRoot.get(resolvedRoot)
    expect(proposalStore).toBeDefined()
    expect(current?.codexProposalStore).toBe(proposalStore)
    expect(bookManager.getCurrent()?.codexProposalStore).toBe(proposalStore)
  })

  it('attaches DecisionsLog after open and detaches it after replacement and close (P4-2 BC1)', async () => {
    const { bookManager } = await loadBookManager()
    const firstRoot = await makeTempRoot()
    const secondRoot = await makeTempRoot()
    const resolvedFirstRoot = path.resolve(firstRoot)
    const resolvedSecondRoot = path.resolve(secondRoot)
    await writeBookJson(firstRoot, makeBookJson({ bookId: 'book-1' }))
    await writeBookJson(secondRoot, makeBookJson({ bookId: 'book-2' }))

    await bookManager.open(firstRoot)

    const firstPipeline = testState.pipelineInstances.at(-1)
    const firstDecisionsLog = testState.decisionsLogInstances.at(-1)
    expect(firstDecisionsLog).toBeDefined()
    expect(firstDecisionsLog?.rootDir).toBe(resolvedFirstRoot)
    expect(firstDecisionsLog?.attach).toHaveBeenCalledTimes(1)
    expect(firstDecisionsLog?.attach).toHaveBeenCalledWith(
      firstPipeline?.options.bus,
    )
    expect(testState.setLogsTailRoot).toHaveBeenLastCalledWith(resolvedFirstRoot)

    await bookManager.open(secondRoot)

    const secondPipeline = testState.pipelineInstances.at(-1)
    const secondDecisionsLog = testState.decisionsLogInstances.at(-1)
    expect(firstDecisionsLog?.detach).toHaveBeenCalledTimes(1)
    expect(secondDecisionsLog).toBeDefined()
    expect(secondDecisionsLog).not.toBe(firstDecisionsLog)
    expect(secondDecisionsLog?.rootDir).toBe(resolvedSecondRoot)
    expect(secondDecisionsLog?.attach).toHaveBeenCalledTimes(1)
    expect(secondDecisionsLog?.attach).toHaveBeenCalledWith(
      secondPipeline?.options.bus,
    )
    expect(testState.setLogsTailRoot).toHaveBeenLastCalledWith(resolvedSecondRoot)

    bookManager.close()

    expect(secondDecisionsLog?.detach).toHaveBeenCalledTimes(1)
    expect(testState.setLogsTailRoot).toHaveBeenLastCalledWith(null)
  })

  it('bridges active book bus events into PipelineHost bus and detaches old bridges on switch/close', async () => {
    const { bookManager } = await loadBookManager()
    const firstRoot = await makeTempRoot()
    const secondRoot = await makeTempRoot()
    await writeBookJson(firstRoot, makeBookJson({ bookId: 'book-1' }))
    await writeBookJson(secondRoot, makeBookJson({ bookId: 'book-2' }))

    await bookManager.open(firstRoot)
    const firstBus = testState.pipelineInstances.at(-1)?.options.bus as {
      emit: (event: unknown) => void
      listenerCount: () => number
    }
    const llmEvent = { type: 'llm.call', eventId: 'llm-1' }
    firstBus.emit(llmEvent)
    expect(testState.hostBus.emit).toHaveBeenCalledWith(llmEvent)
    expect(firstBus.listenerCount()).toBe(1)

    await bookManager.open(secondRoot)
    const secondBus = testState.pipelineInstances.at(-1)?.options.bus as {
      emit: (event: unknown) => void
      listenerCount: () => number
    }
    const degradationEvent = { type: 'degradation', eventId: 'deg-1' }
    firstBus.emit({ type: 'llm.call', eventId: 'old-llm' })
    secondBus.emit(degradationEvent)

    expect(firstBus.listenerCount()).toBe(0)
    expect(secondBus.listenerCount()).toBe(1)
    expect(testState.hostBus.emit).not.toHaveBeenCalledWith({
      type: 'llm.call',
      eventId: 'old-llm',
    })
    expect(testState.hostBus.emit).toHaveBeenCalledWith(degradationEvent)

    bookManager.close()
    secondBus.emit({ type: 'degradation', eventId: 'after-close' })
    expect(secondBus.listenerCount()).toBe(0)
    expect(testState.hostBus.emit).not.toHaveBeenCalledWith({
      type: 'degradation',
      eventId: 'after-close',
    })
  })

  // SP-K T2 behavior flip (boss 2026-07-03): book switching is free while a
  // run executes — the run-in-flight lock only blocks starting a SECOND
  // pipeline (enforced at the begin/resume/retry/takeover launch sites, not
  // here). open()/create() no longer throw RunInFlightError.
  it('open and create succeed while a run is in flight (SP-K T2: free switching)', async () => {
    const { bookManager } = await loadBookManager()
    const existingRoot = await makeTempRoot()
    const newRoot = await makeTempRoot()
    await writeBookJson(existingRoot)

    bookManager.markRunInFlight(true)

    await expect(bookManager.open(existingRoot)).resolves.toMatchObject({
      bookId: 'book-1',
    })
    await expect(
      bookManager.create(makeCreateInput(newRoot)),
    ).resolves.toBeDefined()
    // The lock itself is untouched by switching: still one executing run.
    expect(bookManager.isRunInFlight()).toBe(true)
  })

  it('close drops the pipeline (only once no run is executing — SP-K T2 guard)', async () => {
    const { bookManager, RunInFlightError } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir)

    await bookManager.open(rootDir)
    expect(bookManager.getCurrent()).not.toBeNull()

    bookManager.markRunInFlight(true)
    expect(() => bookManager.close()).toThrow(RunInFlightError)

    bookManager.markRunInFlight(false)
    bookManager.close()
    expect(bookManager.getCurrent()).toBeNull()
    expect(bookManager.isRunInFlight()).toBe(false)
  })

  it('rejects paths containing ..', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    const unsafePath = `${rootDir}${path.sep}..${path.sep}other-book`

    await expect(bookManager.open(unsafePath)).rejects.toThrow(
      'BookManager: path must not contain ..',
    )
    await expect(bookManager.create(makeCreateInput(unsafePath))).rejects.toThrow(
      'BookManager: path must not contain ..',
    )
  })

  // P3-2-1.5 BC8: regression guard. Before this fix, BookSummary was built
  // once at open() time and cached in `this.current.summary`; subsequent
  // getCurrent() calls returned the cached object verbatim. useBook's
  // event subscriptions (run-completed, chapter-saved, bookbible-final-set)
  // therefore fired but observed no new data, so BeginChapterButton +
  // CanvasUtilityBar stuck on the open-time chapter count even after the
  // user completed chapters. The fix restructures `current` to keep refs
  // (metadata + pipeline + snapshotStore + rootDir + lastOpenedAt) and
  // rebuilds summary on every getCurrent() call. This test mutates the
  // mock pipeline + snapshotStore between two getCurrent() calls and
  // expects the second to reflect the mutation.
  it('getCurrent rebuilds summary so dynamic fields track live state (BC8 hotfix)', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    const resolvedRoot = path.resolve(rootDir)
    await writeBookJson(rootDir)
    await bookManager.open(rootDir)

    const initial = bookManager.getCurrent()?.summary
    expect(initial?.currentChapter).toBeNull()
    expect(initial?.totalChapters).toBe(0)
    expect(initial?.hasBookBible).toBe(false)

    // Simulate state advancement via the real refresh seam (not options alias).
    const pipeline = testState.pipelineInstances.at(-1)
    expect(pipeline).toBeDefined()
    pipeline!.refreshAfterBookDiskReload({
      truth: {
        worldClock: { currentChapter: 4 },
        bookBible: { storyFrame: 'a story', roles: 'cast' },
        summaries: [],
      },
      chapter: 4,
    })
    testState.snapshotsByRoot.set(resolvedRoot, [
      { chapter: 1, text: '正文一', truth: emptyRuntimeState() },
      { chapter: 2, text: '正文二', truth: emptyRuntimeState() },
    ])

    const refreshed = bookManager.getCurrent()?.summary
    expect(refreshed?.currentChapter).toBe(2)
    expect(refreshed?.totalChapters).toBe(2)
    expect(refreshed?.hasBookBible).toBe(true)
  })

  it('derives currentChapter from max saved snapshot chapter, not the pipeline clock', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    const resolvedRoot = path.resolve(rootDir)
    await writeBookJson(rootDir)
    await bookManager.open(rootDir)

    const pipeline = testState.pipelineInstances.at(-1)
    expect(pipeline).toBeDefined()
    ;(pipeline!.options as { initialChapter?: number }).initialChapter = 2
    testState.snapshotsByRoot.set(resolvedRoot, [
      { chapter: 1, text: '正文一', truth: emptyRuntimeState() },
    ])

    const summary = bookManager.getCurrent()?.summary
    expect(summary?.currentChapter).toBe(1)
  })

  it('excludes truth-only ghost snapshots (empty text) from currentChapter', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    const resolvedRoot = path.resolve(rootDir)
    await writeBookJson(rootDir)
    await bookManager.open(rootDir)

    const pipeline = testState.pipelineInstances.at(-1)
    expect(pipeline).toBeDefined()
    ;(pipeline!.options as { initialChapter?: number }).initialChapter = 4
    // Chapters 1-3 are completed (authored text); chapter 4 is a staged,
    // truth-only ghost snapshot (empty text) left by persistRuntimeState for
    // an in-progress chapter that was never approved.
    testState.snapshotsByRoot.set(resolvedRoot, [
      { chapter: 1, text: '正文一', truth: emptyRuntimeState() },
      { chapter: 2, text: '正文二', truth: emptyRuntimeState() },
      { chapter: 3, text: '正文三', truth: emptyRuntimeState() },
      { chapter: 4, text: '', truth: emptyRuntimeState() },
    ])

    const summary = bookManager.getCurrent()?.summary
    expect(summary?.currentChapter).toBe(3)
    expect(summary?.totalChapters).toBe(3)
  })

  it('sets currentChapter to null when no chapter snapshot has been saved', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir)
    await bookManager.open(rootDir)

    const pipeline = testState.pipelineInstances.at(-1)
    expect(pipeline).toBeDefined()
    ;(pipeline!.options as { initialChapter?: number }).initialChapter = 2

    const summary = bookManager.getCurrent()?.summary
    expect(summary?.currentChapter).toBeNull()
  })

  it('takes the max saved snapshot chapter even when saved chapters have gaps', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    const resolvedRoot = path.resolve(rootDir)
    await writeBookJson(rootDir)
    await bookManager.open(rootDir)

    const pipeline = testState.pipelineInstances.at(-1)
    expect(pipeline).toBeDefined()
    ;(pipeline!.options as { initialChapter?: number }).initialChapter = 5
    testState.snapshotsByRoot.set(resolvedRoot, [
      { chapter: 1, text: '正文一', truth: emptyRuntimeState() },
      { chapter: 3, text: '正文三', truth: emptyRuntimeState() },
    ])

    const summary = bookManager.getCurrent()?.summary
    expect(summary?.currentChapter).toBe(3)
  })

  it('hydrates drifted final BookBible into Pipeline initialState via hydrateRuntimeState', async () => {
    const { bookManager } = await loadBookManager()
    const { bookBibleDraftStore } = await import('../sessions/bookbible-draft-store')
    const rootDir = await makeTempRoot()
    const resolvedRoot = path.resolve(rootDir)
    await writeBookJson(rootDir)
    const oldBible = {
      storyFrame: 'old frame',
      volumeMap: 'old map',
      roles: 'old roles',
      bookRules: 'old rules',
      pendingHooks: 'old hooks',
    }
    const liveBible = {
      storyFrame: 'live frame',
      volumeMap: 'live map',
      roles: 'live roles',
      bookRules: 'live rules',
      pendingHooks: 'live hooks',
    }
    bookBibleDraftStore.write(rootDir, {
      index: 1,
      architectOutput: liveBible,
      auditReport: null,
      status: 'manual-edit',
      createdAt: '2026-06-14T00:00:00.000Z',
      revisions: [
        { version: 1, label: '初稿', content: oldBible, createdAt: '2026-06-14T00:00:00.000Z', source: 'architect' },
        { version: 2, label: '实时编辑', content: liveBible, createdAt: '2026-06-14T00:01:00.000Z', source: 'user-live-edit', baseRevision: 1 },
      ],
      activeRevision: 2,
    })
    bookBibleDraftStore.markRevisionFinal(rootDir, 1, 1)
    testState.snapshotsByRoot.set(resolvedRoot, [{
      chapter: 1,
      truth: {
        worldClock: { currentChapter: 1 },
        bookBible: {
          storyFrame: oldBible.storyFrame,
          volumeMap: oldBible.volumeMap,
          roles: oldBible.roles,
          bookRules: oldBible.bookRules,
          rawPendingHooks: oldBible.pendingHooks,
        },
        summaries: [],
      },
    }])

    await bookManager.open(rootDir)

    const hydrate = testState.hydrateCalls.at(-1)
    expect(hydrate?.bookBibleDraft?.storyFrame).toBe('live frame')
    expect(hydrate?.bookBibleCreatedAt).toBe('2026-06-14T00:00:00.000Z')
    const pipeline = testState.pipelineInstances.at(-1)
    expect(pipeline?.options.initialState?.bookBible?.storyFrame).toBe('live frame')
    expect(pipeline?.applyLiveBibleEdit).not.toHaveBeenCalled()
    expect(pipeline?.applyBookBibleDraftTransaction).not.toHaveBeenCalled()
  })

  it('skips draft synthesis when snapshot BookBible already matches final draft', async () => {
    const { bookManager } = await loadBookManager()
    const { bookBibleDraftStore } = await import('../sessions/bookbible-draft-store')
    const rootDir = await makeTempRoot()
    const resolvedRoot = path.resolve(rootDir)
    await writeBookJson(rootDir)
    const liveBible = {
      storyFrame: 'live frame',
      volumeMap: 'live map',
      roles: 'live roles',
      bookRules: 'live rules',
      pendingHooks: 'live hooks',
    }
    bookBibleDraftStore.write(rootDir, {
      index: 1,
      architectOutput: liveBible,
      auditReport: null,
      status: 'manual-edit',
      createdAt: '2026-06-14T00:00:00.000Z',
      revisions: [
        { version: 1, label: '初稿', content: liveBible, createdAt: '2026-06-14T00:00:00.000Z', source: 'architect' },
      ],
      activeRevision: 1,
    })
    bookBibleDraftStore.markRevisionFinal(rootDir, 1, 1)
    testState.snapshotsByRoot.set(resolvedRoot, [{
      chapter: 1,
      truth: {
        worldClock: { currentChapter: 1 },
        bookBible: {
          storyFrame: liveBible.storyFrame,
          volumeMap: liveBible.volumeMap,
          roles: liveBible.roles,
          bookRules: liveBible.bookRules,
          rawPendingHooks: liveBible.pendingHooks,
        },
        summaries: [],
      },
    }])

    await bookManager.open(rootDir)

    const pipeline = testState.pipelineInstances.at(-1)
    expect(pipeline?.options.initialState?.bookBible?.storyFrame).toBe('live frame')
    expect(pipeline?.applyLiveBibleEdit).not.toHaveBeenCalled()
    expect(pipeline?.applyBookBibleDraftTransaction).not.toHaveBeenCalled()
    // hydrate still receives draft (strict final load); synthesis is pure helper's job
    expect(testState.hydrateCalls.at(-1)?.bookBibleDraft?.storyFrame).toBe('live frame')
  })

  // P4-1 T3: BookManager.open still requires an enabled provider/runtime, but
  // Router defaults come from persisted routing config, not the first enabled
  // provider. Otherwise unconfigured agents (foundation-reviewer, etc.) route
  // to a non-routing default and ignore the user's Routing page default.
  it('uses persisted routing defaults for unconfigured agents on open', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir)
    const profile = makeProfile({
      id: 'p1',
      label: 'P1',
      baseURL: 'https://p1.example/v1',
      apiKey: 'k',
      models: [
        { slug: 'disabled-model', name: 'Disabled', enabled: false, capabilities: [] },
        { slug: 'chosen-model', name: 'Chosen', enabled: true, capabilities: [] },
      ],
      temperature: 0.8,
    })
    const chosenModel = profile.models[1]
    expect(chosenModel).toBeDefined()
    testState.activeProfile = null
    testState.defaultLLM = { provider: profile, model: chosenModel! }
    testState.routingConfig = {
      schemaVersion: 2,
      agents: {},
      defaults: {
        provider: 'routing-provider',
        model: 'routing-default-model',
        temperature: 0.3,
        maxTokens: 8192,
      },
      allowStyleClassMixing: false,
    }

    const summary = await bookManager.open(rootDir)

    expect(summary).toBeDefined()
    const pipeline = testState.pipelineInstances.at(-1)
    expect(pipeline).toBeDefined()
    const router = pipeline!.options.router as {
      config: {
        defaults: {
          provider: string
          model: string
          temperature: number
        }
      }
    }
    expect(router.config.defaults).toEqual({
      provider: 'routing-provider',
      model: 'routing-default-model',
      temperature: 0.3,
      maxTokens: 8192,
    })
    expect(testState.buildAgentRuntime).toHaveBeenLastCalledWith(
      pipeline?.options.bus,
    )
  })

  it('marks orphaned generating BookBible sidecars stalled on open', async () => {
    const { bookManager } = await loadBookManager()
    const { bookBibleDraftStore } = await import('../sessions/bookbible-draft-store')
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir)
    testState.defaultLLM = {
      provider: makeProfile({ id: 'p1', label: 'P1', apiKey: 'k' }),
      model: { slug: 'chosen-model', name: 'Chosen', enabled: true, capabilities: [] },
    }
    bookBibleDraftStore.write(rootDir, {
      index: 1,
      architectOutput: {
        storyFrame: 'frame',
        volumeMap: 'map',
        roles: 'roles',
        bookRules: 'rules',
        pendingHooks: 'hooks',
      },
      auditReport: null,
      status: 'generating',
      createdAt: '2026-06-14T00:00:00.000Z',
    })
    bookBibleDraftStore.createProgress(rootDir, 1, 'run-orphaned')

    await bookManager.open(rootDir)

    expect(bookBibleDraftStore.read(rootDir, 1)?.stalled).toBe(true)
  })

  it('hot-reloads the router when ProviderStore.routing changes', async () => {
    const { bookManager } = await loadBookManager()
    const { providerStore } = await import('../providers/provider-store')
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir)
    await bookManager.open(rootDir)

    const initialCfg = (bookManager.getCurrent()!.pipeline as any).router.config
    expect(initialCfg.schemaVersion).toBe(2)

    const newCfg = {
      schemaVersion: 2,
      defaults: initialCfg.defaults,
      agents: {
        writer: { models: [{ id: 'writer-p', provider: 'anthropic', model: 'claude-opus-4', primary: true, tags: [], temperature: 0.8 }] },
      },
      allowStyleClassMixing: false,
    }
    providerStore.setRoutingConfig(newCfg as any)

    // Allow microtask flush:
    await Promise.resolve()

    const after = (bookManager.getCurrent()!.pipeline as any).router.config
    expect(after.agents.writer.models).toHaveLength(1)
    expect(after.agents.writer.models[0].model).toBe('claude-opus-4')
  })

  it('seeds the router from persisted routing config on open (per-agent muses + class-mixing)', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir)

    testState.routingConfig = {
      schemaVersion: 2,
      agents: {
        writer: {
          models: [
            { id: 'w1', provider: 'anthropic', model: 'claude-opus-4', primary: true, tags: [] },
          ],
        },
      },
      defaults: { provider: 'provider-1', model: 'test-model', temperature: 0.7 },
      allowStyleClassMixing: true,
    }

    await bookManager.open(rootDir)

    const cfg = (bookManager.getCurrent()!.pipeline as any).router.config
    // Per-agent muse-card config must apply on the FIRST run after open,
    // not only after an in-session routing edit (the onRoutingChanged path).
    expect(cfg.agents).toHaveProperty('writer')
    expect(cfg.agents.writer.models[0].model).toBe('claude-opus-4')
    expect(cfg.allowStyleClassMixing).toBe(true)
    // defaults come from persisted routing config, so unconfigured agents
    // inherit the same default the Routing page shows.
    expect(cfg.defaults).toMatchObject({ provider: 'provider-1', model: 'test-model' })
  })

  describe('SP-K T1: BookInstance cache (behavior-preserving)', () => {
    it('open() the same book twice reuses the same pipeline instance', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir)

      await bookManager.open(rootDir)
      const first = bookManager.getCurrent()?.pipeline
      await bookManager.open(rootDir)
      const second = bookManager.getCurrent()?.pipeline

      expect(second).toBe(first)
      expect(testState.pipelineInstances).toHaveLength(1)
    })

    it('open(B) after open(A) evicts A: decisions log + bus bridge detached (parity with today)', async () => {
      const { bookManager } = await loadBookManager()
      const rootA = await makeTempRoot()
      const rootB = await makeTempRoot()
      await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
      await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))

      await bookManager.open(rootA)
      const busA = testState.pipelineInstances[0]!.options.bus as {
        emit(event: unknown): void
      }
      await bookManager.open(rootB)

      expect(testState.decisionsLogInstances[0]!.detach).toHaveBeenCalled()
      testState.hostBus.emit.mockClear()
      busA.emit({ kind: 'probe' })
      expect(testState.hostBus.emit).not.toHaveBeenCalled()
    })

    it('re-open after switching away constructs a fresh instance (T1 parity: evict-on-switch)', async () => {
      const { bookManager } = await loadBookManager()
      const rootA = await makeTempRoot()
      const rootB = await makeTempRoot()
      await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
      await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))

      await bookManager.open(rootA)
      await bookManager.open(rootB)
      await bookManager.open(rootA)

      expect(testState.pipelineInstances).toHaveLength(3)
      expect(bookManager.getCurrent()?.pipeline).toBe(testState.pipelineInstances[2])
    })

    it('run in flight with bindings: open(B) succeeds, book A instance survives with live bridge (SP-K T2)', async () => {
      const { bookManager } = await loadBookManager()
      const rootA = await makeTempRoot()
      const rootB = await makeTempRoot()
      await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
      await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))

      await bookManager.open(rootA)
      bookManager.setRunBindingsProbe((bookId) => bookId === 'book-a')
      bookManager.markRunInFlight(true)

      await bookManager.open(rootB) // must NOT throw RunInFlightError

      // A's lifecycle handles stay attached: bridge forwards, log not detached.
      expect(testState.decisionsLogInstances[0]!.detach).not.toHaveBeenCalled()
      const busA = testState.pipelineInstances[0]!.options.bus as {
        emit(event: unknown): void
      }
      testState.hostBus.emit.mockClear()
      busA.emit({ kind: 'probe' })
      expect(testState.hostBus.emit).toHaveBeenCalledTimes(1)

      // Lock semantics unchanged: still one executing run process-wide.
      expect(bookManager.isRunInFlight()).toBe(true)

      // Switch back mid-run: same pipeline instance, no double-construct.
      const pipelineA = testState.pipelineInstances[0]
      await bookManager.open(rootA)
      expect(bookManager.getCurrent()?.pipeline).toBe(pipelineA)
      expect(testState.pipelineInstances).toHaveLength(2) // A + B only
    })

    it('switch away from a book with no bindings still evicts (SP-K T2)', async () => {
      const { bookManager } = await loadBookManager()
      const rootA = await makeTempRoot()
      const rootB = await makeTempRoot()
      await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
      await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))

      await bookManager.open(rootA)
      bookManager.setRunBindingsProbe(() => false)
      await bookManager.open(rootB)

      expect(testState.decisionsLogInstances[0]!.detach).toHaveBeenCalled()
      expect(bookManager.instanceForRoot(rootA)).toBeNull()
    })

    it('close() throws RunInFlightError while a run is executing (SP-K T2 new guard)', async () => {
      const { bookManager, RunInFlightError } = await loadBookManager()
      const rootA = await makeTempRoot()
      await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))

      await bookManager.open(rootA)
      bookManager.markRunInFlight(true)
      expect(() => bookManager.close()).toThrow(RunInFlightError)
      // Book still open and functional after the rejected close.
      expect(bookManager.getCurrent()?.summary.bookId).toBe('book-a')

      bookManager.markRunInFlight(false)
      bookManager.close()
      expect(bookManager.getCurrent()).toBeNull()
    })

    it('releaseIfUnbound evicts an unbound background instance; never the current book (SP-K T3)', async () => {
      const { bookManager } = await loadBookManager()
      const rootA = await makeTempRoot()
      const rootB = await makeTempRoot()
      await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
      await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))

      // A retained across switch (has bindings), then its run ends.
      let bound = true
      bookManager.setRunBindingsProbe((bookId) => bookId === 'book-a' && bound)
      await bookManager.open(rootA)
      await bookManager.open(rootB)
      expect(bookManager.instanceForRoot(rootA)).not.toBeNull()

      // Still bound → no-op.
      bookManager.releaseIfUnbound('book-a')
      expect(bookManager.instanceForRoot(rootA)).not.toBeNull()

      // Terminal unbind happened → background instance evicted, bridge detached.
      bound = false
      bookManager.releaseIfUnbound('book-a')
      expect(bookManager.instanceForRoot(rootA)).toBeNull()
      expect(testState.decisionsLogInstances[0]!.detach).toHaveBeenCalled()

      // Current book is never evicted even when unbound.
      bookManager.releaseIfUnbound('book-b')
      expect(bookManager.getCurrent()?.summary.bookId).toBe('book-b')
      expect(bookManager.instanceForRoot(rootB)).not.toBeNull()
    })

    it('instanceForRoot / instanceForBookId expose the live instance; null once evicted or closed', async () => {
      const { bookManager } = await loadBookManager()
      const rootA = await makeTempRoot()
      const rootB = await makeTempRoot()
      await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
      await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))

      await bookManager.open(rootA)
      expect(bookManager.instanceForRoot(rootA)?.pipeline).toBe(
        bookManager.getCurrent()?.pipeline,
      )
      expect(bookManager.instanceForBookId('book-a')?.rootDir).toBe(rootA)
      expect(bookManager.instanceForRoot(rootB)).toBeNull()

      await bookManager.open(rootB)
      expect(bookManager.instanceForRoot(rootA)).toBeNull() // T1 parity: evicted on switch
      expect(bookManager.instanceForBookId('book-b')?.rootDir).toBe(rootB)

      bookManager.close()
      expect(bookManager.instanceForRoot(rootB)).toBeNull()
    })
  })

  describe('RETIRE-a hydrate + ensure + host readiness', () => {
    it('cold open: ensure uses retained coordinator; registers complete readiness; wires generationReadinessGuard', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-cold', foundationVersion: 2 }))
      const resolved = path.resolve(rootDir)

      testState.globalOrder.length = 0
      await bookManager.open(rootDir)

      expect(testState.ensureCalls).toHaveLength(1)
      const ensure = testState.ensureCalls[0]!
      expect(ensure.bookRoot).toBe(resolved)
      expect(ensure.bookId).toBe('book-cold')
      expect(ensure.foundationVersion).toBe(2)
      expect(ensure.coordinator).toBe(testState.coordinators[0])
      expect(ensure.codexStore).toBe(testState.codexStoresByRoot.get(resolved))
      expect(ensure.now).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      expect(testState.hydrateCalls.at(-1)?.context).toBe('BookManager.constructInstance')

      // Unified timeline — set readiness BEFORE buildAgentRuntime / Pipeline.
      const order = testState.globalOrder
      const hydrateIdx = order.indexOf('hydrateRuntimeState')
      const ensureIdx = order.indexOf('ensureLegacyCodexMigration')
      const setIdx = order.indexOf('setBookGenerationReadiness:book-cold:complete')
      const runtimeIdx = order.indexOf('buildAgentRuntime')
      const pipeIdx = order.indexOf('Pipeline')
      expect(hydrateIdx).toBeGreaterThanOrEqual(0)
      expect(ensureIdx).toBeGreaterThan(hydrateIdx)
      expect(setIdx).toBeGreaterThan(ensureIdx)
      expect(runtimeIdx).toBeGreaterThan(setIdx)
      expect(pipeIdx).toBeGreaterThan(runtimeIdx)

      expect(testState.readinessByBookId.get('book-cold')).toEqual({ status: 'complete' })
      const pipe = testState.pipelineInstances.at(-1)!
      // Same hydrated object identity → ensure.state + Pipeline initialState.
      expect(testState.lastHydratedTruth).not.toBeNull()
      expect(ensure.state).toBe(testState.lastHydratedTruth)
      expect(pipe.options.initialState).toBe(testState.lastHydratedTruth)
      expect(ensure.state).toBe(pipe.options.initialState)
      // Formal canary wires a factory (not a prebuilt dependencies object).
      // LEGACY/SHADOW leave the option absent.
      if (pipe.options.runArchiveRootDir !== undefined) {
        expect(pipe.options.runArchiveRootDir).toBe(path.resolve(rootDir))
        expect(pipe.runArchiveStore?.rootDir).toBe(path.resolve(rootDir))
      }
      expect(typeof pipe.options.generationReadinessGuard).toBe('function')
      expect(() => pipe.options.generationReadinessGuard!()).not.toThrow()
      expect(testState.assertBookGenerationReady).toHaveBeenCalledWith('book-cold')
    })

    it('cold open needs_input: still builds book but readiness is blocked from ensure blockers', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-needs' }))
      testState.ensureReady = false
      testState.ensureOutcome = 'needs_input'
      testState.ensureBlockers = [{ code: 'needs_user', message: 'pick dual-case' }]

      await bookManager.open(rootDir)

      expect(bookManager.getCurrent()?.summary.bookId).toBe('book-needs')
      expect(testState.readinessByBookId.get('book-needs')).toEqual({
        status: 'blocked',
        blockers: [{ code: 'needs_user', message: 'pick dual-case' }],
      })
      const pipe = testState.pipelineInstances.at(-1)!
      expect(() => pipe.options.generationReadinessGuard!()).toThrow(/generation_blocked/)
    })

    it('cold construct failure after readiness registration clears host readiness', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-fail' }))
      testState.buildAgentRuntime.mockImplementationOnce(() => {
        throw new Error('runtime boom')
      })

      await expect(bookManager.open(rootDir)).rejects.toThrow(/runtime boom/)
      expect(testState.readinessByBookId.has('book-fail')).toBe(false)
      expect(testState.clearBookGenerationReadiness).toHaveBeenCalledWith('book-fail')
      expect(bookManager.instanceForRoot(rootDir)).toBeNull()
    })

    it('cache-hit open sets migration_pending before recover; threads fresh foundationVersion', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-1', foundationVersion: 1 }))
      const resolved = path.resolve(rootDir)
      await bookManager.open(rootDir)

      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-1', foundationVersion: 2 }))
      testState.readinessOrder.length = 0
      testState.ensureCalls.length = 0
      testState.refreshOrder.length = 0
      testState.globalOrder.length = 0
      testState.lastHydratedTruth = null
      testState.lastRefreshTruth = null

      await bookManager.open(rootDir)

      // Unified timeline — migration_pending set BEFORE recoverAll.
      const order = testState.globalOrder
      const pendingIdx = order.indexOf(
        'setBookGenerationReadiness:book-1:blocked:migration_pending',
      )
      const recoverIdx = order.indexOf(`recoverAll:${resolved}`)
      expect(pendingIdx).toBeGreaterThanOrEqual(0)
      expect(recoverIdx).toBeGreaterThan(pendingIdx)

      expect(testState.ensureCalls.at(-1)?.foundationVersion).toBe(2)
      expect(testState.ensureCalls.at(-1)?.coordinator).toBe(testState.coordinators[0])
      expect(testState.readinessByBookId.get('book-1')).toEqual({ status: 'complete' })
      expect(
        testState.readinessOrder.some(
          (e) => e.op === 'update' && e.bookId === 'book-1' && e.readiness?.status === 'complete',
        ),
      ).toBe(true)

      // Same effective object identity → ensure.state + refresh.truth.
      const ensure = testState.ensureCalls.at(-1)!
      expect(testState.lastHydratedTruth).not.toBeNull()
      expect(ensure.state).toBe(testState.lastHydratedTruth)
      expect(testState.lastRefreshTruth).toBe(testState.lastHydratedTruth)
      expect(ensure.state).toBe(testState.lastRefreshTruth)
    })

    it('cache-hit materializeBackground ensure uses retained metadata foundationVersion', async () => {
      const { bookManager } = await loadBookManager()
      const rootA = await makeTempRoot()
      const rootB = await makeTempRoot()
      await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
      await writeBookJson(rootB, makeBookJson({ bookId: 'book-b', foundationVersion: 2 }))
      await bookManager.open(rootA)
      await bookManager.materializeBackground(rootB)

      testState.ensureCalls.length = 0
      testState.readinessOrder.length = 0
      await bookManager.materializeBackground(rootB)

      expect(testState.ensureCalls.at(-1)?.bookId).toBe('book-b')
      expect(testState.ensureCalls.at(-1)?.foundationVersion).toBe(2)
      expect(
        testState.readinessOrder.some(
          (e) =>
            e.op === 'set'
            && e.bookId === 'book-b'
            && e.readiness?.blockers?.[0]?.code === 'migration_pending',
        ),
      ).toBe(true)
    })

    it('cache-hit materializeBackground probes bindings once; does not leave migration_pending if probe would flip', async () => {
      const { bookManager } = await loadBookManager()
      const rootA = await makeTempRoot()
      const rootB = await makeTempRoot()
      await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
      await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))
      const resolvedB = path.resolve(rootB)

      await bookManager.open(rootA)
      await bookManager.materializeBackground(rootB)

      let probeCalls = 0
      bookManager.setRunBindingsProbe((bookId) => {
        if (bookId !== 'book-b') return false
        probeCalls += 1
        // First call: idle (allow refresh). A second call would flip to live —
        // pre-fix helper would soft-return and leave migration_pending.
        return probeCalls > 1
      })

      testState.refreshOrder.length = 0
      testState.ensureCalls.length = 0
      testState.readinessOrder.length = 0
      await bookManager.materializeBackground(rootB)

      expect(probeCalls).toBe(1)
      expect(testState.refreshOrder).toEqual([
        `recoverAll:${resolvedB}`,
        `snapshot.reloadFromDisk:${resolvedB}`,
        `codex.reloadFromDisk:${resolvedB}`,
        `proposal.reloadFromDisk:${resolvedB}`,
        'hydrateRuntimeState',
        'ensureLegacyCodexMigration',
        'pipeline.refreshAfterBookDiskReload',
      ])
      expect(testState.ensureCalls).toHaveLength(1)
      expect(testState.readinessByBookId.get('book-b')).toEqual({ status: 'complete' })
    })

    it('cache-hit ensure failure leaves migration_pending and does not refresh Pipeline', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir)
      const resolved = path.resolve(rootDir)
      await bookManager.open(rootDir)
      const pipe = testState.pipelineInstances.at(-1)!
      const stateBefore = pipe.runtimeState()
      pipe.refreshAfterBookDiskReload.mockClear()

      testState.ensureThrowMessage = 'ensure boom'
      testState.readinessOrder.length = 0
      await expect(bookManager.open(rootDir)).rejects.toThrow(/ensure boom/)

      expect(pipe.refreshAfterBookDiskReload).not.toHaveBeenCalled()
      expect(pipe.runtimeState()).toBe(stateBefore)
      expect(testState.readinessByBookId.get('book-1')).toEqual({
        status: 'blocked',
        blockers: [
          {
            code: 'migration_pending',
            message: 'Legacy Codex migration ensure is pending',
          },
        ],
      })
      expect(testState.refreshOrder).toContain(`recoverAll:${resolved}`)
      expect(testState.refreshOrder).not.toContain('pipeline.refreshAfterBookDiskReload')
    })

    it('cache-hit open rejects fresh bookId mismatch before reload/ensure', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-1' }))
      const resolved = path.resolve(rootDir)
      await bookManager.open(rootDir)
      const pipe = testState.pipelineInstances.at(-1)!
      pipe.refreshAfterBookDiskReload.mockClear()
      testState.ensureCalls.length = 0

      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-other' }))
      testState.refreshOrder.length = 0
      await expect(bookManager.open(rootDir)).rejects.toThrow(/bookId identity mismatch/)

      expect(pipe.refreshAfterBookDiskReload).not.toHaveBeenCalled()
      expect(testState.ensureCalls).toHaveLength(0)
      expect(testState.refreshOrder.some((s) => s.includes('snapshot.reload'))).toBe(false)
      expect(bookManager.instanceForRoot(resolved)).not.toBeNull()
      expect(testState.readinessByBookId.get('book-1')?.status).toBe('blocked')
    })

    it('live soft-skip does not mutate readiness', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-live' }))
      bookManager.setRunBindingsProbe((id) => id === 'book-live')
      await bookManager.open(rootDir)
      expect(testState.readinessByBookId.get('book-live')?.status).toBe('complete')

      testState.readinessOrder.length = 0
      testState.refreshOrder.length = 0
      await bookManager.open(rootDir)

      expect(testState.refreshOrder).toEqual([])
      expect(testState.readinessOrder).toEqual([])
      expect(testState.readinessByBookId.get('book-live')).toEqual({ status: 'complete' })
    })

    it('cache success maps readyForGeneration false → blocked; true → complete', async () => {
      const { bookManager } = await loadBookManager()
      const rootDir = await makeTempRoot()
      await writeBookJson(rootDir, makeBookJson({ bookId: 'book-map' }))
      await bookManager.open(rootDir)

      testState.ensureReady = false
      testState.ensureBlockers = [{ code: 'codex_block', message: 'blocked entry' }]
      await bookManager.open(rootDir)
      expect(testState.readinessByBookId.get('book-map')).toEqual({
        status: 'blocked',
        blockers: [{ code: 'codex_block', message: 'blocked entry' }],
      })

      testState.ensureReady = true
      testState.ensureBlockers = []
      await bookManager.open(rootDir)
      expect(testState.readinessByBookId.get('book-map')).toEqual({ status: 'complete' })
    })

    it('evictInstance / close clears host readiness', async () => {
      const { bookManager } = await loadBookManager()
      const rootA = await makeTempRoot()
      const rootB = await makeTempRoot()
      await writeBookJson(rootA, makeBookJson({ bookId: 'book-a' }))
      await writeBookJson(rootB, makeBookJson({ bookId: 'book-b' }))
      await bookManager.open(rootA)
      expect(testState.readinessByBookId.has('book-a')).toBe(true)

      await bookManager.open(rootB)
      expect(testState.readinessByBookId.has('book-a')).toBe(false)
      expect(testState.clearBookGenerationReadiness).toHaveBeenCalledWith('book-a')
      expect(testState.readinessByBookId.has('book-b')).toBe(true)

      bookManager.close()
      expect(testState.readinessByBookId.has('book-b')).toBe(false)
      expect(testState.clearBookGenerationReadiness).toHaveBeenCalledWith('book-b')
    })
  })
})
