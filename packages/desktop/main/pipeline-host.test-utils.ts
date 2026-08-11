import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  AgentRegistry,
  CodexStore,
  EventBus,
  FileSystemArchiveStore,
  FileSystemSnapshotStore,
  Pipeline,
  Router,
  type AgentHandler,
  MockAgentRuntime,
  type AgentRuntimeRequest,
  type AgentRuntimeResult,
} from '@muses/writing-core'
import {
  emptyRuntimeState,
  type ChapterSummary,
  type MusesEvent,
  type PipelinePhase,
  type RuntimeState,
} from '@muses/writing-contracts'
import {
  ArchitectAgent,
  AuditorAgent,
  ComposerAgent,
  ConsolidatorAgent,
  ContinuityAuditorAgent,
  ExtractorAgent,
  PlannerAgent,
  ReconcilerAgent,
  ReviserAgent,
  SynopsisAgent,
  WriterAgent,
} from '@muses/writing-agents'
import { vi } from 'vitest'
import type {
  BookSummary,
  IpcRequest,
  IpcResponse,
  ProviderProfile,
  RendererEvents,
} from '../shared/ipc-contract'

type IpcHandler = (event: unknown, input?: unknown) => unknown
type AgentConstructor = new (options?: Record<string, never>) => AgentHandler

interface MockWebContents {
  send(channel: string, payload: unknown): void
}

interface MockWindow {
  webContents: MockWebContents
  isDestroyed(): boolean
}

interface SentEvent {
  channel: string
  payload: unknown
}

interface CurrentBook {
  summary: BookSummary
  pipeline: Pipeline
  /** Production BookView always exposes a disk-backed CodexStore. */
  codexStore: CodexStore
}

/** Open / materialize fixtures may omit codexStore; harness loads from summary.path. */
type BookFixtureParts = {
  summary: BookSummary
  pipeline: Pipeline
  codexStore?: CodexStore
}

interface PipelineBookOptions {
  initialState?: RuntimeState
  initialChapter?: number
  bookId?: string
  chapterWordCount?: number
  continuityAuditIntervalChapters?: number
}

const testState = vi.hoisted(() => ({
  ipcHandlers: new Map<string, IpcHandler>(),
  sent: [] as SentEvent[],
  llmRequests: [] as AgentRuntimeRequest[],
  windows: [] as MockWindow[],
  currentBook: null as CurrentBook | null,
  runInFlight: false,
  activeProvider: null as ProviderProfile | null,
  providerProfiles: [] as ProviderProfile[],
  /**
   * SP-D round-3: cross-book test support. `bookManager.open` is mocked to
   * call this handler (set by tests via setTestOpenHandler). When null, open
   * is a no-op (the pre-round-3 behavior).
   */
  openHandler: null as null | ((bookRoot: string) => BookFixtureParts | null),
  /**
   * SP-K T4: background materialization support. `bookManager.
   * materializeBackground` is mocked to call this handler — it returns the
   * target book's view WITHOUT touching currentBook (no focus switch).
   */
  materializeHandler: null as null | ((bookRoot: string) => BookFixtureParts | null),
  ipcMain: {
    handle: vi.fn((channel: string, handler: IpcHandler) => {
      testState.ipcHandlers.set(channel, handler)
    }),
  },
  browserWindow: {
    getAllWindows: vi.fn((): MockWindow[] => testState.windows),
    getFocusedWindow: vi.fn((): MockWindow | null =>
      testState.windows[0] ?? null,
    ),
  },
}))

vi.mock('electron', () => ({
  ipcMain: testState.ipcMain,
  BrowserWindow: testState.browserWindow,
}))

