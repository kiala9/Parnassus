import { describe, it, expect } from 'vitest'
import type { RouterDecisionEvent } from '@muses/writing-contracts'
import { llmHealthToLine, routerDecisionToLine } from './LogsContext'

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

describe('llmHealthToLine (llm.health → renderer log line, LLM hardening T5)', () => {
  const base = {
    type: 'llm.health' as const,
    eventId: 'llmh-1',
    timestamp: '2026-07-03T14:32:21.000Z',
    bookId: 'book-1',
    agent: 'planner',
    stage: 'planning',
    provider: 'ocg',
    model: 'glm-5.2',
    state: 'connecting' as const,
    attempt: 1,
    maxAttempts: 5,
  }

  it('renders lifecycle transitions as info rows tagged llm.health', () => {
    const line = llmHealthToLine(base)
    expect(line).toMatchObject({ kind: 'text', level: 'info', src: 'llm.health', time: '14:32:21' })
    const text = line.kind === 'text' ? line.text : ''
    expect(text).toContain('planner')
    expect(text).toContain('连接中')
    expect(text).toContain('ocg::glm-5.2')
  })

  it('renders retrying as a warn row with the ratified copy string', () => {
    const line = llmHealthToLine({
      ...base,
      state: 'retrying',
      attempt: 2,
      classification: 'transient',
      reason: 'HTTP 429 too many requests',
      nextRetryMs: 4000,
    })
    expect(line).toMatchObject({ kind: 'text', level: 'warn' })
    const text = line.kind === 'text' ? line.text : ''
    expect(text).toContain('重试中 4s (2/5) · 429')
  })

  it('renders failed as an error row', () => {
    const line = llmHealthToLine({
      ...base,
      state: 'failed',
      classification: 'permanent',
      reason: 'HTTP 400 bad request',
    })
    expect(line).toMatchObject({ kind: 'text', level: 'error' })
    const text = line.kind === 'text' ? line.text : ''
    expect(text).toContain('请求失败 · 400')
  })
})
