import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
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

const IGNORED_TOP_EXT = new Set(['.tmp', '.bak'])

/**
 * Scan `<bookRoot>/.swarm/` and return a structured snapshot for FilesDivision.
 *
 * Pure I/O: re-reads disk on every call. No caching, no event subscription.
 * Returns empty groups for a missing or empty `.swarm/` directory.
 */
export function scanBook(bookRoot: string, bookId: string): BookFileSnapshot {
  const swarmDir = join(bookRoot, '.swarm')
  const chapters = scanChapters(swarmDir)
  const truthFiles = scanTruthFiles(swarmDir, chapters)
  const settings = scanSettings(swarmDir)
  return {
    bookId,
    chapters,
    truthFiles,
    settings,
    scannedAt: new Date().toISOString(),
  }
}

function scanChapters(swarmDir: string): ChapterFileEntry[] {
  const chaptersDir = join(swarmDir, 'chapters')
  if (!existsSync(chaptersDir)) return []
  const entries: ChapterFileEntry[] = []
  for (const dirent of readdirSync(chaptersDir, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue
    const chapter = parseInt(dirent.name, 10)
    if (!Number.isFinite(chapter) || chapter <= 0) continue
    const textPath = `.swarm/chapters/${dirent.name}/text.md`
    const textAbs = join(swarmDir, 'chapters', dirent.name, 'text.md')
    const hasText = existsSync(textAbs)
    const byteCount = hasText ? statSync(textAbs).size : 0
    entries.push({ chapter, textPath, hasText, byteCount })
  }
  entries.sort((a, b) => a.chapter - b.chapter)
  return entries
}

function scanTruthFiles(swarmDir: string, chapters: ChapterFileEntry[]): TruthFileEntry[] {
  const out: TruthFileEntry[] = []
  for (const ch of chapters) {
    const truthAbs = join(swarmDir, 'chapters', String(ch.chapter).padStart(4, '0'), 'truth.json')
    if (!existsSync(truthAbs)) continue
    out.push({
      chapter: ch.chapter,
      filePath: `.swarm/chapters/${String(ch.chapter).padStart(4, '0')}/truth.json`,
      byteCount: statSync(truthAbs).size,
    })
  }
  return out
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
      if (IGNORED_TOP_EXT.has(ext)) continue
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
