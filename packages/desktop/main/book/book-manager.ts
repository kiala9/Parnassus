import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  AgentRegistry,
  DecisionsLog,
  EventBus,
  FileSystemArchiveStore,
  FileSystemSnapshotStore,
  InstrumentedLLMClient,
  Pipeline,
  Router,
  StandaloneSubagentClient,
  type AgentHandler,
  PiAiAgentRuntime,
  type ProviderStoreReadable,
} from '@muses/writing-core'
import { isBlankBook } from '@muses/writing-contracts'
import * as writingAgents from '@muses/writing-agents'
import { PRESET_CATALOG } from '../providers/preset-catalog'
import { bookBibleDraftStore } from '../sessions/bookbible-draft-store'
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
import type {
  BookSummary,
  IpcRequest,
  ProviderProfile,
} from '../../shared/ipc-contract'
import { createClientFromProfile } from '../providers/openai-like-provider-factory'
import { providerStore } from '../providers/provider-store'
import { setLogsTailRoot } from '../ipc/logs-tail'

export type BookCreateInput = IpcRequest['book:create']

export interface BookManager {
  getCurrent(): { summary: BookSummary; pipeline: Pipeline } | null
  open(path: string): Promise<BookSummary>
  create(input: BookCreateInput): Promise<BookSummary>
  close(): void
  markRunInFlight(inFlight: boolean): void
  isRunInFlight(): boolean
}

export class RunInFlightError extends Error {
  constructor(message = 'BookManager: run in flight') {
    super(message)
    this.name = 'RunInFlightError'
    Object.setPrototypeOf(this, RunInFlightError.prototype)
  }
}

interface BookMetadata {
  bookId: string
  bookTitle: string
  genre: string
  platform: string
  targetChapters: number
  chapterWordCount: number
  brief?: string
  createdAt?: string
}

type JsonRecord = Record<string, unknown>
type AgentConstructor = new (options?: Record<string, never>) => AgentHandler

const agentConstructors: readonly AgentConstructor[] = [
  ArchitectAgent,
  PlannerAgent,
  ComposerAgent,
  WriterAgent,
  ExtractorAgent,
  ReconcilerAgent,
  AuditorAgent,
  ReviserAgent,
  ConsolidatorAgent,
  ...foundationReviewerAgentConstructors(),
  ...revisionRelevanceReviewerAgentConstructors(),
]

function foundationReviewerAgentConstructors(): readonly AgentConstructor[] {
  return 'FoundationReviewerAgent' in writingAgents
    ? [writingAgents.FoundationReviewerAgent]
    : []
}

function revisionRelevanceReviewerAgentConstructors(): readonly AgentConstructor[] {
  return 'RevisionRelevanceReviewerAgent' in writingAgents
    ? [writingAgents.RevisionRelevanceReviewerAgent]
    : []
}

class DefaultBookManager implements BookManager {
  // BC8 hotfix: keep the refs needed to rebuild BookSummary so getCurrent()
  // can return live pipeline-derived fields (currentChapter, currentPhase,
  // totalChapters, hasBookBible). The previous design cached `summary` at
  // open() time and never refreshed it, so the begin-chapter button and
  // breadcrumb stuck at the open-time chapter count even though the
  // pipeline + snapshotStore had advanced. useBook event subscriptions
  // (run-completed, chapter-saved, bookbible-final-set) all called
  // book.getCurrent() but got back the stale cached summary — the
  // subscriptions fired, the IPC returned the same values, no UI update.
  //
  // Static fields (bookId, bookTitle, genre, platform, targetChapters,
  // chapterWordCount, brief, path, lastOpenedAt) come from metadata + the
  // open-time timestamp; dynamic fields come from pipeline + snapshotStore
  // on each call. buildSummary is microseconds (in-memory lookups + an
  // O(n log n) snapshot sort) so calling it per getCurrent() is fine.
  private current:
    | {
        rootDir: string
        metadata: BookMetadata
        pipeline: Pipeline
        snapshotStore: FileSystemSnapshotStore
        decisionsLog: DecisionsLog
        lastOpenedAt: string
      }
    | null = null
  private runInFlight = false

  getCurrent(): { summary: BookSummary; pipeline: Pipeline } | null {
    if (!this.current) return null
    const summary = buildSummary({
      rootDir: this.current.rootDir,
      metadata: this.current.metadata,
      pipeline: this.current.pipeline,
      snapshotStore: this.current.snapshotStore,
      lastOpenedAt: this.current.lastOpenedAt,
    })
    return { summary, pipeline: this.current.pipeline }
  }

