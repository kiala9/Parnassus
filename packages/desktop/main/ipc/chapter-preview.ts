import { stat } from 'node:fs/promises'
import { join } from 'node:path'

// bela #586 Fix C: source resolution for the Kanban prose preview.
//
// Legacy / migrated books store chapter dirs with mixed padding shapes:
// some early imports produced unpadded numeric names (e.g. `7`), most
// flows produce 4-digit padded names (e.g. `0007`). We prefer the
// padded form because that matches every current writer/migrator
// output; the unpadded form is purely a legacy-data fallback.
//
// If the committed text.md is missing, fall back to the in-progress
// draft at .swarm/drafts/<NNNN>/draft.md so cards for chapters that
// haven't been committed yet still show a prose preview rather than
// collapsing to the outline beat fallback.

export type ChapterPreviewSource = 'chapter-text' | 'draft'

export interface ChapterTextSource {
  readonly absPath: string
  readonly source: ChapterPreviewSource
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

export async function resolveChapterTextSource(
  bookRoot: string,
  chapter: number,
): Promise<ChapterTextSource | null> {
  if (!Number.isInteger(chapter) || chapter <= 0) {
    return null
  }
  const padded = String(chapter).padStart(4, '0')
  const unpadded = String(chapter)

  // 1. Padded committed text — current canonical layout.
  const paddedTextPath = join(bookRoot, '.swarm', 'chapters', padded, 'text.md')
  if (await isFile(paddedTextPath)) {
    return { absPath: paddedTextPath, source: 'chapter-text' }
  }

  // 2. Unpadded committed text — legacy-data shape only.
  if (unpadded !== padded) {
    const unpaddedTextPath = join(bookRoot, '.swarm', 'chapters', unpadded, 'text.md')
    if (await isFile(unpaddedTextPath)) {
      return { absPath: unpaddedTextPath, source: 'chapter-text' }
    }
  }

  // 3. In-progress draft fallback. Drafts are always padded.
  const draftPath = join(bookRoot, '.swarm', 'drafts', padded, 'draft.md')
  if (await isFile(draftPath)) {
    return { absPath: draftPath, source: 'draft' }
  }

  return null
}

export interface ChapterPreviewBody {
  readonly text: string
  readonly truncated: boolean
}

// Normalize a raw chapter body into a short preview that preserves
// paragraph structure for the renderer: split on blank-line boundaries
// (\n\n+), collapse interior whitespace within each paragraph to a
// single space, trim, drop empty paragraphs, then re-join with \n\n.
// Slice by Unicode code point across the whole joined text (so CJK
// ideographs and supplementary-plane characters each count as 1, not
// by UTF-16 units or bytes). Append a single ellipsis when truncation
// actually drops content — never when the input already fits.
//
// Paragraph boundaries are preserved so the Kanban card can render
// each paragraph as a separate <p>. The truncation cut may land
// mid-paragraph; the ellipsis is appended to the final rendered
// paragraph regardless.
//
// maxChars <= 0 is the "unlimited" sentinel: return the full normalized
// text with truncated=false and no ellipsis. The Kanban card renders
// the whole chapter body inside its own scroll region, so the renderer
// requests unlimited mode rather than a fixed-char preview summary.
export function buildChapterPreview(rawText: string, maxChars: number): ChapterPreviewBody {
  const paragraphs = rawText
    .split(/\n{2,}/u)
    .map((p) => p.replace(/\s+/gu, ' ').trim())
    .filter((p) => p.length > 0)

  if (paragraphs.length === 0) {
    return { text: '', truncated: false }
  }

  const normalized = paragraphs.join('\n\n')
  // Unlimited mode short-circuits before the code-point array is
  // built, so a 100k-char chapter doesn't allocate a 100k-element array
  // just to measure a cap it's going to ignore.
  if (maxChars <= 0) {
    return { text: normalized, truncated: false }
  }
  const codePoints = Array.from(normalized)
  if (codePoints.length <= maxChars) {
    return { text: normalized, truncated: false }
  }
  return { text: codePoints.slice(0, maxChars).join('') + '…', truncated: true }
}