vi.mock('./book/book-manager', () => ({
  bookManager: {
    getCurrent: vi.fn((): CurrentBook | null => testState.currentBook),
    markRunInFlight: vi.fn((inFlight: boolean): void => {
      testState.runInFlight = inFlight
    }),
    isRunInFlight: vi.fn((): boolean => testState.runInFlight),
    open: vi.fn((bookRoot: string) => {
      // SP-D round-3: cross-book tests set openHandler to switch currentBook
      // to the target book. Default (no handler) = no-op (pre-round-3 behavior).
      if (testState.openHandler) {
        const result = testState.openHandler(bookRoot)
        if (result) {
          testState.currentBook = resolveBookFixture(result)
          return result.summary
        }
      }
      return undefined
    }),
    create: vi.fn(),
    close: vi.fn((): void => {
      testState.currentBook = null
      testState.runInFlight = false
    }),
    // SP-K T2/T3: retention probe + background eviction are no-ops in the
    // handler harness (instance lifecycle is unit-tested in book-manager.test.ts).
    setRunBindingsProbe: vi.fn(),
    releaseIfUnbound: vi.fn(),
    materializeBackground: vi.fn(async (bookRoot: string) => {
      // SP-K T4: same-book fast path mirrors the real cache hit.
      if (testState.currentBook && testState.materializeHandler === null) {
        return testState.currentBook
      }
      if (testState.materializeHandler) {
        const result = testState.materializeHandler(bookRoot)
        if (result) {
          // Deliberately does NOT touch testState.currentBook — background.
          return resolveBookFixture(result)
        }
      }
      throw new Error(`no materialize handler for ${bookRoot}`)
    }),
    instanceForRoot: vi.fn(() => null),
    instanceForBookId: vi.fn(() => null),
  },
  RunInFlightError: class RunInFlightError extends Error {},
}))

vi.mock('./providers/provider-store', () => ({
  providerStore: {
    getActive: vi.fn((): ProviderProfile | null => testState.activeProvider),
    listWithKeys: vi.fn((): ProviderProfile[] => testState.providerProfiles),
  },
}))

const tempRoots: string[] = []
let llmEventCounter = 0

export const ORIGINAL_WRITER_TEXT = makeLongText('original writer text')
export const REVISED_WRITER_TEXT = makeLongText('revised writer text')

export async function resetPipelineHarness(): Promise<void> {
  vi.resetModules()
  vi.clearAllMocks()
  testState.ipcHandlers.clear()
  testState.sent.length = 0
  testState.llmRequests.length = 0
  testState.currentBook = null
  testState.runInFlight = false
  testState.openHandler = null
  testState.materializeHandler = null
  testState.activeProvider = makeProviderProfile()
  testState.providerProfiles = [
    testState.activeProvider,
    makeProviderProfile({
      id: 'provider-2',
      label: 'Provider 2',
      maxTokens: 64,
      models: [
        { slug: 'selected-model', name: 'Selected Model', enabled: true, capabilities: [] },
      ],
    }),
  ]
  testState.windows = [makeWindow()]
  llmEventCounter = 0

  const module = await import('./ipc/pipeline-handlers')
  module.wirePipelineHandlers()
}

export async function cleanupPipelineHarness(): Promise<void> {
  await Promise.all(
    tempRoots.map((root) => rm(root, { recursive: true, force: true })),
  )
  tempRoots.length = 0
}

/**
 * SP-D round-3: cross-book test support. Sets a handler that `bookManager.open`
 * calls to switch `testState.currentBook` to the target book. The handler
 * receives the bookRoot and returns the book's summary + pipeline (or null to
 * simulate an open failure). Cleared on `resetPipelineHarness`.
 */
export function setTestOpenHandler(
  handler: ((bookRoot: string) => BookFixtureParts | null) | null,
): void {
  testState.openHandler = handler
}

/**
 * SP-K T4: cross-book background materialization. The handler returns the
 * target book's summary + pipeline; `testState.currentBook` is NOT switched —
 * asserting it stays on the original book is exactly the new invariant.
 */
