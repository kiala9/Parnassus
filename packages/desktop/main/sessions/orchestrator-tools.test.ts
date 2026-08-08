import { describe, it, expect } from 'vitest'
import { ORCHESTRATOR_TOOLS, READ_TOOLS, isReadTool, modelSupportsTools, summarizeToolCall } from './orchestrator-tools'

describe('orchestrator-tools', () => {
  it('exposes plan, audit, oracle, and record* tools', () => {
    expect(ORCHESTRATOR_TOOLS.map((t) => t.name).sort()).toEqual([
      'audit',
      'oracle',
      'plan',
      'recordClue',
      'recordDecision',
      'recordSecret',
      'recordTaste',
    ])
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

  it('summarizeToolCall maps recordDecision → orchestrator', () => {
    const s = summarizeToolCall({ type: 'toolCall', id: 'c3', name: 'recordDecision', arguments: { text: '先写3章再改' } })
    expect(s.agent).toBe('orchestrator')
    expect(s.summary).toContain('先写3章再改')
  })

  it('summarizeToolCall maps recordTaste → orchestrator', () => {
    const s = summarizeToolCall({ type: 'toolCall', id: 'c4', name: 'recordTaste', arguments: { text: '少用比喻' } })
    expect(s.agent).toBe('orchestrator')
    expect(s.summary).toContain('少用比喻')
  })
})

describe('PM-4 read tools', () => {
  it('exposes read tools, all distinct from write tools', () => {
    const names = READ_TOOLS.map((t) => t.name)
    expect(names).toEqual(['getProjectContext', 'getFactsAbout', 'readBible', 'readHooksNear', 'getRecentDecisions', 'getTasteRules', 'getSecrets', 'readChapter', 'searchChapters'])
  })
  it('isReadTool classifies read vs write', () => {
    expect(isReadTool('getProjectContext')).toBe(true)
    expect(isReadTool('getTasteRules')).toBe(true)
    expect(isReadTool('getSecrets')).toBe(true)
    expect(isReadTool('readChapter')).toBe(true)
    expect(isReadTool('searchChapters')).toBe(true)
    expect(isReadTool('plan')).toBe(false)
    expect(isReadTool('audit')).toBe(false)
    expect(isReadTool('recordTaste')).toBe(false)
    expect(isReadTool('recordSecret')).toBe(false)
  })

  it('Ship 2: summarizeToolCall maps read tools to orchestrator labels', () => {
    const bible = summarizeToolCall({ type: 'toolCall', id: 'r1', name: 'readBible', arguments: {} })
    expect(bible.agent).toBe('orchestrator')
    expect(bible.summary).toContain('设定圣经')
    const chapter = summarizeToolCall({ type: 'toolCall', id: 'r2', name: 'readChapter', arguments: { chapter: 3 } })
    expect(chapter.agent).toBe('orchestrator')
    expect(chapter.summary).toContain('第 3 章')
    const search = summarizeToolCall({ type: 'toolCall', id: 'r3', name: 'searchChapters', arguments: { query: '黑衣人' } })
    expect(search.agent).toBe('orchestrator')
    expect(search.summary).toContain('黑衣人')
  })

  it('caps searchChapters limit in the public tool schema', () => {
    const search = READ_TOOLS.find((tool) => tool.name === 'searchChapters')
    const properties = (search?.parameters as {
      properties?: { limit?: { minimum?: number; maximum?: number } }
    } | undefined)?.properties
    expect(properties?.limit).toMatchObject({ minimum: 1, maximum: 20 })
  })
})

it("PM-5a: recordDecision is consent-gated, getRecentDecisions is read", () => {
  expect(ORCHESTRATOR_TOOLS.some((t) => t.name === "recordDecision")).toBe(true);
  expect(isReadTool("recordDecision")).toBe(false);
  expect(READ_TOOLS.some((t) => t.name === "getRecentDecisions")).toBe(true);
  expect(isReadTool("getRecentDecisions")).toBe(true);
});

it("PM-5b: recordTaste is consent-gated, getTasteRules is read", () => {
  expect(ORCHESTRATOR_TOOLS.some((t) => t.name === "recordTaste")).toBe(true);
  expect(isReadTool("recordTaste")).toBe(false);
  expect(READ_TOOLS.some((t) => t.name === "getTasteRules")).toBe(true);
  expect(isReadTool("getTasteRules")).toBe(true);
});

it('PM-6: recordSecret and recordClue are consent-gated with required fields', () => {
  const recordSecret = ORCHESTRATOR_TOOLS.find((t) => t.name === 'recordSecret')
  const recordClue = ORCHESTRATOR_TOOLS.find((t) => t.name === 'recordClue')
  expect(recordSecret).toBeDefined()
  expect(recordClue).toBeDefined()
  expect((recordSecret!.parameters as { required?: string[] }).required).toEqual(['text', 'revealChapter'])
  expect((recordClue!.parameters as { required?: string[] }).required).toEqual(['secretId', 'text', 'plantedChapter'])
})
