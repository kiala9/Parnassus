// boards-view.test.ts
// SYNTHETIC events — contract-constructed; replace/augment with a production
// recorder fixture after Ship 4 produces a real new-schema run (spec §11).
import { describe, it, expect } from 'vitest'
import type { RunArchiveEvent, RunMeta } from '@muses/writing-contracts'
import { reduceBoardsView } from './boards-view'

const META: RunMeta = {
  runId: 'r1', chapter: 21, bookId: 'b1', startedAt: 0,
  status: 'running', recordingComplete: true,
}

const ev = {
  attemptWorking(seq: number, attemptId: string, over: Record<string, unknown> = {}): RunArchiveEvent {
    return {
      type: 'draft-attempt', t: seq, runId: 'r1', chapter: 21, attemptId, seq,
      agent: 'writer', stage: 'writing', status: 'working', issueIds: [], ...over,
    } as RunArchiveEvent
  },
  attemptCommitted(seq: number, attemptId: string, revision: string, over: Record<string, unknown> = {}): RunArchiveEvent {
    return {
      type: 'draft-attempt', t: seq, runId: 'r1', chapter: 21, attemptId, seq,
      agent: 'writer', stage: 'writing', status: 'committed', revision, issueIds: [], ...over,
    } as RunArchiveEvent
  },
  attemptFailed(seq: number, attemptId: string, reason: string, over: Record<string, unknown> = {}): RunArchiveEvent {
    return {
      type: 'draft-attempt', t: seq, runId: 'r1', chapter: 21, attemptId, seq,
      agent: 'reviser', stage: 'revising', status: 'failed', reason,
      parentRevision: 'sha256:p', issueIds: [], ...over,
    } as RunArchiveEvent
  },
}

const editOp = (seq: number, opId: string, state: string, over: Record<string, unknown> = {}): RunArchiveEvent => ({
  type: 'edit-op', t: seq, runId: 'r1', stage: 'revising', agent: 'reviser',
  attemptId: 'attempt-000002', attempt: 2, opId, seq, state,
  tool: 'replace_range', issueIds: ['issue-1'], summary: '补过渡',
  range: { baselineRevision: 'sha256:a', charStart: 10, charEnd: 20, lineStart: 3, lineEnd: 4 },
  oldSnippet: '旧', newSnippet: '新', stats: { added: 1, removed: 1 },
  ...over,
} as RunArchiveEvent)

describe('boards-view attempt rail', () => {
  it('opens a node on working and seals it in place on committed', () => {
    const view = reduceBoardsView([
      ev.attemptWorking(0, 'attempt-000001'),
      ev.attemptCommitted(1, 'attempt-000001', 'sha256:a'),
    ], META)

    expect(view.prose.legacy).toBe(false)
    expect(view.prose.attempts).toHaveLength(1)
    expect(view.prose.attempts[0]).toMatchObject({
      attemptId: 'attempt-000001', status: 'committed', revision: 'sha256:a',
      agent: 'writer', label: '稿1',
    })
    expect(view.prose.headAttemptId).toBe('attempt-000001')
  })

  it('greys failed attempts with reason and does not move the head', () => {
    const view = reduceBoardsView([
      ev.attemptWorking(0, 'attempt-000001'),
      ev.attemptCommitted(1, 'attempt-000001', 'sha256:a'),
      ev.attemptWorking(2, 'attempt-000002', { agent: 'reviser', stage: 'revising', parentAttemptId: 'attempt-000001', parentRevision: 'sha256:a' }),
      ev.attemptFailed(3, 'attempt-000002', 'guard_failed', { parentAttemptId: 'attempt-000001' }),
    ], META)

    expect(view.prose.attempts.map((a) => a.status)).toEqual(['committed', 'failed'])
    expect(view.prose.attempts[1]).toMatchObject({ reason: 'guard_failed', label: '稿2' })
    expect(view.prose.headAttemptId).toBe('attempt-000001')
  })

  it('numbers labels by rail position and a committed reviser attempt becomes head', () => {
    const view = reduceBoardsView([
      ev.attemptCommitted(0, 'attempt-000001', 'sha256:a'),
      ev.attemptCommitted(1, 'attempt-000002', 'sha256:b', {
        agent: 'reviser', stage: 'revising',
        parentAttemptId: 'attempt-000001', parentRevision: 'sha256:a',
      }),
    ], META)

    expect(view.prose.attempts.map((a) => a.label)).toEqual(['稿1', '稿2'])
    expect(view.prose.headAttemptId).toBe('attempt-000002')
  })
})