export function setTestMaterializeHandler(
  handler: ((bookRoot: string) => BookFixtureParts | null) | null,
): void {
  testState.materializeHandler = handler
}

/** Resolve optional fixture codexStore → production-shaped CurrentBook. */
function resolveBookFixture(parts: BookFixtureParts): CurrentBook {
  return {
    summary: parts.summary,
    pipeline: parts.pipeline,
    codexStore: parts.codexStore ?? CodexStore.load(parts.summary.path),
  }
}

export async function createCurrentPipelineBook(
  options: PipelineBookOptions = {},
): Promise<CurrentBook & { rootDir: string; runtime: MockAgentRuntime }> {
  const rootDir = await makeTempRoot()
  await mkdir(path.join(rootDir, '.swarm', 'chapters'), { recursive: true })
  await mkdir(path.join(rootDir, '.swarm', 'archive'), { recursive: true })
  await mkdir(path.join(rootDir, '.swarm', 'truth'), { recursive: true })
  await mkdir(path.join(rootDir, '.swarm', 'codex'), { recursive: true })

  const bookId = options.bookId ?? 'book-1'
  await writeFile(
    path.join(rootDir, '.swarm', 'book.json'),
    `${JSON.stringify(
      {
        bookId,
        bookTitle: 'Test Book',
        genre: 'fantasy',
        platform: 'test-platform',
        targetChapters: 120,
        chapterWordCount: options.chapterWordCount ?? 2000,
        synopsis: 'Test Book follows a protagonist whose dangerous gift is the only way to stop an approaching catastrophe.',
        brief: 'A focused premise for tests.',
      },
      null,
      2,
    )}\n`,
    'utf-8',
  )

  const bus = new EventBus()
  const snapshotStore = new FileSystemSnapshotStore({
    rootDir,
    hydrate: false,
  })
  const archiveStore = new FileSystemArchiveStore({ rootDir })
  // Empty disk-backed store — same load path as BookManager.constructInstance.
  const codexStore = CodexStore.load(rootDir)
  const router = new Router({
    schemaVersion: 2,
    agents: {},
    defaults: {
      provider: 'provider-1',
      model: 'test-model',
      temperature: 0.2,
    },
    allowStyleClassMixing: false,
  })
  const registry = buildRegistry()
  const runtime = new MockAgentRuntime()
  registerAgentResponders(runtime, bus)

  const pipeline = new Pipeline({
    bus,
    router,
    snapshotStore,
    registry,
    bookId,
    archiveStore,
    runtime,
    codexStore,
    continuityAuditIntervalChapters:
      options.continuityAuditIntervalChapters ?? 9999,
    // Pipeline-internal mint — test harnesses consume pipeline.runArchiveStore.
    runArchiveRootDir: rootDir,
    ...(options.initialState !== undefined
      ? { initialState: options.initialState }
      : {}),
    ...(options.initialChapter !== undefined
      ? { initialChapter: options.initialChapter }
      : {}),
  })

  const summary: BookSummary = {
    path: rootDir,
    bookId,
    bookTitle: 'Test Book',
    genre: 'fantasy',
    platform: 'test-platform',
    targetChapters: 120,
    chapterWordCount: options.chapterWordCount ?? 2000,
    brief: 'A focused premise for tests.',
    lastOpenedAt: '2026-05-24T00:00:00.000Z',
    currentChapter: options.initialChapter ?? null,
    currentPhase: pipeline.phase(),
    totalChapters: 0,
    hasBookBible:
      options.initialState?.bookBible.storyFrame.trim().length
        ? true
        : false,
  }

  testState.currentBook = { summary, pipeline, codexStore }
  return { summary, pipeline, codexStore, rootDir, runtime }
}

export async function beginFullRun(
  input: IpcRequest['pipeline:begin-chapter-full-run'],
): Promise<IpcResponse['pipeline:begin-chapter-full-run']> {
  return invokeIpc('pipeline:begin-chapter-full-run', input)
}