  async open(rawPath: string): Promise<BookSummary> {
    const rootDir = resolveSafeBookPath(rawPath)
    if (this.runInFlight) {
      throw new RunInFlightError()
    }

    const bookJsonPath = path.join(rootDir, '.swarm', 'book.json')

    if (!existsSync(bookJsonPath)) {
      throw new Error(`BookManager: no book.json found at ${rootDir}`)
    }

    const metadata = parseBookMetadata(
      await readFile(bookJsonPath, 'utf-8'),
      bookJsonPath,
    )

    const defaultLLM = providerStore.getDefaultLLM()
    if (!defaultLLM) {
      throw new Error('BookManager: no active provider')
    }
    const activeProfile = defaultLLM.provider
    const chosenModel = defaultLLM.model

    if (this.current) {
      this.current.decisionsLog.detach()
    }

    const bus = new EventBus()
    const snapshotStore = new FileSystemSnapshotStore({ rootDir })
    const archiveStore = new FileSystemArchiveStore({ rootDir })
    const router = new Router({
      defaults: {
        provider: activeProfile.id,
        model: chosenModel.slug,
        temperature: activeProfile.temperature,
        ...(activeProfile.maxTokens !== undefined
          ? { maxTokens: activeProfile.maxTokens }
          : {}),
      },
      routes: [],
      allowStyleClassMixing: false,
    })
    const registry = buildRegistry()
    const llm = new InstrumentedLLMClient(
      createClientFromProfile(activeProfile),
      bus,
    )
    const subagent = new StandaloneSubagentClient(llm)

    // P5-1 T5 inline minimal adapter bridging desktop's ProviderProfile (with
    // its full store API surface) to writing-core's narrower ProviderConfig.
    // Uses listWithKeys() to get plaintext apiKey (the redacted list() would
    // give pi-runner an unusable '***'). P5-2 will land useOauth /
    // oauthTokenRef on ProviderProfile and oauthProviderKey on PresetProvider
    // — until then we detect via index access and conditionally include them.
    type LegacyOauthFields = {
      readonly useOauth?: boolean
      readonly oauthTokenRef?: string
    }
    const toConfig = (p: ProviderProfile) => {
      const legacy = p as unknown as LegacyOauthFields
      return {
        id: p.id,
        kind: p.kind,
        ...(p.presetId !== undefined ? { presetId: p.presetId } : {}),
        baseURL: p.baseURL,
        apiKeySource: p.apiKeySource,
        ...(p.apiKeyEnv !== undefined ? { apiKeyEnv: p.apiKeyEnv } : {}),
        apiKey: p.apiKey,
        ...(legacy.useOauth !== undefined ? { useOauth: legacy.useOauth } : {}),
        ...(legacy.oauthTokenRef !== undefined
          ? { oauthTokenRef: legacy.oauthTokenRef }
          : {}),
      }
    }
    const findProfile = (id: string): ProviderProfile | undefined =>
      providerStore.listWithKeys().find((p) => p.id === id)
    const providerStoreAdapter: ProviderStoreReadable = {
      get: (id) => {
        const p = findProfile(id)
        return p ? toConfig(p) : undefined
      },
      getActive: () => {
        const p = providerStore.getActive()
        if (!p) return undefined
        // getActive returns redacted apiKey; re-fetch via listWithKeys for plaintext
        const decrypted = findProfile(p.id)
        return decrypted ? toConfig(decrypted) : undefined
      },
      getPreset: (id) => {
        const p = PRESET_CATALOG.find((c) => c.id === id)
        if (!p) return undefined
        const legacy = p as { oauthProviderKey?: 'openai-codex' | 'github-copilot' | 'vertex-ai' }
        return {
          id: p.id,
          ...(legacy.oauthProviderKey !== undefined
            ? { oauthProviderKey: legacy.oauthProviderKey }
            : {}),
        }
      },
    }
    const runtime = new PiAiAgentRuntime(providerStoreAdapter, bus)

    const latestSnapshot = snapshotStore.list().at(-1)
    const pipeline = new Pipeline({
      bus,
      router,
      snapshotStore,
      registry,
      llm,
      bookId: metadata.bookId,
      archiveStore,
      subagent,
      runtime,
      ...(latestSnapshot
        ? {
            initialState: latestSnapshot.truth,
            initialChapter: latestSnapshot.chapter,
          }
        : {}),
    })

    // P2-8 hotfix 3: Pipeline.applyBookBibleDraft only mutates in-memory
    // state. Snapshots are committed at chapter completion, so set-final
    // before Chapter 1 leaves no snapshot. On restart / book switch we'd
    // hydrate Pipeline from an empty initial state → hasBookBible=false
    // → ArchitectWorkshop takeover loops forever. Re-apply the final
    // draft from bookBibleDraftStore so in-memory state matches what user
    // already approved. Idempotent: if state already has bookBible from
    // a real chapter snapshot, isBlankBook returns false and we skip.
    try {
      const draftIndex = bookBibleDraftStore.list(rootDir)
      if (
        draftIndex.finalIndex !== null &&
        isBlankBook(pipeline.runtimeState())
      ) {
        const finalDraft = bookBibleDraftStore.read(
          rootDir,
          draftIndex.finalIndex,
        )
        if (finalDraft) {
          pipeline.applyBookBibleDraft(
            finalDraft.architectOutput,
            'system-hydrate',
          )
        }
      }
    } catch (e) {
      // Non-fatal — at worst hasBookBible reads false and the workshop
      // shows; the user can re-finalize from the draft chip strip.
      console.warn(
        '[BookManager.open] failed to hydrate bookBible from draft store:',
        e,
      )
    }

    const decisionsLog = new DecisionsLog({ rootDir })
    decisionsLog.attach(bus)

    const lastOpenedAt = new Date().toISOString()
    this.current = {
      rootDir,
      metadata,
      pipeline,
      snapshotStore,
      decisionsLog,
      lastOpenedAt,
    }
    setLogsTailRoot(rootDir)
    return buildSummary({
      rootDir,
      metadata,
      pipeline,
      snapshotStore,
      lastOpenedAt,
    })
  }

