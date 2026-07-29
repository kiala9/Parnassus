import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { readdir, realpath, stat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import {
  BookshelfEntrySchema,
  BookshelfStoreShapeSchema,
  SynopsisStateSchema,
  activeSynopsisVersion,
  type BookshelfCachedStats,
  type BookshelfDiscoveryCandidate,
  type BookshelfEntry,
  type BookshelfImportResponse,
  type BookshelfStoreEntry,
  type BookshelfStoreShape,
  type SynopsisPhase,
} from '@muses/writing-contracts'
import { readSynopsisMigrationSuggestion } from './synopsis-migration.js'

const SWARM_DIR = '.swarm'
const CHAPTERS_DIR = 'chapters'
const PADDED_CHAPTER_RE = /^\d{4}$/

const DEFAULT_STATS: BookshelfCachedStats = {
  totalChapters: 0,
  totalWords: 0,
  hasBookBible: false,
  hasCodex: false,
  currentChapter: null,
}

const DEFAULT_SHAPE: BookshelfStoreShape = {
  schemaVersion: 1,
  entries: {},
  discoveryRoots: [],
}

const SYNOPSIS_PHASE_RANK: Readonly<Record<SynopsisPhase, number>> = {
  'pre-bible': 0,
  'pre-chapter-one': 1,
  canonical: 2,
}

export interface BookshelfStoreOptions {
  storePath: string
}

export interface UpsertInput {
  bookId: string
  path: string
  metadata: {
    title: string
    genre: string
    platform: string
    targetChapters: number
    chapterWordCount: number
    synopsis?: string
    synopsisPhase?: import('@muses/writing-contracts').SynopsisPhase
    synopsisVersion?: number
    synopsisSource?: import('@muses/writing-contracts').SynopsisVersionSource
    pendingSynopsisProposals?: number
    legacyBrief?: string
    createdAt?: string
  }
  cachedStats?: BookshelfCachedStats | null
  lastOpenedAt?: string
}

export interface BookshelfStore {
  list(): BookshelfEntry[]
  read(entryId: string): BookshelfStoreEntry | null
  findByPath(absPath: string): BookshelfStoreEntry | null
  findAllByBookId(bookId: string): BookshelfStoreEntry[]
  upsert(input: UpsertInput): { entryId: string; action: 'created' | 'updated-path' | 'updated-metadata' }
  markOpened(entryId: string): void
  updateMeta(
    entryId: string,
    patch: Partial<Pick<BookshelfStoreEntry, 'favorite' | 'tags' | 'coverAccent' | 'customCoverPath' | 'sortOrder'>>,
  ): void
  remove(entryId: string): void
  markMissing(): void
  upsertMissing(input: {
    bookId: string
    path: string
    lastOpenedAt: string
    bookTitle: string
    genre: string
    platform: string
    targetChapters: number
    chapterWordCount: number
    brief?: string
  }): { entryId: string }
  raw(): BookshelfStoreShape
}

export interface DiscoverOptions {
  rootPath: string
  maxDepth?: number
  followSymlinks?: boolean
  signal?: AbortSignal
}

export interface ParsedBookMetadata {
  bookId: string
  title: string
  genre: string
  platform: string
  targetChapters: number
  chapterWordCount: number
  synopsis?: string
  synopsisPhase?: import('@muses/writing-contracts').SynopsisPhase
  synopsisVersion?: number
  synopsisSource?: import('@muses/writing-contracts').SynopsisVersionSource
  pendingSynopsisProposals?: number
  legacyBrief?: string
  createdAt: string
}

export function scanBookshelfStats(bookRoot: string): BookshelfCachedStats | null {
  const swarmDir = path.join(bookRoot, SWARM_DIR)
  if (!existsSync(swarmDir)) return null

  const chaptersDir = path.join(swarmDir, CHAPTERS_DIR)
  let totalChapters = 0
  let totalWords = 0
  let maxChapter = -1

  if (existsSync(chaptersDir)) {
    for (const name of safeReaddir(chaptersDir)) {
      if (!PADDED_CHAPTER_RE.test(name)) continue
      const chapterDir = path.join(chaptersDir, name)
      if (!isDirectory(chapterDir)) continue
      totalChapters += 1
      const chapterNumber = Number(name)
      if (chapterNumber > maxChapter) maxChapter = chapterNumber

      const textPath = path.join(chapterDir, 'text.md')
      if (existsSync(textPath)) {
        try {
          totalWords += readFileSync(textPath, 'utf-8').length
        } catch {
          // Ignore unreadable chapter text; stats are best-effort.
        }
      }
    }
  }

  const bookBibleDir = path.join(swarmDir, 'bookbible-drafts')
  const codexDir = path.join(swarmDir, 'codex')

  return {
    totalChapters,
    totalWords,
    hasBookBible: isDirectory(bookBibleDir) && safeReaddir(bookBibleDir).length > 0,
    hasCodex: isDirectory(codexDir) && safeReaddir(codexDir).some((name) => name.endsWith('.json')),
    currentChapter: maxChapter > 0 ? maxChapter : null,
  }
}

export function createBookshelfStore(options: BookshelfStoreOptions): BookshelfStore {
  function readShape(): BookshelfStoreShape {
    if (!existsSync(options.storePath)) return cloneShape(DEFAULT_SHAPE)
    try {
      const parsed = JSON.parse(readFileSync(options.storePath, 'utf-8')) as unknown
      const result = BookshelfStoreShapeSchema.safeParse(parsed)
      if (result.success) return result.data
    } catch {
      return cloneShape(DEFAULT_SHAPE)
    }
    return cloneShape(DEFAULT_SHAPE)
  }

  function writeShape(shape: BookshelfStoreShape): void {
    mkdirSync(path.dirname(options.storePath), { recursive: true })
    const tmpPath = `${options.storePath}.tmp`
    writeFileSync(tmpPath, `${JSON.stringify(shape, null, 2)}\n`, 'utf-8')
    renameSync(tmpPath, options.storePath)
  }

  function findByPathInShape(shape: BookshelfStoreShape, absPath: string): BookshelfStoreEntry | null {
    const normalized = path.resolve(absPath)
    return Object.values(shape.entries).find((entry) => path.resolve(entry.path) === normalized) ?? null
  }

  function applyUpsertMetadata(
    entry: BookshelfStoreEntry,
    input: UpsertInput,
    now: string,
  ): BookshelfStoreEntry {
    const stats = input.cachedStats ?? entry.cachedStats ?? DEFAULT_STATS
    return {
      ...entry,
      bookId: input.bookId,
      path: path.resolve(input.path),
      title: input.metadata.title,
      genre: input.metadata.genre,
      platform: input.metadata.platform,
      targetChapters: input.metadata.targetChapters,
      chapterWordCount: input.metadata.chapterWordCount,
      synopsis: input.metadata.synopsis,
      synopsisPhase: input.metadata.synopsisPhase,
      synopsisVersion: input.metadata.synopsisVersion,
      synopsisSource: input.metadata.synopsisSource,
      pendingSynopsisProposals: input.metadata.pendingSynopsisProposals,
      legacyBrief: input.metadata.legacyBrief,
      createdAt: input.metadata.createdAt ?? entry.createdAt,
      lastModifiedAt: bookJsonMtime(input.path) ?? entry.lastModifiedAt,
      lastScannedAt: now,
      cachedStats: stats,
      status: 'available',
      statusDetail: undefined,
    }
  }

  function createEntry(input: UpsertInput, now: string): BookshelfStoreEntry {
    const entryId = randomUUID()
    const createdAt = input.metadata.createdAt ?? now
    const lastOpenedAt = input.lastOpenedAt ?? input.metadata.createdAt ?? now
    return {
      entryId,
      bookId: input.bookId,
      path: path.resolve(input.path),
      title: input.metadata.title,
      genre: input.metadata.genre,
      platform: input.metadata.platform,
      targetChapters: input.metadata.targetChapters,
      chapterWordCount: input.metadata.chapterWordCount,
      synopsis: input.metadata.synopsis,
      synopsisPhase: input.metadata.synopsisPhase,
      synopsisVersion: input.metadata.synopsisVersion,
      synopsisSource: input.metadata.synopsisSource,
      pendingSynopsisProposals: input.metadata.pendingSynopsisProposals,
      legacyBrief: input.metadata.legacyBrief,
      createdAt,
      favorite: false,
      tags: [],
      lastOpenedAt,
      lastModifiedAt: bookJsonMtime(input.path) ?? now,
      lastScannedAt: now,
      cachedStats: input.cachedStats ?? DEFAULT_STATS,
      status: 'available',
    }
  }

  return {
    list() {
      const shape = readShape()
      return Object.values(shape.entries)
        .map(projectEntry)
        .sort((a, b) => {
          const sortA = a.sortOrder ?? Number.MAX_SAFE_INTEGER
          const sortB = b.sortOrder ?? Number.MAX_SAFE_INTEGER
          if (sortA !== sortB) return sortA - sortB
          return b.lastOpenedAt.localeCompare(a.lastOpenedAt)
        })
    },

    read(entryId) {
      return readShape().entries[entryId] ?? null
    },

    findByPath(absPath) {
      return findByPathInShape(readShape(), absPath)
    },

    findAllByBookId(bookId) {
      return Object.values(readShape().entries).filter((entry) => entry.bookId === bookId)
    },

    upsert(input) {
      const shape = readShape()
      const now = new Date().toISOString()
      const byPath = findByPathInShape(shape, input.path)
      if (byPath) {
        const action = byPath.bookId === input.bookId ? 'updated-metadata' : 'updated-path'
        shape.entries[byPath.entryId] = applyUpsertMetadata(byPath, input, now)
        writeShape(shape)
        return { entryId: byPath.entryId, action }
      }

      const entry = createEntry(input, now)
      shape.entries[entry.entryId] = entry
      writeShape(shape)
      return { entryId: entry.entryId, action: 'created' }
    },

    markOpened(entryId) {
      const shape = readShape()
      const entry = shape.entries[entryId]
      if (!entry) return
      shape.entries[entryId] = {
        ...entry,
        lastOpenedAt: new Date().toISOString(),
      }
      writeShape(shape)
    },

    updateMeta(entryId, patch) {
      const shape = readShape()
      const entry = shape.entries[entryId]
      if (!entry) return
      shape.entries[entryId] = {
        ...entry,
        ...(patch.favorite !== undefined ? { favorite: patch.favorite } : {}),
        ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        ...(patch.coverAccent !== undefined ? { coverAccent: patch.coverAccent } : {}),
        ...(patch.customCoverPath !== undefined ? { customCoverPath: patch.customCoverPath } : {}),
        ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
      }
      writeShape(shape)
    },

    remove(entryId) {
      const shape = readShape()
      delete shape.entries[entryId]
      writeShape(shape)
    },

    markMissing() {
      const shape = readShape()
      let changed = false
      for (const [entryId, entry] of Object.entries(shape.entries)) {
        if (!existsSync(entry.path) && entry.status !== 'missing') {
          shape.entries[entryId] = { ...entry, status: 'missing' }
          changed = true
        }
      }
      if (changed) writeShape(shape)
    },

    upsertMissing(input) {
      const shape = readShape()
      const existing = findByPathInShape(shape, input.path)
      if (existing) return { entryId: existing.entryId }

      const now = new Date().toISOString()
      const entryId = randomUUID()
      shape.entries[entryId] = {
        entryId,
        bookId: input.bookId,
        path: path.resolve(input.path),
        title: input.bookTitle,
        genre: input.genre,
        platform: input.platform,
        targetChapters: input.targetChapters,
        chapterWordCount: input.chapterWordCount,
        legacyBrief: input.brief,
        createdAt: input.lastOpenedAt,
        favorite: false,
        tags: [],
        lastOpenedAt: input.lastOpenedAt,
        lastModifiedAt: input.lastOpenedAt,
        lastScannedAt: now,
        cachedStats: DEFAULT_STATS,
        status: 'missing',
      }
      writeShape(shape)
      return { entryId }
    },

    raw() {
      return readShape()
    },
  }
}

export async function discoverBooks(
  opts: DiscoverOptions,
  store: BookshelfStore,
): Promise<BookshelfDiscoveryCandidate[]> {
  const maxDepth = opts.maxDepth ?? 3
  const followSymlinks = opts.followSymlinks ?? false
  const rootPath = path.resolve(opts.rootPath)
  const candidates: BookshelfDiscoveryCandidate[] = []
  const visited = new Set<string>()

  async function walk(dir: string, depth: number): Promise<void> {
    if (opts.signal?.aborted || depth > maxDepth) return
    let realDir = dir
    try {
      if (followSymlinks) {
        realDir = await realpath(dir)
        if (visited.has(realDir)) return
        visited.add(realDir)
      } else if (lstatSync(dir).isSymbolicLink()) {
        return
      }
    } catch {
      return
    }

    const bookJsonPath = path.join(dir, SWARM_DIR, 'book.json')
    if (existsSync(bookJsonPath)) {
      candidates.push(candidateFromBookJson(bookJsonPath, store))
    }
    if (opts.signal?.aborted) return

    let entries: string[]
    try {
      entries = await readdir(dir)
    } catch {
      return
    }
    if (opts.signal?.aborted) return

    for (const name of entries) {
      if (opts.signal?.aborted) return
      if (name === SWARM_DIR) continue
      const child = path.join(dir, name)
      try {
        const childStat = followSymlinks ? await stat(child) : lstatSync(child)
        if (!childStat.isDirectory()) continue
        if (!followSymlinks && lstatSync(child).isSymbolicLink()) continue
        await walk(child, depth + 1)
      } catch {
        continue
      }
    }
  }

  await walk(rootPath, 0)
  return candidates
}

export function importBooks(paths: string[], store: BookshelfStore): BookshelfImportResponse {
  const imported: BookshelfEntry[] = []
  const skipped: Array<{ path: string; reason: string }> = []

  for (const inputPath of paths) {
    const normalized = normalizeImportPath(inputPath)
    if (normalized.status !== 'ok') {
      skipped.push({ path: inputPath, reason: normalized.reason })
      continue
    }

    const parsed = parseBookJsonLight(normalized.bookJsonPath)
    if (!parsed.ok) {
      skipped.push({ path: inputPath, reason: 'parse-error' })
      continue
    }

    const result = store.upsert({
      bookId: parsed.metadata.bookId,
      path: normalized.bookRoot,
      metadata: parsed.metadata,
      cachedStats: scanBookshelfStats(normalized.bookRoot) ?? DEFAULT_STATS,
      ...(parsed.metadata.createdAt !== undefined
        ? { lastOpenedAt: parsed.metadata.createdAt }
        : {}),
    })
    const entry = store.list().find((candidate) => candidate.entryId === result.entryId)
    if (entry) imported.push(entry)
  }

  return { imported, skipped }
}

function isDirectory(filePath: string): boolean {
  try {
    return existsSync(filePath) && statSync(filePath).isDirectory()
  } catch {
    return false
  }
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

function bookJsonMtime(bookRoot: string): string | null {
  try {
    return statSync(path.join(path.resolve(bookRoot), SWARM_DIR, 'book.json')).mtime.toISOString()
  } catch {
    return null
  }
}

function projectEntry(entry: BookshelfStoreEntry): BookshelfEntry {
  const synopsisSuggestion = entry.status === 'available'
    ? readSynopsisMigrationSuggestion(entry.path, entry.synopsis)
    : undefined
  const hasBookBible = entry.cachedStats?.hasBookBible ?? false
  const currentChapter = entry.cachedStats?.currentChapter ?? null
  const lifecyclePhase: SynopsisPhase = currentChapter !== null && currentChapter > 0
    ? 'canonical'
    : hasBookBible
      ? 'pre-chapter-one'
      : 'pre-bible'
  const synopsisPhase = laterSynopsisPhase(
    entry.synopsisPhase ?? 'pre-bible',
    lifecyclePhase,
  )
  const synopsisVersion = entry.synopsisVersion
    ?? (entry.synopsis?.length ? 1 : 0)
  const synopsisSource = entry.synopsisSource
    ?? (entry.synopsis?.length ? 'legacy' : undefined)
  return BookshelfEntrySchema.parse({
    ...entry,
    synopsisPhase,
    synopsisVersion,
    ...(synopsisSource ? { synopsisSource } : {}),
    totalChapters: entry.cachedStats?.totalChapters ?? 0,
    totalWords: entry.cachedStats?.totalWords ?? 0,
    hasBookBible,
    hasCodex: entry.cachedStats?.hasCodex ?? false,
    currentChapter,
    ...(synopsisSuggestion ? { synopsisSuggestion } : {}),
  })
}

function laterSynopsisPhase(
  first: SynopsisPhase,
  second: SynopsisPhase,
): SynopsisPhase {
  return SYNOPSIS_PHASE_RANK[first] >= SYNOPSIS_PHASE_RANK[second]
    ? first
    : second
}

function cloneShape(shape: BookshelfStoreShape): BookshelfStoreShape {
  return {
    schemaVersion: 1,
    entries: { ...shape.entries },
    discoveryRoots: [...shape.discoveryRoots],
  }
}

function candidateFromBookJson(
  bookJsonPath: string,
  store: BookshelfStore,
): BookshelfDiscoveryCandidate {
  const parsed = parseBookJsonLight(bookJsonPath)
  if (!parsed.ok) {
    return {
      bookJsonPath,
      alreadyIndexed: false,
      status: 'parse-error',
      errorDetail: parsed.error,
    }
  }

  const bookRoot = bookRootFromBookJsonPath(bookJsonPath)
  const byPath = store.findByPath(bookRoot)
  if (byPath) {
    return {
      bookJsonPath,
      alreadyIndexed: true,
      status: 'ok',
      metadata: parsed.metadata,
    }
  }

  const duplicate = store.findAllByBookId(parsed.metadata.bookId)[0]
  return {
    bookJsonPath,
    alreadyIndexed: false,
    status: duplicate ? 'duplicate' : 'ok',
    ...(duplicate ? { duplicateOf: duplicate.entryId } : {}),
    metadata: parsed.metadata,
  }
}

export function parseBookJsonLight(
  bookJsonPath: string,
): { ok: true; metadata: ParsedBookMetadata } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(readFileSync(bookJsonPath, 'utf-8')) as Record<string, unknown>
    const bookId = requireString(parsed, 'bookId')
    const title = requireString(parsed, 'bookTitle')
    const genre = requireString(parsed, 'genre')
    const platform = requireString(parsed, 'platform')
    const targetChapters = requirePositiveNumber(parsed, 'targetChapters')
    const chapterWordCount = requirePositiveNumber(parsed, 'chapterWordCount')
    const metadata: ParsedBookMetadata = {
      bookId,
      title,
      genre,
      platform,
      targetChapters,
      chapterWordCount,
      createdAt: typeof parsed['createdAt'] === 'string'
        ? parsed['createdAt']
        : bookJsonMtime(bookRootFromBookJsonPath(bookJsonPath)) ?? new Date().toISOString(),
    }
    if (typeof parsed['synopsis'] === 'string') metadata.synopsis = parsed['synopsis']
    if (parsed['synopsisState'] !== undefined) {
      const state = SynopsisStateSchema.parse(parsed['synopsisState'])
      const activeText = activeSynopsisVersion(state)?.text ?? ''
      if (activeText !== (metadata.synopsis ?? '')) {
        throw new Error('synopsis and synopsisState.activeVersion disagree')
      }
      metadata.synopsisPhase = state.phase
      metadata.synopsisVersion = state.activeVersion
      const active = activeSynopsisVersion(state)
      if (active) metadata.synopsisSource = active.source
      metadata.pendingSynopsisProposals = state.pendingProposals.length
    }
    if (typeof parsed['brief'] === 'string') metadata.legacyBrief = parsed['brief']
    return { ok: true, metadata }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return {
      ok: false,
      error: `invalid book.json: ${message}`,
    }
  }
}

function requireString(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`invalid book.json: ${key}`)
  }
  return value
}

function requirePositiveNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`invalid book.json: ${key}`)
  }
  return value
}

function normalizeImportPath(
  inputPath: string,
): { status: 'ok'; bookJsonPath: string; bookRoot: string } | { status: 'skip'; reason: string } {
  if (!existsSync(inputPath)) return { status: 'skip', reason: 'not-found' }
  try {
    const inputStat = statSync(inputPath)
    const bookJsonPath = inputStat.isDirectory()
      ? path.join(inputPath, SWARM_DIR, 'book.json')
      : inputPath
    if (!existsSync(bookJsonPath)) {
      return { status: 'skip', reason: 'missing-book-json' }
    }
    return {
      status: 'ok',
      bookJsonPath,
      bookRoot: bookRootFromBookJsonPath(bookJsonPath),
    }
  } catch {
    return { status: 'skip', reason: 'not-found' }
  }
}

function bookRootFromBookJsonPath(bookJsonPath: string): string {
  return path.resolve(path.dirname(path.dirname(bookJsonPath)))
}
