import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type {
  BookFileSnapshot,
  ChapterFileEntry,
  SettingFileEntry,
  TruthFileEntry,
} from '../../shared/ipc-contract'

const SETTING_SECTION_ORDER: ReadonlyArray<
  'storyFrame' | 'volumeMap' | 'roles' | 'bookRules' | 'pendingHooks'
> = ['storyFrame', 'volumeMap', 'roles', 'bookRules', 'pendingHooks']

/**
 * Scan `<bookRoot>/.swarm/` and return a structured snapshot for FilesDivision.
 *
 * Pure I/O: re-reads disk on every call. No caching, no event subscription.
 * Returns empty groups for a missing or empty `.swarm/` directory.
 */
export function scanBook(bookRoot: string, bookId: string): BookFileSnapshot {
  const swarmDir = join(bookRoot, '.swarm')
  const { chapters, truthFiles } = scanChaptersAndTruth(swarmDir)
  const settings = scanSettings(swarmDir)
  return {
    bookId,
    chapters,
    truthFiles,
    settings,
    scannedAt: new Date().toISOString(),
  }
}

function scanChaptersAndTruth(swarmDir: string): {
  chapters: ChapterFileEntry[]
  truthFiles: TruthFileEntry[]
} {
  const chaptersDir = join(swarmDir, 'chapters')
  const chapters: ChapterFileEntry[] = []
  const truthFiles: TruthFileEntry[] = []
  if (!existsSync(chaptersDir)) return { chapters, truthFiles }
  let legacyRunTitles: Map<number, string> | undefined
  const legacyRunTitle = (chapter: number): string | undefined => {
    legacyRunTitles ??= readCompletedRunChapterTitles(swarmDir)
    return legacyRunTitles.get(chapter)
  }
  const entries: Array<{ chapter: number; dirName: string }> = []
  for (const dirent of readdirSync(chaptersDir, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue
    const chapter = parseInt(dirent.name, 10)
    if (!Number.isFinite(chapter) || chapter <= 0) continue
    entries.push({ chapter, dirName: dirent.name })
  }
  entries.sort((a, b) => a.chapter - b.chapter)
  for (const { chapter, dirName } of entries) {
    const chapterDirAbs = join(chaptersDir, dirName)
    const textAbs = join(chapterDirAbs, 'text.md')
    const hasText = existsSync(textAbs)
    const title = readMetaChapterTitle(join(chapterDirAbs, 'meta.json'))
      ?? (hasText ? readChapterTitle(textAbs) ?? legacyRunTitle(chapter) : undefined)
    chapters.push({
      chapter,
      textPath: `.swarm/chapters/${dirName}/text.md`,
      hasText,
      byteCount: hasText ? statSync(textAbs).size : 0,
      ...(title ? { title } : {}),
    })
    const truthAbs = join(chapterDirAbs, 'truth.json')
    if (existsSync(truthAbs)) {
      truthFiles.push({
        chapter,
        filePath: `.swarm/chapters/${dirName}/truth.json`,
        byteCount: statSync(truthAbs).size,
      })
    }
  }
  return { chapters, truthFiles }
}

function readCompletedRunChapterTitles(swarmDir: string): Map<number, string> {
  const runsDir = join(swarmDir, 'runs')
  const chosen = new Map<number, { startedAt: number; title: string }>()
  if (!existsSync(runsDir)) return new Map()

  for (const dirent of readdirSync(runsDir, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue
    const runDir = join(runsDir, dirent.name)
    const meta = readCompletedRunMeta(join(runDir, 'meta.json'))
    if (!meta) continue
    const title = readWriterCheckpointTitle(join(runDir, 'checkpoints'))
    if (!title) continue
    const current = chosen.get(meta.chapter)
    if (!current || meta.startedAt >= current.startedAt) {
      chosen.set(meta.chapter, { startedAt: meta.startedAt, title })
    }
  }

  return new Map(Array.from(chosen, ([chapter, value]) => [chapter, value.title]))
}

function readCompletedRunMeta(metaAbs: string): { chapter: number; startedAt: number } | undefined {
  if (!existsSync(metaAbs)) return undefined
  try {
    const meta = asObject(JSON.parse(readFileSync(metaAbs, 'utf-8')))
    if (!meta) return undefined
    if (meta.status !== 'completed') return undefined
    const chapter = typeof meta.chapter === 'number' ? meta.chapter : NaN
    if (!Number.isFinite(chapter) || chapter <= 0) return undefined
    const startedAt = typeof meta.startedAt === 'number' && Number.isFinite(meta.startedAt)
      ? meta.startedAt
      : 0
    return { chapter, startedAt }
  } catch {
    return undefined
  }
}

function readWriterCheckpointTitle(checkpointsDir: string): string | undefined {
  if (!existsSync(checkpointsDir)) return undefined
  const attempts: Array<{ attempt: number; abs: string }> = []
  for (const dirent of readdirSync(checkpointsDir, { withFileTypes: true })) {
    if (!dirent.isFile()) continue
    const match = /^writing-attempt-(\d+)\.json$/.exec(dirent.name)
    if (!match?.[1]) continue
    attempts.push({ attempt: Number(match[1]), abs: join(checkpointsDir, dirent.name) })
  }
  attempts.sort((a, b) => a.attempt - b.attempt)

  let title: string | undefined
  for (const attempt of attempts) {
    title = readWriterCheckpointTitleFile(attempt.abs) ?? title
  }
  return title
}

function readWriterCheckpointTitleFile(checkpointAbs: string): string | undefined {
  try {
    const parsed = asObject(JSON.parse(readFileSync(checkpointAbs, 'utf-8')))
    if (!parsed) return undefined
    const checkpoint = asObject(parsed.checkpoint)
    if (typeof checkpoint?.status === 'string' && checkpoint.status !== 'completed') {
      return undefined
    }
    const product = asObject(parsed.product) ?? asObject(parsed.productJson)
    const title = typeof product?.chapterTitle === 'string' ? product.chapterTitle.trim() : ''
    return title.length > 0 ? title : undefined
  } catch {
    return undefined
  }
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function readMetaChapterTitle(metaAbs: string): string | undefined {
  if (!existsSync(metaAbs)) return undefined
  try {
    const meta = JSON.parse(readFileSync(metaAbs, 'utf-8')) as { title?: unknown }
    const title = typeof meta.title === 'string' ? meta.title.trim() : ''
    return title.length > 0 ? title : undefined
  } catch {
    return undefined
  }
}

/**
 * Cheap title extraction: read first 1024 bytes of text.md, find first
 * non-empty line, return its h1 text if it matches `# ...`. Pipeline writes
 * chapters with the chapter title as the leading h1 by convention.
 */
function readChapterTitle(textAbs: string): string | undefined {
  let fd: number | undefined
  try {
    fd = openSync(textAbs, 'r')
    const buf = Buffer.alloc(1024)
    const bytesRead = readSync(fd, buf, 0, 1024, 0)
    const head = buf.slice(0, bytesRead).toString('utf-8')
    for (const line of head.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const m = /^#\s+(.+)$/.exec(trimmed)
      const captured = m?.[1]?.trim()
      return captured && captured.length > 0 ? captured : undefined
    }
    return undefined
  } catch {
    return undefined
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

function scanSettings(swarmDir: string): SettingFileEntry[] {
  const out: SettingFileEntry[] = []
  // (1) bookbible virtual rows
  const indexPath = join(swarmDir, 'bookbible-drafts', 'index.json')
  if (existsSync(indexPath)) {
    try {
      const idx = JSON.parse(readFileSync(indexPath, 'utf-8')) as {
        finalIndex: number | null
      }
      if (typeof idx.finalIndex === 'number' && idx.finalIndex > 0) {
        const draftPath = join(swarmDir, 'bookbible-drafts', `draft-${idx.finalIndex}.json`)
        if (existsSync(draftPath)) {
          const draft = JSON.parse(readFileSync(draftPath, 'utf-8')) as {
            architectOutput?: Record<string, string>
          }
          const fields = draft.architectOutput ?? {}
          for (const section of SETTING_SECTION_ORDER) {
            const body = typeof fields[section] === 'string' ? fields[section] : ''
            out.push({
              kind: 'bookbible-section',
              section,
              draftIndex: idx.finalIndex,
              sourcePath: `.swarm/bookbible-drafts/draft-${idx.finalIndex}.json`,
              byteCount: body.length,
            })
          }
        }
      }
    } catch {
      // Malformed index.json — skip silently. UI will simply not show bookbible rows.
    }
  }
  // (2) top-level .swarm/*.md (legacy / future, alphabetical)
  if (existsSync(swarmDir)) {
    const tops: SettingFileEntry[] = []
    for (const dirent of readdirSync(swarmDir, { withFileTypes: true })) {
      if (!dirent.isFile()) continue
      if (dirent.name.startsWith('.')) continue
      const dot = dirent.name.lastIndexOf('.')
      if (dot < 0) continue
      const ext = dirent.name.slice(dot)
      if (ext !== '.md') continue
      const abs = join(swarmDir, dirent.name)
      tops.push({
        kind: 'top-md',
        filename: dirent.name,
        filePath: `.swarm/${dirent.name}`,
        byteCount: statSync(abs).size,
      })
    }
    tops.sort((a, b) => {
      if (a.kind !== 'top-md' || b.kind !== 'top-md') return 0
      return a.filename.localeCompare(b.filename)
    })
    out.push(...tops)
  }
  return out
}
