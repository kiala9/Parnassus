import { resolveDisplayChapterTag } from '@muses/writing-core'
import type { PlannerOutput } from '@muses/writing-agents'

export function resolvePlannerDisplayChapterTag(
  frontmatter: PlannerOutput['frontmatter'] | undefined,
  chapterSpecCandidate: PlannerOutput['chapterSpecCandidate'] | undefined,
  storedLegacyTag?: string | null,
  authoritativeChapterNumber?: number,
): string | undefined {
  const legacyTag = storedLegacyTag ?? undefined
  const chapterNumber = authoritativeChapterNumber
    ?? frontmatter?.chapter
    ?? chapterSpecCandidate?.chapterNumber
  return resolveDisplayChapterTag({
    ...(chapterNumber === undefined ? {} : { chapterNumber }),
    ...(chapterSpecCandidate?.narrativeFunctions === undefined
      ? {}
      : { narrativeFunctions: chapterSpecCandidate.narrativeFunctions }),
    ...(chapterSpecCandidate?.openingContractId === undefined
      ? {}
      : { openingContractId: chapterSpecCandidate.openingContractId }),
    ...(frontmatter?.isGoldenOpening === undefined
      ? {}
      : { isGoldenOpening: frontmatter.isGoldenOpening }),
    ...(legacyTag === undefined ? {} : { storedLegacyTag: legacyTag }),
  })
}