export async function resolveReviseGate(
  input: IpcRequest['pipeline:resolve-revise-gate'],
): Promise<void> {
  await invokeIpc('pipeline:resolve-revise-gate', input)
}

export async function resolveContinuityGate(
  input: IpcRequest['continuity:resolve-gate'],
): Promise<void> {
  await invokeIpc('continuity:resolve-gate', input)
}

export async function invokeIpc<TChannel extends keyof IpcRequest>(
  channel: TChannel,
  input: IpcRequest[TChannel],
): Promise<IpcResponse[TChannel]> {
  const handler = testState.ipcHandlers.get(channel)
  if (!handler) throw new Error(`IPC handler not registered: ${channel}`)
  const result = await handler({}, input)
  return result as IpcResponse[TChannel]
}

export function eventPayloads<TName extends keyof RendererEvents>(
  channel: TName,
): RendererEvents[TName][] {
  return testState.sent
    .filter((event) => event.channel === channel)
    .map((event) => event.payload as RendererEvents[TName])
}

export async function waitForEvent<TName extends keyof RendererEvents>(
  channel: TName,
  predicate: (payload: RendererEvents[TName]) => boolean = () => true,
): Promise<RendererEvents[TName]> {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const found = eventPayloads(channel).find(predicate)
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`Timed out waiting for ${channel}`)
}

export async function waitForRunCompleted(
  runId: string,
): Promise<RendererEvents['event:run-completed']> {
  return waitForEvent(
    'event:run-completed',
    (payload) => payload.runId === runId,
  )
}

export async function readChapterText(
  rootDir: string,
  chapter: number,
): Promise<string> {
  return readFile(
    path.join(
      rootDir,
      '.swarm',
      'chapters',
      String(chapter).padStart(4, '0'),
      'text.md',
    ),
    'utf-8',
  )
}

export function phaseEvents(): string[] {
  return eventPayloads('event:pipeline-phase').map((payload) => payload.phase)
}

export function llmRequests(): AgentRuntimeRequest[] {
  return [...testState.llmRequests]
}

export function makeRuntimeStateWithSummaries(
  chapters: readonly number[],
): RuntimeState {
  const state = emptyRuntimeState()
  state.bookBible = {
    storyFrame: 'seed story frame',
    volumeMap: 'seed volume map',
    roles: 'seed roles',
    bookRules: 'seed rules',
    rawPendingHooks: '',
  }
  state.worldClock = {
    currentChapter: chapters.length > 0 ? Math.max(...chapters) : 0,
  }
  state.summaries = chapters.map(makeChapterSummary)
  return state
}

export function makeChapterSummary(chapter: number): ChapterSummary {
  return {
    chapter,
    title: `Chapter ${chapter}`,
    characters: [],
    events: `Events for chapter ${chapter}.`,
    kind: 'chapter',
  }
}

function buildRegistry(): AgentRegistry {
  const registry = new AgentRegistry()
  const constructors: readonly AgentConstructor[] = [
    ArchitectAgent,
    SynopsisAgent,
    PlannerAgent,
    ComposerAgent,
    WriterAgent,
    ExtractorAgent,
    ReconcilerAgent,
    AuditorAgent,
    ContinuityAuditorAgent,
    ReviserAgent,
    ConsolidatorAgent,
  ]

  for (const AgentCtor of constructors) {
    registry.register(new AgentCtor({}))
  }

  return registry
}

