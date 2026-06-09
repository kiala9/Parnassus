import { describe, it, expect } from 'vitest'
import { reduceRunEvents, CONTENT_PHASES, type RunView } from './run-view.js'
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

  it('allows staged archive metadata as a first-class run status', () => {
    const v = reduceRunEvents([], {
      ...meta,
      status: 'staged',
      staged: {
        reason: 'stage-error',
        phase: 'auditing',
        recoverable: true,
        availableActions: ['purge'],
      },
    })
    expect(v.status).toBe('staged')
    expect(v.staged).toMatchObject({
      reason: 'stage-error',
      phase: 'auditing',
      availableActions: ['purge'],
    })
  })

  it('folds run-staged archive events into the view', () => {
    const v = reduceRunEvents([
      {
        type: 'run-staged',
        t: 9,
        runId: 'r1',
        reason: 'contract-violation',
        phase: 'auditing',
        message: 'schema validation failed',
        recoverable: true,
        availableActions: ['purge'],
      },
    ], { ...meta, status: 'running' })
    expect(v.status).toBe('staged')
    expect(v.staged?.message).toBe('schema validation failed')
  })

  it('keeps purged archive events tombstoned when replaying older staged events', () => {
    const v = reduceRunEvents([
      {
        type: 'run-staged',
        t: 9,
        runId: 'r1',
        reason: 'user-cancelled',
        phase: 'writing',
        recoverable: true,
        availableActions: ['purge'],
      },
      {
        type: 'run-ended',
        t: 10,
        terminated: 'staged',
        totals: { tokens: { prompt: 1, completion: 2 }, cost: 0.03, durationMs: 900 },
      },
      {
        type: 'run-purged',
        t: 11,
        runId: 'r1',
        chapter: 12,
        purgedRefs: 1,
      },
    ], { ...meta, status: 'purged' })

    expect(v.status).toBe('purged')
    expect(v.staged).toBeUndefined()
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

  it('splits the common auditor and continuity auditor — same phase, different agent', () => {
    const v = reduceRunEvents([
      { type: 'delta', t: 1, stage: 'auditing', agent: 'auditor', kind: 'thinking', text: 'common' },
      { type: 'delta', t: 2, stage: 'auditing', agent: 'auditor-consistency', kind: 'thinking', text: 'continuity-much-longer' },
    ], meta)
    // The continuity audit's reasoning must NOT stack onto the common audit's
    // capsule (boss: "audit 已完成 but 思考还在涨, 是 Continuity 的手笔").
    expect(v.stages).toHaveLength(2)
    expect(v.stages[0]!.agent).toBe('auditor')
    expect(v.stages[1]!.agent).toBe('auditor-consistency')
    expect(v.stages[0]!.thinkingTokens).toBe('common'.length)
    expect(v.stages[1]!.thinkingTokens).toBe('continuity-much-longer'.length)
  })

  it('attaches the common audit-report to the auditor stage, not the continuity sidecar', () => {
    const v = reduceRunEvents([
      { type: 'delta', t: 1, stage: 'auditing', agent: 'auditor', kind: 'thinking', text: 'a' },
      { type: 'delta', t: 2, stage: 'auditing', agent: 'auditor-consistency', kind: 'thinking', text: 'continuity-still-going' },
      { type: 'audit-report', t: 3, report: { issues: [], overallScore: 90 } as never },
    ], meta)
    const common = v.stages.find((s) => s.agent === 'auditor')!
    const continuity = v.stages.find((s) => s.agent === 'auditor-consistency')!
    // The common report must settle the common auditor only — the continuity
    // sidecar must not inherit a "已完成" while its own reasoning is still streaming.
    expect(common.audit).toBeDefined()
    expect(continuity.audit).toBeUndefined()
  })

  it('a delta with no prior stage-entered lazily opens its stage', () => {
    const v = reduceRunEvents([
      { type: 'delta', t: 0, stage: 'planning', agent: 'planner', kind: 'text', text: '纲要一' },
    ], meta)
    expect(v.stages[0]!.stage).toBe('planning')
    expect(v.stages[0]!.textLines).toEqual(['纲要一'])
  })
})

