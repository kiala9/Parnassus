import { describe, it, expect } from 'vitest'
import { ORCHESTRATOR_TOOLS, READ_TOOLS, isReadTool, modelSupportsTools, summarizeToolCall } from './orchestrator-tools'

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

describe('PM-4 read tools', () => {
  it('exposes 4 read tools, all distinct from plan/audit', () => {
    const names = READ_TOOLS.map((t) => t.name)
    expect(names).toEqual(['getProjectContext', 'getFactsAbout', 'readBible', 'readHooksNear'])
  })
  it('isReadTool classifies read vs write', () => {
    expect(isReadTool('getProjectContext')).toBe(true)
    expect(isReadTool('plan')).toBe(false)
    expect(isReadTool('audit')).toBe(false)
  })
})