describe('boards-view edit-op cards', () => {
  it('updates a card in place across proposed → applied (single card, stable opId)', () => {
    const view = reduceBoardsView([
      ev.attemptCommitted(0, 'attempt-000001', 'sha256:a'),
      ev.attemptWorking(1, 'attempt-000002', { agent: 'reviser', stage: 'revising', parentAttemptId: 'attempt-000001', parentRevision: 'sha256:a' }),
      editOp(2, 'op-000001', 'proposed'),
      editOp(3, 'op-000001', 'applied'),
    ], META)

    const cards = view.prose.editOps['attempt-000002']!
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({ opId: 'op-000001', state: 'applied', seq: 2 })
  })

  it('groups cards by attemptId ordered by first-seen seq', () => {
    const view = reduceBoardsView([
      ev.attemptWorking(0, 'attempt-000002', { agent: 'reviser', stage: 'revising', parentRevision: 'sha256:a' }),
      editOp(1, 'op-000001', 'applied'),
      editOp(2, 'op-000002', 'applied', { summary: '删冗句', tool: 'delete' }),
      editOp(3, 'op-000003', 'failed', { error: { code: 'old_text_mismatch', message: '前置不符' } }),
    ], META)

    const cards = view.prose.editOps['attempt-000002']!
    expect(cards.map((c) => c.opId)).toEqual(['op-000001', 'op-000002', 'op-000003'])
    expect(cards[2]).toMatchObject({ state: 'failed', error: { code: 'old_text_mismatch' } })
  })
})

const stage = (t: number, s: string, agent: string): RunArchiveEvent =>
  ({ type: 'stage-entered', t, stage: s, agent } as RunArchiveEvent)
const delta = (t: number, s: string, agent: string, kind: 'text' | 'thinking', text: string): RunArchiveEvent =>
  ({ type: 'delta', t, stage: s, agent, kind, text } as RunArchiveEvent)
const audit = (t: number): RunArchiveEvent =>
  ({
    type: 'audit-report', t,
    report: {
      reportId: `a${t}`, generatedAt: '', chapter: 21, passed: false, issues: [], summary: '',
      generatedBy: {
        agent: { name: 'auditor', version: '1' },
        promptRef: { agent: 'auditor', version: '1', language: 'zh', domain: 'webnovel' },
        model: 'm', provider: 'p',
      },
    },
  } as unknown as RunArchiveEvent)
const auditForAttempt = (t: number, attemptId: string): RunArchiveEvent =>
  ({ ...audit(t), attemptId } as RunArchiveEvent)