  async create(input: BookCreateInput): Promise<BookSummary> {
    // `input.path` is the PARENT folder the user picked; the actual book root
    // lives at `<parent>/<sanitized-book-title>/`. This way the picked folder
    // can contain many books side-by-side and the user doesn't need to manually
    // mkdir a per-book subfolder before creating.
    const parentDir = resolveSafeBookPath(input.path)
    const safeTitle = sanitizeBookTitle(input.bookTitle)
    if (safeTitle.length === 0) {
      throw new Error(
        'BookManager: book title contains no filesystem-safe characters',
      )
    }
    const rootDir = path.join(parentDir, safeTitle)

    if (this.runInFlight) {
      throw new RunInFlightError()
    }

    const swarmDir = path.join(rootDir, '.swarm')
    const bookJsonPath = path.join(swarmDir, 'book.json')
    if (existsSync(bookJsonPath)) {
      throw new Error(`BookManager: book already exists at ${rootDir}`)
    }

    await Promise.all([
      mkdir(path.join(swarmDir, 'chapters'), { recursive: true }),
      mkdir(path.join(swarmDir, 'archive'), { recursive: true }),
      mkdir(path.join(swarmDir, 'truth'), { recursive: true }),
    ])

    const bookJson = {
      path: rootDir,
      bookId: randomUUID(),
      bookTitle: input.bookTitle,
      genre: input.genre,
      platform: input.platform,
      targetChapters: input.targetChapters,
      chapterWordCount: input.chapterWordCount,
      ...(input.brief !== undefined ? { brief: input.brief } : {}),
      createdAt: new Date().toISOString(),
    }

    await writeFile(
      bookJsonPath,
      `${JSON.stringify(bookJson, null, 2)}\n`,
      'utf-8',
    )

    return this.open(rootDir)
  }

  close(): void {
    this.current?.decisionsLog.detach()
    setLogsTailRoot(null)
    this.current = null
    this.runInFlight = false
  }

  markRunInFlight(inFlight: boolean): void {
    this.runInFlight = inFlight
  }

  isRunInFlight(): boolean {
    return this.runInFlight
  }
}

function resolveSafeBookPath(rawPath: string): string {
  if (rawPath.trim().length === 0) {
    throw new Error('BookManager: path must be non-empty')
  }
  if (rawPath.includes('..')) {
    throw new Error('BookManager: path must not contain ..')
  }
  return path.resolve(rawPath)
}

/**
 * Reserved device names on Windows. Creating a directory whose basename
 * (case-insensitive, ignoring extension) matches one of these fails at the
 * filesystem level with a low-level error. Source: MS-DOS device names,
 * inherited by Win32.
 *
 * See: https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file#naming-conventions
 */
