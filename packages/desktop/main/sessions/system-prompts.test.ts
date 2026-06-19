import { describe, it, expect } from 'vitest'
import { buildProjectHeader, deriveBookTitle } from './system-prompts'
import { emptyRuntimeState, type RuntimeState } from '@muses/writing-contracts'
import type { NarrativeReadModel } from '@muses/writing-core'

function st(o: Partial<RuntimeState> = {}): RuntimeState { return { ...emptyRuntimeState(), ...o } }

describe('PM-4 project header', () => {
  it('deriveBookTitle uses storyFrame first line, falls back', () => {
    expect(deriveBookTitle(st({ bookBible: { storyFrame: '《灵脉纪元》少年逆袭', volumeMap: '', roles: '', bookRules: '', rawPendingHooks: '' } }))).toContain('灵脉纪元')
    expect(deriveBookTitle(st())).toBe('本书')
  })
  it('header includes title + current chapter + progress', () => {
    const s = st({ worldClock: { currentChapter: 8 }, bookBible: { storyFrame: '灵脉纪元', volumeMap: '', roles: '', bookRules: '', rawPendingHooks: '' },
      summaries: [{ chapter: 7, title: '雨夜', characters: [], events: 'x', kind: 'chapter' }] })
    const h = buildProjectHeader(s)
    expect(h).toContain('灵脉纪元')
    expect(h).toContain('第 8 章')
    expect(h).toContain('第 7 章')
  })
  it('blank state degrades without throwing', () => {
    expect(() => buildProjectHeader(st())).not.toThrow()
  })
  it('uses read-model summaries for codex-seeded progress when provided', () => {
    const s = st({
      codexSeeded: true,
      worldClock: { currentChapter: 6 },
      summaries: [{ chapter: 3, title: 'Legacy stale', characters: [], events: 'legacy', kind: 'chapter' }],
    })
    const readModel: NarrativeReadModel = {
      characters: [],
      hooks: [],
      secrets: [],
      summaries: [{ chapter: 5, title: 'Outline current', characters: [], events: 'outline', kind: 'chapter' }],
    }

    const h = buildProjectHeader(s, readModel)

    expect(h).toContain('第 5 章')
    expect(h).toContain('Outline current')
    expect(h).not.toContain('Legacy stale')
  })
  it('falls back to RuntimeState summaries when no read model is provided', () => {
    const s = st({
      codexSeeded: true,
      worldClock: { currentChapter: 6 },
      summaries: [{ chapter: 3, title: 'Legacy fallback', characters: [], events: 'legacy', kind: 'chapter' }],
    })

    const h = buildProjectHeader(s)

    expect(h).toContain('第 3 章')
    expect(h).toContain('Legacy fallback')
  })
})

it("PM-5a buildProjectHeader injects recent active decisions", () => {
  const state = { ...emptyRuntimeState(), worldClock: { currentChapter: 7 }, decisions: [
    { id: "d1", text: "反派改可悲", kind: "narrative" as const, status: "active" as const, decidedAtChapter: 6, sessionId: "s", createdAt: "2026-06-02T00:00:00Z" },
  ] };
  expect(buildProjectHeader(state)).toContain("反派改可悲");
});

it("PM-5a buildProjectHeader omits the line when no active decisions", () => {
  expect(buildProjectHeader(emptyRuntimeState())).not.toContain("近期已定决策");
});
