import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface MockProviderProfile {
  id: string
  label: string
  baseURL: string
  apiKey: string
  defaultModel: string
  temperature: number
  maxTokens?: number
  isActive: boolean
}

interface MockClient {
  profileId: string
}

interface MockRuntimeState {
  worldClock: { currentChapter: number }
  bookBible: { storyFrame: string; roles: string }
  summaries: readonly unknown[]
}

interface MockSnapshot {
  chapter: number
  truth: MockRuntimeState
}

interface MockPipelineOptions {
  bus: unknown
  router: unknown
  snapshotStore: unknown
  registry: unknown
  llm: unknown
  bookId: string
  archiveStore: unknown
  subagent: unknown
  initialState?: MockRuntimeState
  initialChapter?: number
}

interface MockPipelineInstance {
  readonly options: MockPipelineOptions
  phase(): string
  chapter(): number
  runtimeState(): MockRuntimeState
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
  brief?: string
}

interface BookJson {
  bookId: string
  bookTitle: string
  genre: string
  platform: string
  targetChapters: number
  chapterWordCount: number
  brief?: string
  createdAt?: string
}

const testState = vi.hoisted(() => ({
  activeProfile: null as MockProviderProfile | null,
  createClientFromProfile: vi.fn(
    (profile: MockProviderProfile): MockClient => ({ profileId: profile.id }),
  ),
  pipelineInstances: [] as MockPipelineInstance[],
  registryInstances: [] as MockRegistryInstance[],
  agentConstructions: [] as Array<{
    name: string
    options: Record<string, never> | undefined
  }>,
  snapshotsByRoot: new Map<string, readonly MockSnapshot[]>(),
}))

vi.mock('@muses/writing-contracts', () => ({
  isBlankBook: (state: MockRuntimeState): boolean =>
    state.bookBible.storyFrame === '' && state.bookBible.roles === '',
}))

vi.mock('@muses/writing-core', () => {
  class EventBus {}

  class FileSystemSnapshotStore {
    readonly rootDir: string

    constructor(options: { rootDir: string }) {
      this.rootDir = options.rootDir
    }

    list(): readonly MockSnapshot[] {
      return testState.snapshotsByRoot.get(this.rootDir) ?? []
    }
  }

  class FileSystemArchiveStore {
    readonly rootDir: string

    constructor(options: { rootDir: string }) {
      this.rootDir = options.rootDir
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

  class InstrumentedLLMClient {
    readonly client: unknown
    readonly bus: unknown

    constructor(client: unknown, bus: unknown) {
      this.client = client
      this.bus = bus
    }
  }

  class StandaloneSubagentClient {
    readonly llm: unknown

    constructor(llm: unknown) {
      this.llm = llm
    }
  }

  class Pipeline implements MockPipelineInstance {
    readonly options: MockPipelineOptions

    constructor(options: MockPipelineOptions) {
      this.options = options
      testState.pipelineInstances.push(this)
    }

    phase(): string {
      return 'idle'
    }

    chapter(): number {
      return this.options.initialChapter ?? 0
    }

    runtimeState(): MockRuntimeState {
      return this.options.initialState ?? emptyRuntimeState()
    }
  }

  return {
    AgentRegistry,
    EventBus,
    FileSystemArchiveStore,
    FileSystemSnapshotStore,
    InstrumentedLLMClient,
    Pipeline,
    Router,
    StandaloneSubagentClient,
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
    PlannerAgent: makeAgent('planner'),
    ComposerAgent: makeAgent('composer'),
    WriterAgent: makeAgent('writer'),
    ExtractorAgent: makeAgent('extractor'),
    ReconcilerAgent: makeAgent('reconciler'),
    AuditorAgent: makeAgent('auditor'),
    ReviserAgent: makeAgent('reviser'),
    ConsolidatorAgent: makeAgent('consolidator'),
  }
})

vi.mock('../providers/provider-store', () => ({
  providerStore: {
    getActive: vi.fn((): MockProviderProfile | null => testState.activeProfile),
  },
}))

vi.mock('../providers/openai-like-provider-factory', () => ({
  createClientFromProfile: testState.createClientFromProfile,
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
    baseURL: 'https://example.test/v1',
    apiKey: 'secret-key',
    defaultModel: 'test-model',
    temperature: 0.7,
    isActive: true,
    ...overrides,
  }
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
    testState.activeProfile = makeProfile()
    testState.pipelineInstances.length = 0
    testState.registryInstances.length = 0
    testState.agentConstructions.length = 0
    testState.snapshotsByRoot.clear()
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

    bookManager.close()
    const reopened = await bookManager.open(expectedRoot)

    expect(reopened.bookId).toBe(created.bookId)
    expect(bookManager.getCurrent()?.summary).toEqual(reopened)
    expect(testState.createClientFromProfile).toHaveBeenCalledWith(
      makeProfile(),
    )
    expect(testState.registryInstances.at(-1)?.registeredNames).toEqual([
      'architect',
      'planner',
      'composer',
      'writer',
      'extractor',
      'reconciler',
      'auditor',
      'reviser',
      'consolidator',
    ])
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

  it('open and create throw RunInFlightError while a run is in flight', async () => {
    const { RunInFlightError, bookManager } = await loadBookManager()
    const existingRoot = await makeTempRoot()
    const newRoot = await makeTempRoot()
    await writeBookJson(existingRoot)

    bookManager.markRunInFlight(true)

    await expect(bookManager.open(existingRoot)).rejects.toThrow(
      RunInFlightError,
    )
    await expect(bookManager.create(makeCreateInput(newRoot))).rejects.toThrow(
      RunInFlightError,
    )
    expect(bookManager.isRunInFlight()).toBe(true)
  })

  it('close drops the pipeline', async () => {
    const { bookManager } = await loadBookManager()
    const rootDir = await makeTempRoot()
    await writeBookJson(rootDir)

    await bookManager.open(rootDir)
    expect(bookManager.getCurrent()).not.toBeNull()

    bookManager.markRunInFlight(true)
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

    // Simulate state advancement: pipeline now reports chapter 4, bookBible
    // finalized, 2 snapshots committed.
    const pipeline = testState.pipelineInstances.at(-1)
    expect(pipeline).toBeDefined()
    ;(pipeline!.options as { initialChapter?: number }).initialChapter = 4
    ;(pipeline!.options as { initialState?: MockRuntimeState }).initialState = {
      worldClock: { currentChapter: 4 },
      bookBible: { storyFrame: 'a story', roles: 'cast' },
      summaries: [],
    }
    testState.snapshotsByRoot.set(resolvedRoot, [
      { chapter: 1, truth: emptyRuntimeState() },
      { chapter: 2, truth: emptyRuntimeState() },
    ])

    const refreshed = bookManager.getCurrent()?.summary
    expect(refreshed?.currentChapter).toBe(4)
    expect(refreshed?.totalChapters).toBe(2)
    expect(refreshed?.hasBookBible).toBe(true)
    // currentPhase mock is hardcoded to 'idle'; the three dynamic-field
    // asserts above already prove getCurrent re-runs buildSummary on each
    // call, which is the only thing this test needs to verify.
  })
})
