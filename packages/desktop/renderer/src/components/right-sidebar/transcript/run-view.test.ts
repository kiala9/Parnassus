import { describe, it, expect } from 'vitest'
import { reduceRunEvents, type RunView } from './run-view.js'
import type { RunMeta } from '@muses/writing-contracts'

const meta: RunMeta = {
  runId: 'r1', chapter: 12, bookId: 'b1', startedAt: 1000,
  status: 'completed', recordingComplete: true,
}

describe('reduceRunEvents — skeleton', () => {
  it('returns a RunView with runId/chapter/status from meta on empty events', () => {
    const v: RunView = reduceRunEvents([], meta)
    expect(v.runId).toBe('r1')
    expect(v.chapter).toBe(12)
    expect(v.status).toBe('completed')
    expect(v.recordingComplete).toBe(true)
    expect(v.stages).toEqual([])
    expect(v.unplacedIssues).toEqual([])
    expect(v.totals.issues).toEqual({ block: 0, warn: 0, info: 0 })
  })
})

describe('reduceRunEvents — stages + text', () => {
  it('builds a stage per stage-entered and concatenates text deltas into lines', () => {
    const v = reduceRunEvents([
      { type: 'run-started', t: 0, runId: 'r1', chapter: 12, bookId: 'b1' },
      { type: 'stage-entered', t: 10, stage: 'writing', agent: 'writer' },
      { type: 'delta', t: 20, stage: 'writing', agent: 'writer', kind: 'text', text: '夜色压下来，\n' },
      { type: 'delta', t: 30, stage: 'writing', agent: 'writer', kind: 'text', text: '街灯一盏盏亮起。' },
      { type: 'stage-exited', t: 40, stage: 'writing', model: 'm', tokens: { prompt: 1, completion: 2 }, cost: 0.01 },
    ], meta)
    expect(v.stages).toHaveLength(1)
    const s = v.stages[0]!
    expect(s.stage).toBe('writing')
    expect(s.agent).toBe('writer')
    expect(s.textLines).toEqual(['夜色压下来，', '街灯一盏盏亮起。'])
    expect(s.running).toBe(false)
    expect(s.meta).toEqual({ model: 'm', tokens: { prompt: 1, completion: 2 }, cost: 0.01, durationMs: undefined })
    expect(s.anchorId).toBe('stage-writing-0')
  })

  it('thinking deltas only increment count, never enter textLines', () => {
    const v = reduceRunEvents([
      { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer' },
      { type: 'delta', t: 1, stage: 'writing', agent: 'writer', kind: 'thinking', text: '我在想……' },
      { type: 'delta', t: 2, stage: 'writing', agent: 'writer', kind: 'text', text: '正文' },
    ], meta)
    const s = v.stages[0]!
    expect(s.textLines).toEqual(['正文'])
    expect(s.hasThinking).toBe(true)
    expect(s.thinkingTokens).toBeGreaterThan(0)
  })

  it('a delta with no prior stage-entered lazily opens its stage', () => {
    const v = reduceRunEvents([
      { type: 'delta', t: 0, stage: 'planning', agent: 'planner', kind: 'text', text: '纲要一' },
    ], meta)
    expect(v.stages[0]!.stage).toBe('planning')
    expect(v.stages[0]!.textLines).toEqual(['纲要一'])
  })
})
