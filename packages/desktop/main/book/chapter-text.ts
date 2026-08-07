import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Read a chapter's text.md by number. Path is built from the integer chapter
 * (no user-controlled path segment), so no traversal risk; '' on any error.
 *
 * Canonical home: extracted from ipc/editor-prompt-handlers.ts (Ship 2) so the
 * orchestrator read tools (readChapter / searchChapters) reuse the pipeline's
 * chapter reader instead of duplicating it.
 */
export function readChapterText(bookRoot: string, chapter: number): string {
  const padded = String(chapter).padStart(4, '0')
  try {
    return readFileSync(
      join(bookRoot, '.swarm', 'chapters', padded, 'text.md'),
      'utf-8',
    )
  } catch {
    return ''
  }
}

/** Committed chapter numbers under .swarm/chapters, ascending; [] on any error. */
export function listChapterNumbers(bookRoot: string): number[] {
  try {
    return readdirSync(join(bookRoot, '.swarm', 'chapters'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name))
      .map((entry) => Number(entry.name))
      .sort((a, b) => a - b)
  } catch {
    return []
  }
}