function registerAgentResponders(
  runtime: MockAgentRuntime,
  bus: EventBus,
): void {
  runtime.onAgent('architect', (req) =>
    respond(bus, req, makeArchitectRaw()),
  )
  runtime.onAgent('planner', (req) =>
    respond(bus, req, makePlannerRaw(req.chapter ?? 1)),
  )
  runtime.onAgent('writer', (req) =>
    respond(bus, req, makeWriterRaw(ORIGINAL_WRITER_TEXT)),
  )
  runtime.onAgent('extractor', (req) =>
    respond(bus, req, makeExtractorRaw(req.chapter ?? 0)),
  )
  runtime.onAgent('reconciler', (req) =>
    respond(bus, req, makeReconcilerRaw(req.chapter ?? 0)),
  )
  runtime.onAgent('reviser', (req) => {
    // Echo the caller-requested mode (rendered as `mode: <mode>` in the user
    // message) — audit-driven revise requests e.g. 'auto' and the agent
    // rejects a MODE_CONFIRMED mismatch. Instruct stays the fallback.
    const userMessage = req.messages.find((m) => m.role === 'user')?.content ?? ''
    const mode = /^mode: (\S+)$/m.exec(userMessage)?.[1] ?? 'instruct'
    return respond(bus, req, makeReviserRaw(reviserTextOverride ?? REVISED_WRITER_TEXT, mode))
  })
  runtime.onAgent('consolidator', (req) =>
    respond(bus, req, makeConsolidatorRaw(req)),
  )
  runtime.onAgent('auditor-consistency', (req) =>
    respond(bus, req, makeContinuityAuditorRaw()),
  )

  for (const agent of [
    'auditor-prose-surface',
    'auditor-memo-compliance',
    'auditor-continuity',
    'auditor-structural',
    'auditor-fair-play',
  ] as const) {
    runtime.onAgent(agent, (req) => respond(bus, req, makeAuditorModuleRaw()))
  }
}

function respond(
  bus: EventBus,
  req: AgentRuntimeRequest,
  content: string,
): AgentRuntimeResult {
  testState.llmRequests.push(req)
  const sessionId = `mock-session-${llmEventCounter + 1}`
  const result: AgentRuntimeResult = {
    content,
    sessionId,
    tokens: { prompt: 50, completion: 75 },
    cost: 0.001,
  }
  emitLlmCall(bus, req, result)
  return result
}

function emitLlmCall(
  bus: EventBus,
  req: AgentRuntimeRequest,
  result: AgentRuntimeResult,
): void {
  llmEventCounter += 1
  const event: MusesEvent = {
    type: 'llm.call',
    eventId: `llm-${llmEventCounter}`,
    timestamp: new Date().toISOString(),
    bookId: req.bookId,
    ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
    agent: req.agent,
    stage: req.stage as PipelinePhase,
    route: req.route,
    promptHash: `prompt-${llmEventCounter}`,
    tokens: result.tokens,
    cost: result.cost,
    durationMs: 1,
    status: 'success',
    childSessionId: result.sessionId,
  }
  bus.emit(event)
}

function makeProviderProfile(
  patch: Partial<ProviderProfile> = {},
): ProviderProfile {
  return {
    id: 'provider-1',
    label: 'Provider 1',
    kind: 'custom',
    baseURL: 'https://example.test/v1',
    apiKeySource: 'manual',
    apiKey: 'secret',
    models: [
      { slug: 'test-model', name: 'test-model', enabled: true, capabilities: [] },
    ],
    temperature: 0.2,
    isEnabled: true,
    ...patch,
  }
}

function makeWindow(): MockWindow {
  return {
    webContents: {
      send(channel: string, payload: unknown): void {
        testState.sent.push({ channel, payload })
      },
    },
    isDestroyed: () => false,
  }
}

async function makeTempRoot(): Promise<string> {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'pipeline-host-'))
  tempRoots.push(rootDir)
  return rootDir
}

function makeLongText(label: string): string {
  const tokenBase =
    label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ||
    'text'
  return Array.from(
    { length: 2100 },
    (_value, index) => `${tokenBase}-${index + 1}`,
  ).join(' ')
}

