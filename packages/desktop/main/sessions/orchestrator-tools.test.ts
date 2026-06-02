import { describe, it, expect } from 'vitest'
import { ORCHESTRATOR_TOOLS, modelSupportsTools, summarizeToolCall } from './orchestrator-tools'

describe('orchestrator-tools', () => {
  it('exposes exactly plan and audit tools', () => {
    expect(ORCHESTRATOR_TOOLS.map((t) => t.name).sort()).toEqual(['audit', 'plan'])
  })

  it('modelSupportsTools gates by transport api (conservative default false)', () => {
    expect(modelSupportsTools('anthropic-messages')).toBe(true)
    expect(modelSupportsTools('some-unknown-api')).toBe(false)
  })

  it('summarizeToolCall renders a human summary for plan', () => {
    const s = summarizeToolCall({ type: 'toolCall', id: 'c1', name: 'plan', arguments: { chapterRange: '51-55', brief: 'x' } })
    expect(s.agent).toBe('planner')
    expect(s.summary).toContain('51-55')
  })

  it('summarizeToolCall maps audit → auditor', () => {
    const s = summarizeToolCall({ type: 'toolCall', id: 'c2', name: 'audit', arguments: { target: { kind: 'chapter', chapter: 5 } } })
    expect(s.agent).toBe('auditor')
  })
})