describe('boards-view routing + stale + camera', () => {
  it('routes plan/review stages to their boards and keeps concurrent same-phase agents separate', () => {
    const view = reduceBoardsView([
      stage(0, 'planning', 'planner'),
      delta(1, 'planning', 'planner', 'text', '目标…'),
      stage(2, 'auditing', 'auditor'),
      delta(3, 'auditing', 'auditor', 'thinking', 'AAAA'),
      delta(4, 'auditing', 'auditor-consistency', 'thinking', 'BBBB'),
    ], META)

    expect(view.plan.blocks).toHaveLength(1)
    expect(view.plan.blocks[0]!.textLines).toEqual(['目标…'])
    expect(view.review.blocks.map((b) => b.agent)).toEqual(['auditor', 'auditor-consistency'])
    expect(view.review.blocks[0]!.thinkingTokens).toBe(4)
    expect(view.review.blocks[1]!.thinkingTokens).toBe(4)
  })

  it('accumulates writing stream into the working attempt text', () => {
    const view = reduceBoardsView([
      ev.attemptWorking(0, 'attempt-000001'),
      stage(1, 'writing', 'writer'),
      delta(2, 'writing', 'writer', 'text', '夜色\n压下来'),
    ], META)

    expect(view.prose.streamingAttemptId).toBe('attempt-000001')
    expect(view.prose.attemptText['attempt-000001']).toEqual(['夜色', '压下来'])
  })

  it('stamps audits with the head at landing time and marks them stale after a new head', () => {
    const view = reduceBoardsView([
      ev.attemptCommitted(0, 'attempt-000001', 'sha256:a'),
      audit(1),
      ev.attemptCommitted(2, 'attempt-000002', 'sha256:b', { agent: 'reviser', stage: 'revising', parentRevision: 'sha256:a' }),
      audit(3),
    ], META)

    expect(view.review.audits[0]).toMatchObject({ againstAttemptId: 'attempt-000001', stale: true })
    expect(view.review.audits[1]).toMatchObject({ againstAttemptId: 'attempt-000002', stale: false })
  })

  it('prefers explicit audit attemptId over the current head', () => {
    const view = reduceBoardsView([
      ev.attemptCommitted(0, 'attempt-000001', 'sha256:a'),
      ev.attemptCommitted(1, 'attempt-000002', 'sha256:b', { agent: 'reviser', stage: 'revising', parentRevision: 'sha256:a' }),
      auditForAttempt(2, 'attempt-000001'),
    ], META)

    expect(view.review.audits[0]).toMatchObject({ againstAttemptId: 'attempt-000001', stale: true })
  })

  it('binds legacy audits without attemptId to the latest committed attempt by event order', () => {
    const view = reduceBoardsView([
      stage(0, 'writing', 'writer'),
      stageExited(1, 'writing'),
      audit(2),
    ], META)

    expect(view.review.audits[0]).toMatchObject({ againstAttemptId: 'legacy-stage-1', stale: false })
  })

  it('camera hint follows the owning board of the latest content stage', () => {
    const events = [stage(0, 'planning', 'planner'), stage(1, 'writing', 'writer'), stage(2, 'extracting', 'extractor')]
    expect(reduceBoardsView(events.slice(0, 1), META).camera.liveBoard).toBe('plan')
    expect(reduceBoardsView(events.slice(0, 2), META).camera.liveBoard).toBe('prose')
    expect(reduceBoardsView(events, META).camera.liveBoard).toBe('review')
  })
})

const stageExited = (t: number, s: string): RunArchiveEvent =>
  ({ type: 'stage-exited', t, stage: s } as RunArchiveEvent)
const runStaged = (t: number, phase: string, over: Record<string, unknown> = {}): RunArchiveEvent =>
  ({
    type: 'run-staged', t, runId: 'r1', reason: 'stage-error', phase,
    recoverable: true, availableActions: ['resume', 'retry', 'purge'],
    ...over,
  } as RunArchiveEvent)
const stageResume = (t: number, stage: string): RunArchiveEvent =>
  ({ type: 'stage-resume-started', t, runId: 'r1', stage, attempt: 2, degraded: false } as RunArchiveEvent)

