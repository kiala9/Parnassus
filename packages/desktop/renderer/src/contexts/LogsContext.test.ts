import { describe, it, expect } from 'vitest'
import type { RouterDecisionEvent } from '@muses/writing-contracts'
import { routerDecisionToLine } from './LogsContext'

function makeEvent(over: Partial<RouterDecisionEvent> = {}): RouterDecisionEvent {
  return {
    type: 'router.decision',
    eventId: 'e1',
    timestamp: '2026-06-01T14:32:21.000Z',
    bookId: 'book-1',
    query: { agent: 'writer', chapterTag: '战斗' },
    resolved: { matched: true, provider: 'anthropic', model: 'claude-opus-4', temperature: 0.8 },
    reason: 'matched-route',
    ...over,
  } as RouterDecisionEvent
}

describe('routerDecisionToLine (router.decision → renderer log line)', () => {
  it('materializes a matched per-agent decision as an info line tagged router', () => {
    const line = routerDecisionToLine(makeEvent())
    expect(line).toMatchObject({ kind: 'text', level: 'info', src: 'router', time: '14:32:21' })
    const text = line.kind === 'text' ? line.text : ''
    expect(text).toContain('writer')
    expect(text).toContain('claude-opus-4')
    expect(text).toContain('战斗') // the beat that drove the matched route
  })

  it('marks a defaults-fallback decision as the default model (no beat)', () => {
    const line = routerDecisionToLine(
      makeEvent({
        query: { agent: 'planner' },
        resolved: { matched: false, provider: 'anthropic', model: 'claude-sonnet-4', temperature: 0.7 },
        reason: 'defaults-fallback',
      }),
    )
    const text = line.kind === 'text' ? line.text : ''
    expect(text).toContain('planner')
    expect(text).toContain('claude-sonnet-4')
    expect(text).toContain('默认')
  })
})
