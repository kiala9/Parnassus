import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
} from 'node:fs'
import path from 'node:path'
import type { BookshelfCachedStats } from '@muses/writing-contracts'

const SWARM_DIR = '.swarm'
const CHAPTERS_DIR = 'chapters'
const PADDED_CHAPTER_RE = /^\d{4}$/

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
