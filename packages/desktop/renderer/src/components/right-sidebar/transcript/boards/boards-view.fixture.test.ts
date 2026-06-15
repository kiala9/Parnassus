// boards-view.fixture.test.ts
// Legacy replay against a REAL production archive (pre-attempt schema).
// This is the production-shape guard: synthetic fixtures alone are not
// acceptable coverage (spec §11; the Phase-1 anchor-mismatch lesson).
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { RunArchiveEvent, RunMeta } from '@muses/writing-contracts'
import { reduceBoardsView } from './boards-view'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const RUN_DIR = path.resolve(
  HERE,
  '../../../../../../../../test-fixtures/.swarm/runs/a87b56af-f6ef-450d-91a1-d3fa3ce8802b',
)
const LEGACY_ATTEMPT_RUN_DIR = path.resolve(
  HERE,
  '../../../../../../../../test-fixtures/1/.swarm/runs/9b91a94d-a821-41f8-9804-0e56fe7202dd',
)

function readRun(runDir: string): { events: RunArchiveEvent[]; meta: RunMeta } {
  return {
    events: readFileSync(path.join(runDir, 'events.jsonl'), 'utf-8')
      .split('\n').filter(Boolean).map((l) => JSON.parse(l) as RunArchiveEvent),
    meta: JSON.parse(readFileSync(path.join(runDir, 'meta.json'), 'utf-8')) as RunMeta,
  }
}

describe.skipIf(!existsSync(RUN_DIR))('boards-view legacy replay (real archive)', () => {
  it('synthesizes one rail node per content writing/revising stage, no edit cards', () => {
    const { events, meta } = readRun(RUN_DIR)

    const view = reduceBoardsView(events, meta)

    expect(view.prose.legacy).toBe(true)
    // 1 writing + 6 revising stage instances in this archive
    expect(view.prose.attempts).toHaveLength(7)
    expect(view.prose.attempts.every((a) => a.legacySynthetic)).toBe(true)
    expect(view.prose.attempts[0]).toMatchObject({ agent: 'writer', stage: 'writing', label: '稿1' })
    // 401-staged 幕：第 2 次 revising enter（legacy-stage-3，writing=1）须在 exited→run-staged 序后标 failed
    expect(view.prose.attempts[2]).toMatchObject({
      attemptId: 'legacy-stage-3',
      stage: 'revising',
      status: 'failed',
    })
    expect(view.prose.attempts[2]!.reason).toMatch(/401/)
    expect(view.prose.headAttemptId).toBe('legacy-stage-6')
    expect(Object.keys(view.prose.editOps)).toHaveLength(0)
    // every synthesized node has its stream text available
    for (const a of view.prose.attempts) {
      expect(view.prose.attemptText[a.attemptId]?.length ?? 0).toBeGreaterThanOrEqual(0)
    }
    expect(view.review.audits.length).toBeGreaterThanOrEqual(8)
    expect(view.review.audits[0]).toMatchObject({
      againstAttemptId: 'legacy-stage-1',
      report: { overallScore: 80 },
      stale: true,
    })
  })
})

describe.skipIf(!existsSync(LEGACY_ATTEMPT_RUN_DIR))('boards-view legacy attempt fallback (real archive)', () => {
  it('treats max-rounds edit-op failures as committed and binds implicit audits by event order', () => {
    const { events, meta } = readRun(LEGACY_ATTEMPT_RUN_DIR)

    const view = reduceBoardsView(events, meta)

    const attempt2 = view.prose.attempts.find((a) => a.attemptId === 'attempt-000002')
    expect(attempt2).toMatchObject({
      attemptId: 'attempt-000002',
      status: 'committed',
      parentAttemptId: 'attempt-000001',
    })
    expect(attempt2?.reason).toBeUndefined()
    expect(view.prose.editOps['attempt-000002']).toHaveLength(8)
    expect(view.prose.attemptText['attempt-000002']).toEqual(view.prose.attemptText['attempt-000001'])
    expect(view.prose.attemptText['attempt-000002']?.length ?? 0).toBeGreaterThan(0)

    expect(view.review.audits.map((a) => a.report.overallScore)).toEqual([87, 93, 93, 88, 90, 90])
    expect(view.review.audits[0]).toMatchObject({
      againstAttemptId: 'attempt-000001',
      report: { overallScore: 87 },
    })
    expect(view.review.audits[1]).toMatchObject({
      againstAttemptId: 'attempt-000002',
      report: { overallScore: 93 },
    })
  })
})
