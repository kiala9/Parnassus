import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  AgentRegistry,
  EventBus,
  FileSystemArchiveStore,
  FileSystemSnapshotStore,
  InstrumentedLLMClient,
  MockProvider,
  MockSubagentClient,
  Pipeline,
  Router,
  type AgentHandler,
  MockAgentRuntime,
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
  ExtractorAgent,
  PlannerAgent,
  ReconcilerAgent,
  ReviserAgent,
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
type LegacySubagentRequest = Parameters<MockSubagentClient['spawn']>[0]
type LegacySubagentResult = Awaited<ReturnType<MockSubagentClient['spawn']>>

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
}

interface PipelineBookOptions {
  initialState?: RuntimeState
  initialChapter?: number
  bookId?: string
  chapterWordCount?: number
}

const testState = vi.hoisted(() => ({
  ipcHandlers: new Map<string, IpcHandler>(),
  sent: [] as SentEvent[],
  windows: [] as MockWindow[],
  currentBook: null as CurrentBook | null,
  runInFlight: false,
  activeProvider: null as ProviderProfile | null,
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
    open: vi.fn(),
    create: vi.fn(),
    close: vi.fn((): void => {
      testState.currentBook = null
      testState.runInFlight = false
    }),
  },
  RunInFlightError: class RunInFlightError extends Error {},
}))

vi.mock('./providers/provider-store', () => ({
  providerStore: {
    getActive: vi.fn((): ProviderProfile | null => testState.activeProvider),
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
  testState.currentBook = null
  testState.runInFlight = false
  testState.activeProvider = makeProviderProfile()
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

export async function createCurrentPipelineBook(
  options: PipelineBookOptions = {},
): Promise<CurrentBook & { rootDir: string; subagent: MockSubagentClient }> {
  const rootDir = await makeTempRoot()
  await mkdir(path.join(rootDir, '.swarm', 'chapters'), { recursive: true })
  await mkdir(path.join(rootDir, '.swarm', 'archive'), { recursive: true })
  await mkdir(path.join(rootDir, '.swarm', 'truth'), { recursive: true })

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
  const router = new Router({
    defaults: {
      provider: 'provider-1',
      model: 'test-model',
      temperature: 0.2,
    },
    routes: [],
    allowStyleClassMixing: false,
  })
  const registry = buildRegistry()
  const llm = new InstrumentedLLMClient(new MockProvider(), bus)
  const subagent = new MockSubagentClient()
  registerAgentResponders(subagent, bus)

  const runtime = new MockAgentRuntime().setDefault(async (req): Promise<AgentRuntimeResult> => {
    const system = req.messages.find((m) => m.role === 'system')?.content ?? ''
    const user = req.messages.find((m) => m.role === 'user')?.content ?? ''
    const spawnRes = await subagent.spawn({
      agent: req.agent as any,
      stage: req.stage as any,
      bookId: req.bookId,
      ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
      systemMessage: system,
      userMessage: user,
      route: req.route,
      ...(req.signal ? { signal: req.signal } : {}),
    })
    return {
      content: spawnRes.content,
      sessionId: spawnRes.sessionId,
      ...(spawnRes.tokens ? { tokens: spawnRes.tokens } : {}),
      ...(spawnRes.costUsd !== undefined ? { cost: spawnRes.costUsd } : {}),
    }
  })

  const pipeline = new Pipeline({
    bus,
    router,
    snapshotStore,
    registry,
    llm,
    bookId,
    archiveStore,
    subagent,
    runtime,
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

  testState.currentBook = { summary, pipeline }
  return { summary, pipeline, rootDir, subagent }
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
    PlannerAgent,
    ComposerAgent,
    WriterAgent,
    ExtractorAgent,
    ReconcilerAgent,
    AuditorAgent,
    ReviserAgent,
    ConsolidatorAgent,
  ]

  for (const AgentCtor of constructors) {
    registry.register(new AgentCtor({}))
  }

  return registry
}

function registerAgentResponders(
  subagent: MockSubagentClient,
  bus: EventBus,
): void {
  subagent.onAgent('architect', (req) =>
    respond(bus, req, makeArchitectRaw()),
  )
  subagent.onAgent('planner', (req) =>
    respond(bus, req, makePlannerRaw(req.chapter ?? 1)),
  )
  subagent.onAgent('writer', (req) =>
    respond(bus, req, makeWriterRaw(ORIGINAL_WRITER_TEXT)),
  )
  subagent.onAgent('extractor', (req) =>
    respond(bus, req, makeExtractorRaw(req.chapter ?? 0)),
  )
  subagent.onAgent('reconciler', (req) =>
    respond(bus, req, makeReconcilerRaw(req.chapter ?? 0)),
  )
  subagent.onAgent('reviser', (req) =>
    respond(bus, req, makeReviserRaw(REVISED_WRITER_TEXT)),
  )
  subagent.onAgent('consolidator', (req) =>
    respond(bus, req, makeConsolidatorRaw(req)),
  )

  for (const agent of [
    'auditor-prose-surface',
    'auditor-memo-compliance',
    'auditor-continuity',
    'auditor-structural',
  ]) {
    subagent.onAgent(agent, (req) => respond(bus, req, makeAuditorModuleRaw()))
  }
}

function respond(
  bus: EventBus,
  req: LegacySubagentRequest,
  content: string,
): LegacySubagentResult {
  const sessionId = `mock-session-${llmEventCounter + 1}`
  const result: LegacySubagentResult = {
    content,
    sessionId,
    tokens: { prompt: 50, completion: 75 },
    costUsd: 0.001,
  }
  emitLlmCall(bus, req, result)
  return result
}

function emitLlmCall(
  bus: EventBus,
  req: LegacySubagentRequest,
  result: LegacySubagentResult,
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
    costUsd: result.costUsd,
    durationMs: 1,
    status: 'success',
    childSessionId: result.sessionId,
  }
  bus.emit(event)
}

function makeProviderProfile(): ProviderProfile {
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
  const sentence = `${label} keeps the chapter body stable for the pipeline host test. `
  return sentence.repeat(Math.ceil(2100 / sentence.length)).trim()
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

function makeReviserRaw(revisedText: string): string {
  return [
    '=== MODE_CONFIRMED ===',
    'instruct',
    '=== FIXED_ISSUES ===',
    '=== REVISED_CONTENT ===',
    revisedText,
    '=== NOTES ===',
    '- revised',
  ].join('\n')
}

function makeConsolidatorRaw(req: LegacySubagentRequest): string {
  const range = req.userMessage.match(/rangeStart=(\d+), rangeEnd=(\d+)/)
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