describe('boards-view legacy prose delta fallback', () => {
  it('opens a synthetic writing attempt when writing deltas arrive without stage-entered', () => {
    const view = reduceBoardsView([
      delta(0, 'writing', 'writer', 'text', '夜色'),
      delta(1, 'writing', 'writer', 'text', '沉沉'),
    ], META)

    expect(view.prose.attempts).toHaveLength(1)
    expect(view.prose.attempts[0]).toMatchObject({
      attemptId: 'legacy-stage-1', status: 'working', stage: 'writing', legacySynthetic: true,
    })
    expect(view.prose.attemptText['legacy-stage-1']).toEqual(['夜色沉沉'])
  })

  it('opens a synthetic revising attempt for revising deltas without stage-entered', () => {
    const view = reduceBoardsView([
      delta(0, 'revising', 'reviser', 'text', '修订'),
    ], META)

    expect(view.prose.attempts[0]).toMatchObject({
      attemptId: 'legacy-stage-1', stage: 'revising', status: 'working', legacySynthetic: true,
    })
    expect(view.prose.attemptText['legacy-stage-1']).toEqual(['修订'])
  })

  it('keeps the delta-opened node when stage-entered arrives later for the same stage', () => {
    const view = reduceBoardsView([
      delta(0, 'writing', 'writer', 'text', 'A'),
      stage(1, 'writing', 'writer'),
      delta(2, 'writing', 'writer', 'text', 'B'),
    ], META)

    expect(view.prose.attempts).toHaveLength(1)
    expect(view.prose.attemptText['legacy-stage-1']).toEqual(['AB'])
  })

  // boss bug 2026-06-10 二报: live writer stream invisible until extractor.
  // The synthetic legacy attempt never claimed streamingAttemptId, so the
  // follow viewport (streaming → working reviser → head) resolved to nothing
  // and the board showed 暂无正文 while text was already buffered.
  it('marks the working synthetic attempt as streaming so the live viewport can follow it', () => {
    const view = reduceBoardsView([
      stage(0, 'writing', 'writer'),
      delta(1, 'writing', 'writer', 'text', '雨水从窑顶裂缝滴下来'),
    ], META)

    expect(view.prose.streamingAttemptId).toBe('legacy-stage-1')
    expect(view.prose.attemptText['legacy-stage-1']).toEqual(['雨水从窑顶裂缝滴下来'])
  })

  it('clears streaming when the synthetic attempt commits on stage-exited', () => {
    const view = reduceBoardsView([
      stage(0, 'writing', 'writer'),
      delta(1, 'writing', 'writer', 'text', '正文'),
      stageExited(2, 'writing'),
    ], META)

    expect(view.prose.streamingAttemptId).toBeNull()
    expect(view.prose.headAttemptId).toBe('legacy-stage-1')
  })

  it('clears streaming when the active synthetic attempt fails on run-staged', () => {
    const view = reduceBoardsView([
      stage(0, 'writing', 'writer'),
      delta(1, 'writing', 'writer', 'text', '正文'),
      runStaged(2, 'writing', { message: 'provider exploded' }),
    ], META)

    expect(view.prose.streamingAttemptId).toBeNull()
    expect(view.prose.attempts[0]).toMatchObject({ status: 'failed' })
  })
})

describe('boards-view legacy run-staged接棒', () => {
  it('marks closed legacy revising failed and rolls head back when run-staged follows stage-exited', () => {
    const view = reduceBoardsView([
      stage(0, 'writing', 'writer'),
      stageExited(1, 'writing'),
      stage(2, 'revising', 'reviser'),
      stageExited(3, 'revising'),
      runStaged(4, 'revising', { message: '401 auth failed' }),
    ], META)

    expect(view.prose.attempts).toHaveLength(2)
    expect(view.prose.attempts[0]).toMatchObject({ attemptId: 'legacy-stage-1', status: 'committed', stage: 'writing' })
    expect(view.prose.attempts[1]).toMatchObject({
      attemptId: 'legacy-stage-2', status: 'failed', stage: 'revising', reason: '401 auth failed',
    })
    expect(view.prose.headAttemptId).toBe('legacy-stage-1')
    expect(view.status).toBe('staged')
  })
})

describe('boards-view resume/retry', () => {
  it('clears staged and returns to running on stage-resume-started', () => {
    const stagedMeta: RunMeta = {
      ...META,
      status: 'staged',
      staged: {
        reason: 'stage-error',
        phase: 'revising',
        recoverable: true,
        availableActions: ['resume', 'retry', 'purge'],
      },
    }
    const view = reduceBoardsView([
      runStaged(0, 'revising'),
      stageResume(1, 'revising'),
      stage(2, 'revising', 'reviser'),
    ], stagedMeta)

    expect(view.status).toBe('running')
    expect(view.staged).toBeUndefined()
  })
})