describe('reduceRunEvents — gate-phase filtering', () => {
  it('CONTENT_PHASES contains exactly the 7 content-producing phases', () => {
    expect([...CONTENT_PHASES].sort()).toEqual(
      ['auditing', 'composing', 'extracting', 'planning', 'reconciling', 'revising', 'writing'].sort(),
    )
  })

  it('creates NO stage for gate / non-content stage-entered events', () => {
    const v = reduceRunEvents([
      { type: 'stage-entered', t: 0, stage: 'awaiting_plan', agent: 'awaiting_plan' },
      { type: 'stage-entered', t: 1, stage: 'awaiting_compose', agent: 'awaiting_compose' },
      { type: 'stage-entered', t: 2, stage: 'applying', agent: 'applying' },
      { type: 'stage-entered', t: 3, stage: 'completed', agent: 'completed' },
    ], meta)
    expect(v.stages).toEqual([])
  })

  it('still creates stages for content phases like writing / auditing', () => {
    const v = reduceRunEvents([
      { type: 'stage-entered', t: 0, stage: 'awaiting_write', agent: 'awaiting_write' },
      { type: 'stage-entered', t: 1, stage: 'writing', agent: 'writer' },
      { type: 'stage-entered', t: 2, stage: 'awaiting_audit', agent: 'awaiting_audit' },
      { type: 'stage-entered', t: 3, stage: 'auditing', agent: 'auditor' },
    ], meta)
    expect(v.stages.map((s) => s.stage)).toEqual(['writing', 'auditing'])
  })

  it('ignores stage-exited for non-content phases without throwing or mutating', () => {
    const v = reduceRunEvents([
      { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer' },
      { type: 'delta', t: 1, stage: 'writing', agent: 'writer', kind: 'text', text: 'L1' },
      { type: 'stage-entered', t: 2, stage: 'applying', agent: 'applying' },
      { type: 'stage-exited', t: 3, stage: 'applying', model: 'm', cost: 0.5 },
      { type: 'stage-exited', t: 4, stage: 'writing', model: 'm', tokens: { prompt: 1, completion: 2 }, cost: 0.01 },
    ], meta)
    expect(v.stages).toHaveLength(1)
    expect(v.stages[0]!.stage).toBe('writing')
    expect(v.stages[0]!.running).toBe(false)
    expect(v.stages[0]!.meta.cost).toBe(0.01)
  })

  it('defensively opens a stage when a delta arrives for an unopened content phase', () => {
    const v = reduceRunEvents([
      { type: 'delta', t: 0, stage: 'composing', agent: 'composer', kind: 'text', text: '上下文' },
    ], meta)
    expect(v.stages).toHaveLength(1)
    expect(v.stages[0]!.stage).toBe('composing')
    expect(v.stages[0]!.textLines).toEqual(['上下文'])
  })
})

import type { AuditReport } from '@muses/writing-contracts'

function report(issues: AuditReport['issues']): AuditReport {
  return {
    reportId: 'a1', generatedAt: '2026-01-01T00:00:00Z', chapter: 12,
    passed: false, issues, summary: 's',
    generatedBy: { agent: { name: 'auditor', version: '1' },
      promptRef: { agent: 'auditor', version: '1', language: 'zh', domain: 'webnovel' },
      model: 'm', provider: 'p' },
  }
}

describe('reduceRunEvents — audit + totals', () => {
  it('binds an exact-anchored issue to the audited (preceding writer) stage at its line', () => {
    const v = reduceRunEvents([
      { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer' },
      { type: 'delta', t: 1, stage: 'writing', agent: 'writer', kind: 'text', text: 'L1\nL2\nL3' },
      { type: 'stage-exited', t: 2, stage: 'writing' },
      { type: 'stage-entered', t: 3, stage: 'auditing', agent: 'auditor' },
      { type: 'audit-report', t: 4, report: report([
        { id: 'i1', severity: 'block', dimension: 'X', description: 'd', anchor: { line: 2, matchQuality: 'exact' } },
      ]) },
    ], meta)
    const writer = v.stages.find((s) => s.stage === 'writing')!
    expect(writer.inlineIssues).toHaveLength(1)
    expect(writer.inlineIssues[0]!.line).toBe(2)
    expect(v.totals.issues.block).toBe(1)
    expect(v.unplacedIssues).toHaveLength(0)
  })

  it('routes none / out-of-range anchors to unplacedIssues', () => {
    const v = reduceRunEvents([
      { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer' },
      { type: 'delta', t: 1, stage: 'writing', agent: 'writer', kind: 'text', text: 'only-one-line' },
      { type: 'stage-entered', t: 2, stage: 'auditing', agent: 'auditor' },
      { type: 'audit-report', t: 3, report: report([
        { id: 'n1', severity: 'warn', dimension: 'X', description: 'd', anchor: { matchQuality: 'none' } },
        { id: 'n2', severity: 'info', dimension: 'Y', description: 'e', anchor: { line: 99, matchQuality: 'exact' } },
      ]) },
    ], meta)
    expect(v.unplacedIssues).toHaveLength(2)
    expect(v.totals.issues.warn).toBe(1)
    expect(v.totals.issues.info).toBe(1)
  })

  it('run-ended sets status + totals', () => {
    const v = reduceRunEvents([
      { type: 'run-ended', t: 9, terminated: 'completed',
        totals: { tokens: { prompt: 3, completion: 4 }, cost: 0.05, durationMs: 900 } },
    ], { ...meta, status: 'running' })
    expect(v.status).toBe('completed')
    expect(v.totals.tokens).toEqual({ prompt: 3, completion: 4 })
    expect(v.totals.cost).toBe(0.05)
  })
})
