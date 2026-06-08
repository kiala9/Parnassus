import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

interface ResolvedEntry {
  readonly fp: string
  readonly resolvedAt: string
}

interface ResolvedFile {
  readonly resolved: ResolvedEntry[]
}

function resolvedFilePath(bookRoot: string, chapter: number): string {
  return path.join(
    bookRoot,
    '.swarm',
    'chapters',
    String(chapter).padStart(4, '0'),
    'audit-resolved.json',
  )
}

function readResolvedEntries(bookRoot: string, chapter: number): ResolvedEntry[] {
  const file = resolvedFilePath(bookRoot, chapter)
  if (!existsSync(file)) return []
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf-8')) as Partial<ResolvedFile>
    if (!Array.isArray(parsed.resolved)) return []
    return parsed.resolved.filter((entry): entry is ResolvedEntry =>
      typeof entry?.fp === 'string' && typeof entry.resolvedAt === 'string',
    )
  } catch {
    return []
  }
}

function writeResolvedEntries(bookRoot: string, chapter: number, entries: readonly ResolvedEntry[]): void {
  const file = resolvedFilePath(bookRoot, chapter)
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify({ resolved: entries }, null, 2), 'utf-8')
  renameSync(tmp, file)
}

export function readResolvedFingerprints(bookRoot: string, chapter: number): Set<string> {
  return new Set(readResolvedEntries(bookRoot, chapter).map((entry) => entry.fp))
}

export function setResolvedFingerprint(
  bookRoot: string,
  chapter: number,
  fp: string,
  resolved: boolean,
  nowIso: string,
): Set<string> {
  const entries = readResolvedEntries(bookRoot, chapter)
  const existingIndex = entries.findIndex((entry) => entry.fp === fp)
  let nextEntries: ResolvedEntry[]

  if (resolved) {
    nextEntries = existingIndex >= 0 ? entries : [...entries, { fp, resolvedAt: nowIso }]
  } else {
    nextEntries = existingIndex >= 0
      ? entries.filter((entry) => entry.fp !== fp)
      : entries
  }

  writeResolvedEntries(bookRoot, chapter, nextEntries)
  return new Set(nextEntries.map((entry) => entry.fp))
}
