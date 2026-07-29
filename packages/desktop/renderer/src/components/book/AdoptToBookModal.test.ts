import { describe, expect, it } from 'vitest'
import type {
  FoundationBriefV1,
  FoundationInterviewV1,
  Session,
} from '../../../../shared/session'
import { deriveBrief } from './AdoptToBookModal'

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: 'session-1',
    title: 'scratch',
    bookId: null,
    scope: 'scratch',
    systemPromptKey: 'scratch-brainstorm',
    createdAt: '2026-07-30T00:00:00.000Z',
    updatedAt: '2026-07-30T00:00:00.000Z',
    messages: [],
    events: [],
    ...overrides,
  }
}

describe('AdoptToBookModal Foundation Brief handoff', () => {
  it('uses the complete confirmed FoundationBrief without the legacy 1500-character truncation', () => {
    const narrative = `${'长线机制。'.repeat(400)}END-MARKER`
    const brief: FoundationBriefV1 = {
      version: 1,
      createdAt: '2026-07-30T00:00:00.000Z',
      sourceSummary: '来源摘要',
      narrativeSummary: narrative,
      anchors: [{
        key: 'premise_hook',
        label: '前提钩子',
        status: 'custom',
        value: '神迹是一笔会向普通人追缴的债务',
        reason: '冲突能自然扩张',
      }],
      negativePreferences: ['太常规'],
      unresolved: ['emotional_promise'],
    }
    const foundationInterview = {
      confirmedBrief: brief,
    } as unknown as FoundationInterviewV1
    const derived = deriveBrief(session({ foundationInterview }))
    expect(derived.length).toBeGreaterThan(1500)
    expect(derived).toContain('END-MARKER')
    expect(derived).toContain('神迹是一笔会向普通人追缴的债务')
    expect(derived).toContain('太常规')
    expect(derived).toContain('emotional_promise')
  })

  it('keeps the legacy truncated chat fallback when no Brief exists', () => {
    const derived = deriveBrief(session({
      messages: [{
        id: 'user-1',
        role: 'user',
        content: 'x'.repeat(1800),
        createdAt: '2026-07-30T00:00:00.000Z',
      }],
    }))
    expect(derived.endsWith('...')).toBe(true)
    expect(derived.length).toBe(1503)
  })
})