const WINDOWS_RESERVED_BASENAMES = new Set<string>([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM0', 'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT0', 'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
])

function isWindowsReservedName(name: string): boolean {
  const dotIdx = name.indexOf('.')
  const basename = dotIdx === -1 ? name : name.slice(0, dotIdx)
  return WINDOWS_RESERVED_BASENAMES.has(basename.toUpperCase())
}

/**
 * Strip filesystem-unsafe characters from a book title so it can be used as a
 * directory name. Removes Windows-forbidden chars (< > : " / \ | ? *), control
 * characters, and trailing dots/spaces (which Windows silently strips). If the
 * cleaned name collides with a Windows reserved device basename (CON, PRN,
 * AUX, NUL, COM0-9, LPT0-9, with or without extension), prepends `_` to make
 * it safe.
 */
function sanitizeBookTitle(title: string): string {
  let result = title
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/^[. ]+|[. ]+$/g, '')
    .trim()
  if (result.length > 0 && isWindowsReservedName(result)) {
    result = `_${result}`
  }
  return result
}

function parseBookMetadata(raw: string, bookJsonPath: string): BookMetadata {
  const parsed = parseJsonRecord(raw, bookJsonPath)
  const bookId = requireString(parsed, 'bookId', bookJsonPath)
  const bookTitle = requireString(parsed, 'bookTitle', bookJsonPath)
  const genre = requireString(parsed, 'genre', bookJsonPath)
  const platform = requireString(parsed, 'platform', bookJsonPath)
  const targetChapters = requireNumber(parsed, 'targetChapters', bookJsonPath)
  const chapterWordCount = requireNumber(
    parsed,
    'chapterWordCount',
    bookJsonPath,
  )
  const metadata: BookMetadata = {
    bookId,
    bookTitle,
    genre,
    platform,
    targetChapters,
    chapterWordCount,
  }

  if (parsed['brief'] !== undefined) {
    if (typeof parsed['brief'] !== 'string') {
      throw invalidBookJson(bookJsonPath)
    }
    metadata.brief = parsed['brief']
  }
  if (parsed['createdAt'] !== undefined) {
    if (typeof parsed['createdAt'] !== 'string') {
      throw invalidBookJson(bookJsonPath)
    }
    metadata.createdAt = parsed['createdAt']
  }

  return metadata
}

function parseJsonRecord(raw: string, bookJsonPath: string): JsonRecord {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (isJsonRecord(parsed)) return parsed
  } catch {
    throw invalidBookJson(bookJsonPath)
  }
  throw invalidBookJson(bookJsonPath)
}

function requireString(
  record: JsonRecord,
  key: keyof BookMetadata,
  bookJsonPath: string,
): string {
  const value = record[key]
  if (typeof value !== 'string' || value.length === 0) {
    throw invalidBookJson(bookJsonPath)
  }
  return value
}

function requireNumber(
  record: JsonRecord,
  key: keyof BookMetadata,
  bookJsonPath: string,
): number {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw invalidBookJson(bookJsonPath)
  }
  return value
}

function invalidBookJson(bookJsonPath: string): Error {
  return new Error(`BookManager: invalid book.json at ${bookJsonPath}`)
}

function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function buildRegistry(): AgentRegistry {
  const registry = new AgentRegistry()
  for (const AgentCtor of agentConstructors) {
    registry.register(new AgentCtor({}))
  }
  return registry
}

function buildSummary(input: {
  rootDir: string
  metadata: BookMetadata
  pipeline: Pipeline
  snapshotStore: FileSystemSnapshotStore
  lastOpenedAt: string
}): BookSummary {
  const chapter = input.pipeline.chapter()
  const runtimeState = input.pipeline.runtimeState()

  return {
    path: input.rootDir,
    bookId: input.metadata.bookId,
    bookTitle: input.metadata.bookTitle,
    genre: input.metadata.genre,
    platform: input.metadata.platform,
    targetChapters: input.metadata.targetChapters,
    chapterWordCount: input.metadata.chapterWordCount,
    ...(input.metadata.brief !== undefined
      ? { brief: input.metadata.brief }
      : {}),
    lastOpenedAt: input.lastOpenedAt,
    currentChapter: chapter > 0 ? chapter : null,
    currentPhase: input.pipeline.phase(),
    totalChapters: input.snapshotStore.list().length,
    hasBookBible: !isBlankBook(runtimeState),
  }
}

export const bookManager: BookManager = new DefaultBookManager()