describe('boards-view review timeline keys', () => {
  // boss bug 2026-06-12: 审读页时间流乱序。Live drawer sessions mix two t
  // units — archive-seeded events carry run-relative ms, live-folded events
  // carry the IPC seq counter — so sorting the review timeline by raw `t`
  // shoved the archived round-1 audit below live rounds 2-3. Ordering keys
  // must come from reduce position, never from `t`.
  it('stamps blocks and audits with reduce-position keys even when ms and seq t units mix', () => {
    const view = reduceBoardsView([
      stage(180_000, 'auditing', 'auditor'), // archive seed: t in ms
      audit(190_000),
      stageExited(200_000, 'auditing'),
      stage(412, 'auditing', 'auditor'), // live tail: t = ipc seq counter
      audit(413),
      stageExited(414, 'auditing'),
    ], META)

    expect(view.review.blocks).toHaveLength(2)
    expect(view.review.audits).toHaveLength(2)
    // round-1 audit must sort between round-1 and round-2 blocks
    expect(view.review.blocks[0]!.t).toBeLessThan(view.review.audits[0]!.seq)
    expect(view.review.audits[0]!.seq).toBeLessThan(view.review.blocks[1]!.t)
    expect(view.review.blocks[1]!.t).toBeLessThan(view.review.audits[1]!.seq)
  })

  it('re-entering a stage closes the previous still-running block (resume replay leak)', () => {
    const view = reduceBoardsView([
      stage(0, 'auditing', 'auditor'),
      stage(1, 'auditing', 'auditor'), // resume re-entry, exit never recorded
    ], META)

    expect(view.review.blocks.map((b) => b.running)).toEqual([false, true])
  })

  it('stage-exited closes every running block of that stage, not just the last', () => {
    const view = reduceBoardsView([
      stage(0, 'auditing', 'auditor'),
      delta(1, 'auditing', 'auditor-consistency', 'thinking', 'BB'), // concurrent agent block
      stageExited(2, 'auditing'),
    ], META)

    expect(view.review.blocks).toHaveLength(2)
    expect(view.review.blocks.map((b) => b.running)).toEqual([false, false])
  })
})

describe('boards-view interleaved concurrent-agent deltas', () => {
  // boss bug 2026-07-02: 切换 auditor 重试后思考 UI 碎成几百个小块。Two
  // concurrent off-phase extraction chains (old orphan + retry relaunch)
  // interleave extractor/reconciler deltas chunk by chunk; the single
  // review cursor opened a new block on every (stage, agent) flip.
  it('rebinds interleaved off-phase chain deltas to their running blocks instead of splitting', () => {
    const view = reduceBoardsView([
      delta(0, 'reconciling', 'reconciler', 'thinking', 'AA'),
      delta(1, 'extracting', 'extractor', 'thinking', 'BB'),
      delta(2, 'reconciling', 'reconciler', 'thinking', 'CC'),
      delta(3, 'extracting', 'extractor', 'thinking', 'DD'),
      delta(4, 'reconciling', 'reconciler', 'text', '对账A'),
      delta(5, 'extracting', 'extractor', 'text', '抽取B'),
      delta(6, 'reconciling', 'reconciler', 'text', '·续'),
    ], META)

    expect(view.review.blocks).toHaveLength(2)
    expect(view.review.blocks.map((b) => b.agent)).toEqual(['reconciler', 'extractor'])
    expect(view.review.blocks[0]!.thinkingTokens).toBe(4)
    expect(view.review.blocks[1]!.thinkingTokens).toBe(4)
    expect(view.review.blocks[0]!.textLines).toEqual(['对账A·续'])
    expect(view.review.blocks[1]!.textLines).toEqual(['抽取B'])
  })

  it('does not rebind into blocks already closed by stage-exited', () => {
    const view = reduceBoardsView([
      delta(0, 'extracting', 'extractor', 'thinking', 'AA'),
      delta(1, 'reconciling', 'reconciler', 'thinking', 'BB'),
      stageExited(2, 'extracting'),
      delta(3, 'extracting', 'extractor', 'thinking', 'CC'), // second chain, first already closed
    ], META)

    expect(view.review.blocks.map((b) => `${b.agent}:${b.running ? 'run' : 'done'}`))
      .toEqual(['extractor:done', 'reconciler:run', 'extractor:run'])
  })

  it('rebinds interleaved plan-board deltas the same way', () => {
    const view = reduceBoardsView([
      delta(0, 'planning', 'planner', 'thinking', 'AA'),
      delta(1, 'composing', 'composer', 'thinking', 'BB'),
      delta(2, 'planning', 'planner', 'text', '大纲'),
    ], META)

    expect(view.plan.blocks).toHaveLength(2)
    expect(view.plan.blocks[0]!.textLines).toEqual(['大纲'])
  })
})

