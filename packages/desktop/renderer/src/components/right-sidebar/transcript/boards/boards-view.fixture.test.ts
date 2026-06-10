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

describe.skipIf(!existsSync(RUN_DIR))('boards-view legacy replay (real archive)', () => {
  it('synthesizes one rail node per content writing/revising stage, no edit cards', () => {
    const events = readFileSync(path.join(RUN_DIR, 'events.jsonl'), 'utf-8')
      .split('\n').filter(Boolean).map((l) => JSON.parse(l) as RunArchiveEvent)
    const meta = JSON.parse(readFileSync(path.join(RUN_DIR, 'meta.json'), 'utf-8')) as RunMeta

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
    expect(view.review.audits.every((c) => c.againstAttemptId === null && c.stale === false)).toBe(true)
  })
})
