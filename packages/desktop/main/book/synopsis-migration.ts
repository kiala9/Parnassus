import { bookBibleDraftStore } from '../sessions/bookbible-draft-store.js'
import {
  isFoundationV2Content,
  parseEditableFoundationContent,
} from '../../shared/bookbible-draft-content.js'

export interface SynopsisMigrationSuggestion {
  readonly text: string
  readonly source: 'story-frame-v1'
}

/**
 * Builds a read-only migration suggestion from the selected final V1 revision.
 * It deliberately ignores book.json.brief and every non-final draft.
 */
export function readSynopsisMigrationSuggestion(
  bookRoot: string,
  currentSynopsis: string | undefined,
): SynopsisMigrationSuggestion | undefined {
  if (currentSynopsis?.trim()) return undefined

  const index = bookBibleDraftStore.list(bookRoot)
  if (index.finalIndex === null) return undefined
  const draft = bookBibleDraftStore.read(bookRoot, index.finalIndex)
  if (!draft || draft.finalRevision === undefined) return undefined
  const revision = draft.revisions?.find(
    (candidate) => candidate.version === draft.finalRevision,
  )
  if (!revision) return undefined

  const content = parseEditableFoundationContent(revision.content)
  if (isFoundationV2Content(content)) return undefined
  const text = firstEffectiveParagraph(content.storyFrame)
  return text ? { text, source: 'story-frame-v1' } : undefined
}

export function firstEffectiveParagraph(storyFrame: string): string | undefined {
  const paragraphs = storyFrame
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph
      .split('\n')
      .map((line) => line
        .replace(/^\s{0,3}#{1,6}\s*/, '')
        .replace(/^\s*[-*+]\s+/, '')
        .replace(/^\s*>\s?/, '')
        .trim())
      .filter((line) => line.length > 0 && !/^`{3,}$/.test(line))
      .join(' '))
    .map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
    .filter((paragraph) =>
      paragraph.length >= 20
      && !/^(story\s*frame|故事框架|世界设定|主题|theme)$/i.test(paragraph),
    )

  return paragraphs[0]
}