describe('boards-view fault log', () => {
  // vune v4.1 (streaming/2026-07-02-staged-error-presentation.md E1/E8):
  // every run-staged event is a fault entry — the modal renders the full
  // history, the ticker renders the latest.
  it('accumulates one fault per run-staged with phase/reason/message', () => {
    const view = reduceBoardsView([
      stage(0, 'auditing', 'auditor'),
      runStaged(1, 'auditing', { message: 'PiAiProviderError: usage limit' }),
      stageResume(2, 'auditing'),
      stage(3, 'auditing', 'auditor'),
      runStaged(4, 'extracting', { message: 'extractJsonObject: no JSON object found in input' }),
    ], META)

    expect(view.faults).toEqual([
      {
        seq: expect.any(Number), kind: 'staged', phase: 'auditing',
        reason: 'stage-error', message: 'PiAiProviderError: usage limit',
      },
      {
        seq: expect.any(Number), kind: 'staged', phase: 'extracting',
        reason: 'stage-error', message: 'extractJsonObject: no JSON object found in input',
      },
    ])
    expect(view.faults[0]!.seq).toBeLessThan(view.faults[1]!.seq)
  })

  it('records message-less faults (manual-pause) without a message key', () => {
    const view = reduceBoardsView([
      runStaged(0, 'awaiting_decisions', { reason: 'manual-pause' }),
    ], META)

    expect(view.faults).toEqual([
      { seq: expect.any(Number), kind: 'staged', phase: 'awaiting_decisions', reason: 'manual-pause' },
    ])
  })

  it('passes through the wall-clock stamp when the event carries one (Ship 2a)', () => {
    const view = reduceBoardsView([
      runStaged(0, 'auditing', { message: 'boom', at: 1782993814559 }),
    ], META)

    expect(view.faults[0]).toMatchObject({ at: 1782993814559 })
  })
})

describe('boards-view ordering contract', () => {
  it('shuffled live events, re-sorted by seq, reduce to an identical view', () => {
    const ordered: RunArchiveEvent[] = [
      ev.attemptCommitted(0, 'attempt-000001', 'sha256:a'),
      ev.attemptWorking(1, 'attempt-000002', { agent: 'reviser', stage: 'revising', parentRevision: 'sha256:a' }),
      editOp(2, 'op-000001', 'proposed'),
      editOp(3, 'op-000001', 'applied'),
      ev.attemptCommitted(4, 'attempt-000002', 'sha256:b', { agent: 'reviser', stage: 'revising', parentRevision: 'sha256:a' }),
    ]
    const shuffled = [ordered[3]!, ordered[0]!, ordered[4]!, ordered[2]!, ordered[1]!]
    const bySeq = [...shuffled].sort((a, b) =>
      ((a as { seq?: number }).seq ?? a.t) - ((b as { seq?: number }).seq ?? b.t))

    expect(reduceBoardsView(bySeq, META)).toEqual(reduceBoardsView(ordered, META))
  })
})