function makeArchitectRaw(): string {
  return [
    '=== SECTION: story_frame ===',
    'A compact test story frame.',
    '=== SECTION: volume_map ===',
    'Volume one covers the initial arc.',
    '=== SECTION: roles ===',
    'Protagonist: Test Lead.',
    '=== SECTION: book_rules ===',
    'Keep continuity stable.',
    '=== SECTION: pending_hooks ===',
    '| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ].join('\n')
}

function makePlannerRaw(chapter: number): string {
  return [
    '---',
    `chapter: ${chapter}`,
    'goal: "test"',
    'isGoldenOpening: false',
    'threadRefs: []',
    '---',
    '',
    '# Test memo',
    '',
    'Write the chapter in a predictable way for the integration test.',
  ].join('\n')
}

function makeWriterRaw(chapterText: string): string {
  return [
    '=== CHAPTER_TITLE ===',
    'Test CH',
    '=== CHAPTER_CONTENT ===',
    chapterText,
    '=== CHAPTER_END ===',
  ].join('\n')
}

function makeExtractorRaw(chapter: number): string {
  return JSON.stringify({
    chapter,
    characterActions: [],
    locationChanges: [],
    resourceChanges: [],
    relationshipChanges: [],
    emotionChanges: [],
    informationFlow: [],
    plotThreadActivity: [],
    timeMarkers: [],
    physicalState: [],
  })
}

function makeReconcilerRaw(chapter: number): string {
  return JSON.stringify({
    chapter,
    delta: {
      chapter,
      worldClockPatch: { currentChapter: chapter },
      summaryAppends: [makeChapterSummary(chapter)],
      summaryConsolidations: [],
      notes: [],
    },
    rationale: 'test proposal',
  })
}

function makeAuditorModuleRaw(): string {
  return JSON.stringify({
    passed: true,
    overall_score: 100,
    issues: [],
    summary: 'ok',
  })
}

function makeContinuityAuditorRaw(): string {
  return JSON.stringify({
    issues: [],
    summary: 'continuity passed',
  })
}

function makeReviserRaw(revisedText: string, mode = 'instruct'): string {
  return [
    '=== MODE_CONFIRMED ===',
    mode,
    '=== FIXED_ISSUES ===',
    '=== REVISED_CONTENT ===',
    revisedText,
    '=== REVISION_END ===',
  ].join('\n')
}

function makeConsolidatorRaw(req: AgentRuntimeRequest): string {
  const userMessage = req.messages.find((message) => message.role === 'user')?.content ?? ''
  const range = userMessage.match(/rangeStart=(\d+), rangeEnd=(\d+)/)
  const rangeStart = range?.[1] ? Number(range[1]) : 1
  const rangeEnd = range?.[2] ? Number(range[2]) : rangeStart + 9
  const removeChapters = Array.from(
    { length: rangeEnd - rangeStart + 1 },
    (_value, index) => rangeStart + index,
  )
  const summary: ChapterSummary = {
    chapter: rangeEnd,
    title: `Chapters ${rangeStart}-${rangeEnd}`,
    characters: [],
    events: `Consolidated events for chapters ${rangeStart}-${rangeEnd}.`,
    kind: 'consolidated',
    coversRange: { start: rangeStart, end: rangeEnd },
  }

  return [
    '=== RANGE_CONFIRMED ===',
    `rangeStart=${rangeStart}, rangeEnd=${rangeEnd}`,
    '=== CONSOLIDATED_SUMMARY ===',
    JSON.stringify(summary),
    '=== REMOVE_CHAPTERS ===',
    JSON.stringify(removeChapters),
    '=== RATIONALE ===',
    'test consolidation',
  ].join('\n')
}

// Word-count governance tests: swap the canned reviser text per test.
// Deliberately appended below the stale-field-audit allowlist anchor
// (line 417) and NOT reset in resetPipelineHarness — callers must clear it
// in their own afterEach via setReviserTextOverride(null).
let reviserTextOverride: string | null = null

export function setReviserTextOverride(text: string | null): void {
  reviserTextOverride = text
}
