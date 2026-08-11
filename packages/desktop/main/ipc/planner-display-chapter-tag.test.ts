import { describe, expect, it } from 'vitest'

import { resolvePlannerDisplayChapterTag } from './planner-display-chapter-tag.js'

describe('resolvePlannerDisplayChapterTag', () => {
  it('prefers authoritative run chapter over model-written frontmatter for opening gating', () => {
    const tag = resolvePlannerDisplayChapterTag(
      {
        chapter: 1,
        goal: 'goal',
        isGoldenOpening: true,
        threadRefs: [],
        wordBudget: 3000,
      },
      undefined,
      undefined,
      40,
    )

    expect(tag).not.toBe('opening')
    expect(tag).toBeUndefined()
  })
})