describe('boards-view recordingComplete (SP-E T1)', () => {
  it('mirrors meta.recordingComplete=true onto the view', () => {
    const view = reduceBoardsView([], META)
    expect(view.recordingComplete).toBe(true)
  })

  it('mirrors meta.recordingComplete=false (incomplete recording banner source)', () => {
    const view = reduceBoardsView([], { ...META, recordingComplete: false })
    expect(view.recordingComplete).toBe(false)
  })
})

describe('boards-view causeCategory (TBO Ship1 B4)', () => {
  it('passes causeCategory through to the failed AttemptNode', () => {
    const view = reduceBoardsView([
      ev.attemptWorking(0, 'attempt-000001'),
      ev.attemptCommitted(1, 'attempt-000001', 'sha256:a'),
      ev.attemptWorking(2, 'attempt-000002', { agent: 'reviser', stage: 'revising', parentAttemptId: 'attempt-000001', parentRevision: 'sha256:a' }),
      ev.attemptFailed(3, 'attempt-000002', 'max_tool_errors', { causeCategory: 'tool-fail' }),
    ], META)

    expect(view.prose.attempts[1]).toMatchObject({
      attemptId: 'attempt-000002', status: 'failed', causeCategory: 'tool-fail',
    })
  })

  it('old-archive events without causeCategory replay unchanged (no field, failed stays failed)', () => {
    const view = reduceBoardsView([
      ev.attemptWorking(0, 'attempt-000001'),
      ev.attemptCommitted(1, 'attempt-000001', 'sha256:a'),
      ev.attemptWorking(2, 'attempt-000002', { agent: 'reviser', stage: 'revising', parentAttemptId: 'attempt-000001', parentRevision: 'sha256:a' }),
      ev.attemptFailed(3, 'attempt-000002', '401 auth failed'),
    ], META)

    const node = view.prose.attempts[1]!
    expect(node.status).toBe('failed')
    expect(node.causeCategory).toBeUndefined()
  })

  it('legacy user-cancelled run-staged marks the synthetic attempt aborted+cancelled (the ONE intentional replay change)', () => {
    const view = reduceBoardsView([
      delta(0, 'writing', 'writer', 'text', '夜色沉沉'),
      runStaged(1, 'writing', { reason: 'user-cancelled' }),
    ], META)

    expect(view.prose.attempts[0]).toMatchObject({
      attemptId: 'legacy-stage-1',
      status: 'aborted',
      causeCategory: 'cancelled',
      reason: 'user-cancelled',
    })
  })

  it('legacy non-cancel run-staged keeps the historical failed classification (replay guard)', () => {
    const view = reduceBoardsView([
      delta(0, 'writing', 'writer', 'text', '夜色沉沉'),
      runStaged(1, 'writing', { reason: 'stage-error' }),
    ], META)

    expect(view.prose.attempts[0]).toMatchObject({
      attemptId: 'legacy-stage-1', status: 'failed', reason: 'stage-error',
    })
    expect(view.prose.attempts[0]!.causeCategory).toBeUndefined()
  })
})

// ch32 E24 Bug C: the strip heartbeat needs to know when the pipeline sits at
// a HUMAN gate — 「等待模型响应」 while awaiting_decisions blames the model
// for the user's own pending decision.
describe('boards-view livePhase', () => {
  const enter = (seq: number, stage: string): RunArchiveEvent =>
    ({ type: 'stage-entered', t: seq, stage, agent: stage } as RunArchiveEvent)

  it('tracks every stage-entered, including non-content gate phases', () => {
    const view = reduceBoardsView(
      [enter(0, 'writing'), enter(1, 'auditing'), enter(2, 'awaiting_decisions')],
      META,
    )
    expect(view.livePhase).toBe('awaiting_decisions')
  })

  it('moves off the gate when a content stage re-enters', () => {
    const view = reduceBoardsView(
      [enter(0, 'awaiting_decisions'), enter(1, 'revising')],
      META,
    )
    expect(view.livePhase).toBe('revising')
  })

  it('null before any stage-entered', () => {
    expect(reduceBoardsView([], META).livePhase).toBeNull()
  })
})
