import { describe, expect, it } from 'vitest'
import type { DraftAppliedEdit } from '@muses/writing-core'
import type {
  MarkerIssue,
  MarkerIssueStates,
  MarkerResult,
  SectionRevisionChange,
} from '../../../../../shared/ipc-contract'
import {
  isLocked,
  isLockedForSection,
  markerRevisionReducer,
  type MarkerRevisionAction,
  type MarkerRevisionState,
} from './marker-revision-reducer'

function reduce(
  state: MarkerRevisionState,
  action: MarkerRevisionAction,
): MarkerRevisionState {
  return markerRevisionReducer(state, action)
}

const issue: MarkerIssue = {
  id: 'issue-1',
  dimension: 'roles',
  severity: 'warn',
  section: 'roles',
  evidence: 'old role',
  description: 'needs revision',
  suggestion: 'revise role',
  anchor: { matchQuality: 'exact' },
}

const issue2: MarkerIssue = {
  id: 'issue-2',
  dimension: 'storyFrame',
  severity: 'info',
  section: 'storyFrame',
  evidence: 'frame bit',
  description: 'second issue',
  suggestion: 'tweak frame',
  anchor: { matchQuality: 'exact' },
}

const markerResult: MarkerResult = {
  issues: [issue, issue2],
  runId: 'run-1',
  generatedAt: '2026-06-15T00:00:00.000Z',
  model: 'gpt-5.5',
  provider: 'opencode-go',
  promptRef: 'prompt',
  markerStatus: 'complete',
}

const issueStates: MarkerIssueStates = {
  'issue-1': 'open',
  'issue-2': 'open',
}

const change: SectionRevisionChange = {
  id: 'change-1',
  from: 0,
  to: 8,
  oldText: 'old role',
  newText: 'new role',
}

const operation: DraftAppliedEdit = {
  beforeRevision: 'rev-a',
  afterRevision: 'rev-b',
  operation: {
    opId: 'op-1',
    toolCallId: 'call-1',
    attemptId: 'attempt-1',
    baselineRevision: 'baseline-1',
    issueIds: ['issue-1'],
    summary: 'revise role',
    tool: 'replace_range',
    range: { charStart: 0, charEnd: 8 },
    oldText: 'old role',
    newText: 'new role',
  },
  range: {
    baselineRevision: 'baseline-1',
    charStart: 0,
    charEnd: 8,
    lineStart: 1,
    lineEnd: 1,
  },
  stats: { added: 8, removed: 8 },
}

function loadedState(): MarkerRevisionState {
  return reduce(
    { mode: 'idle' },
    {
      type: 'MARKERS_LOADED',
      draftIndex: 0,
      revision: 1,
      markerResult,
      issueStates,
    },
  )
}

function startSession(
  state: MarkerRevisionState = loadedState(),
  opts?: { sessionId?: string; section?: 'roles' | 'storyFrame'; issueId?: string },
): MarkerRevisionState {
  return reduce(state, {
    type: 'START_AI_REVISE',
    issueId: opts?.issueId ?? 'issue-1',
    section: opts?.section ?? 'roles',
    sessionId: opts?.sessionId ?? 'session-1',
    baselineRevision: 'baseline-1',
  })
}

describe('markerRevisionReducer locks', () => {
  it('drops a stale local revision session when a fresh marker run replaces it', () => {
    const started = startSession()
    const refreshed = reduce(started, {
      type: 'MARKERS_LOADED',
      draftIndex: 0,
      revision: 1,
      markerResult: {
        ...markerResult,
        runId: 'run-2',
        generatedAt: '2026-06-15T00:01:00.000Z',
      },
      issueStates,
    })

    expect(refreshed.mode).toBe('loaded')
    if (refreshed.mode === 'loaded') {
      expect(refreshed.revisions).toEqual({})
      expect(refreshed.pendingRevisionEvents).toEqual({})
    }
  })

  it('replays operation and done events that arrive before the start snapshot', () => {
    let state = loadedState()
    state = reduce(state, {
      type: 'AI_REVISE_OPERATION',
      sessionId: 'session-race',
      opIndex: 0,
      operation,
      changes: [change],
    })
    state = reduce(state, {
      type: 'AI_REVISE_DONE',
      sessionId: 'session-race',
      status: 'reviewing',
    })
    state = reduce(state, {
      type: 'START_AI_REVISE',
      issueId: issue.id,
      section: 'roles',
      sessionId: 'session-race',
      baselineRevision: 'baseline-1',
      status: 'running',
      changes: [],
      lastOpIndex: -1,
    })

    expect(state.mode).toBe('loaded')
    if (state.mode === 'loaded') {
      expect(state.revisions.roles).toMatchObject({
        status: 'reviewing',
        lastOpIndex: 0,
        changes: [change],
      })
    }
  })

  it('keeps the global lock while reviewing and releases after accept', () => {
    const started = startSession()
    expect(isLocked(started)).toBe(true)

    const reviewing = reduce(started, {
      type: 'AI_REVISE_DONE',
      sessionId: 'session-1',
      status: 'reviewing',
    })
    expect(isLocked(reviewing)).toBe(true)
    expect(isLockedForSection(reviewing, 'roles')).toBe(true)

    const accepted = reduce(reviewing, {
      type: 'AI_REVISE_ACCEPT',
      issueId: 'issue-1',
      sessionId: 'session-1',
    })
    expect(isLocked(accepted)).toBe(false)
    expect(isLockedForSection(accepted, 'roles')).toBe(false)
  })

  it('locks only the section targeted by an active AI revise session', () => {
    const started = startSession()

    expect(isLockedForSection(started, 'roles')).toBe(true)
    expect(isLockedForSection(started, 'storyFrame')).toBe(false)
  })

  it('locks only sections included in an active batch revise', () => {
    const batched = reduce(loadedState(), {
      type: 'START_BATCH',
      batchId: 'batch-1',
      issueIds: ['issue-1'],
      sections: ['roles', 'bookRules'],
    })

    expect(isLocked(batched)).toBe(true)
    expect(isLockedForSection(batched, 'roles')).toBe(true)
    expect(isLockedForSection(batched, 'bookRules')).toBe(true)
    expect(isLockedForSection(batched, 'storyFrame')).toBe(false)
    // Batch is V1-only — Codex never participates in batch lock.
    expect(isLockedForSection(batched, 'codexEntries')).toBe(false)
  })

  it('stores a codexEntries single-issue revise session without EditableField cast', () => {
    const codexIssue: MarkerIssue = {
      id: 'codex-1',
      dimension: '角色',
      severity: 'warn',
      section: 'codexEntries',
      evidence: '沈白',
      description: '名称需更鲜明',
      suggestion: '收束命名',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 2 },
    }
    const withCodex = reduce(
      { mode: 'idle' },
      {
        type: 'MARKERS_LOADED',
        draftIndex: 0,
        revision: 1,
        markerResult: { ...markerResult, issues: [codexIssue] },
        issueStates: { 'codex-1': 'open' },
      },
    )
    const started = reduce(withCodex, {
      type: 'START_AI_REVISE',
      issueId: 'codex-1',
      section: 'codexEntries',
      sessionId: 'session-codex',
      baselineRevision: 'baseline-1',
    })
    expect(started.mode).toBe('loaded')
    if (started.mode !== 'loaded') return
    expect(started.revisions.codexEntries).toMatchObject({
      issueId: 'codex-1',
      section: 'codexEntries',
      sessionId: 'session-codex',
      status: 'running',
    })
    expect(isLockedForSection(started, 'codexEntries')).toBe(true)
    expect(isLockedForSection(started, 'roles')).toBe(false)

    const failed = reduce(started, {
      type: 'AI_REVISE_FAILED',
      issueId: 'codex-1',
      section: 'codexEntries',
      sessionId: 'session-codex',
      baselineRevision: 'baseline-1',
      reason: 'boom',
    })
    expect(failed.mode).toBe('loaded')
    if (failed.mode !== 'loaded') return
    expect(failed.revisions.codexEntries).toMatchObject({
      status: 'failed',
      reason: 'boom',
    })
  })
})

describe('markerRevisionReducer operation + terminal phases', () => {
  it('applies sequential AI_REVISE_OPERATION and retains preview on reviewing', () => {
    const started = startSession()
    const operated = reduce(started, {
      type: 'AI_REVISE_OPERATION',
      sessionId: 'session-1',
      opIndex: 0,
      operation,
      changes: [change],
    })
    expect(operated.mode).toBe('loaded')
    if (operated.mode !== 'loaded') return
    expect(operated.revisions.roles).toMatchObject({
      sessionId: 'session-1',
      baselineRevision: 'baseline-1',
      status: 'running',
      lastOpIndex: 0,
      changes: [change],
    })

    const reviewing = reduce(operated, {
      type: 'AI_REVISE_DONE',
      sessionId: 'session-1',
      status: 'reviewing',
    })
    expect(reviewing.mode).toBe('loaded')
    if (reviewing.mode !== 'loaded') return
    expect(reviewing.revisions.roles).toMatchObject({
      status: 'reviewing',
      changes: [change],
      edits: [operation],
    })
  })

  it.each(['no_change', 'failed', 'aborted', 'conflict'] as const)(
    'clears preview edits/changes on terminal %s',
    (status) => {
      const started = startSession()
      const operated = reduce(started, {
        type: 'AI_REVISE_OPERATION',
        sessionId: 'session-1',
        opIndex: 0,
        operation,
        changes: [change],
      })
      const done = reduce(operated, {
        type: 'AI_REVISE_DONE',
        sessionId: 'session-1',
        status,
        ...(status === 'failed' ? { reason: 'boom' } : {}),
      })
      expect(done.mode).toBe('loaded')
      if (done.mode !== 'loaded') return
      expect(done.revisions.roles).toMatchObject({
        status,
        edits: [],
        changes: [],
        ...(status === 'failed' ? { reason: 'boom' } : {}),
      })
    },
  )

  it('accepts reviewing → conflict (accept rebase miss) and clears preview with reason', () => {
    const started = startSession()
    const operated = reduce(started, {
      type: 'AI_REVISE_OPERATION',
      sessionId: 'session-1',
      opIndex: 0,
      operation,
      changes: [change],
    })
    const reviewing = reduce(operated, {
      type: 'AI_REVISE_DONE',
      sessionId: 'session-1',
      status: 'reviewing',
    })
    const conflicted = reduce(reviewing, {
      type: 'AI_REVISE_DONE',
      sessionId: 'session-1',
      status: 'conflict',
      reason: 'baseline moved',
    })
    expect(conflicted.mode).toBe('loaded')
    if (conflicted.mode !== 'loaded') return
    expect(conflicted.revisions.roles).toMatchObject({
      status: 'conflict',
      edits: [],
      changes: [],
      reason: 'baseline moved',
    })
  })

  it('ignores non-conflict AI_REVISE_DONE while reviewing', () => {
    const started = startSession()
    const operated = reduce(started, {
      type: 'AI_REVISE_OPERATION',
      sessionId: 'session-1',
      opIndex: 0,
      operation,
      changes: [change],
    })
    const reviewing = reduce(operated, {
      type: 'AI_REVISE_DONE',
      sessionId: 'session-1',
      status: 'reviewing',
    })
    const ignored = reduce(reviewing, {
      type: 'AI_REVISE_DONE',
      sessionId: 'session-1',
      status: 'failed',
      reason: 'should-not-apply',
    })
    expect(ignored).toEqual(reviewing)
  })

  it('ignores out-of-order AI_REVISE_OPERATION', () => {
    const started = startSession()
    const skipped = reduce(started, {
      type: 'AI_REVISE_OPERATION',
      sessionId: 'session-1',
      opIndex: 2,
      operation,
      changes: [change],
    })
    expect(skipped.mode).toBe('loaded')
    if (skipped.mode !== 'loaded') return
    expect(skipped.revisions.roles).toMatchObject({
      lastOpIndex: -1,
      changes: [],
      edits: [],
    })
  })
})

describe('markerRevisionReducer issue selection', () => {
  it('starts with no selected issue', () => {
    const state = loadedState()
    expect(state.mode).toBe('loaded')
    if (state.mode !== 'loaded') return
    expect(state.selectedIssueId).toBeNull()
  })

  it('selects and emits a fresh scroll nonce for repeated location requests', () => {
    const once = reduce(loadedState(), {
      type: 'SCROLL_TO_ISSUE',
      issueId: 'issue-1',
    })
    const twice = reduce(once, {
      type: 'SCROLL_TO_ISSUE',
      issueId: 'issue-1',
    })
    expect(once.mode).toBe('loaded')
    expect(twice.mode).toBe('loaded')
    if (once.mode !== 'loaded' || twice.mode !== 'loaded') return
    expect(once.selectedIssueId).toBe('issue-1')
    expect(once.scrollRequest).toEqual({ issueId: 'issue-1', nonce: 1 })
    expect(twice.selectedIssueId).toBe('issue-1')
    expect(twice.scrollRequest).toEqual({ issueId: 'issue-1', nonce: 2 })
  })

  it('ignores an issue id absent from the loaded marker result', () => {
    const state = reduce(loadedState(), {
      type: 'SCROLL_TO_ISSUE',
      issueId: 'missing',
    })
    expect(state).toEqual(loadedState())
  })

  it('clears the selected issue and pending locate on section change', () => {
    const selected = reduce(loadedState(), {
      type: 'SCROLL_TO_ISSUE',
      issueId: 'issue-1',
    })
    const cleared = reduce(selected, { type: 'CLEAR_SELECTION' })
    expect(cleared.mode).toBe('loaded')
    if (cleared.mode !== 'loaded') return
    expect(cleared.selectedIssueId).toBeNull()
    expect(cleared.scrollRequest).toBeNull()
  })

  it.each(['accepted', 'dismissed'] as const)(
    'clears selection when the selected issue becomes %s',
    (status) => {
      const selected = reduce(loadedState(), {
        type: 'SCROLL_TO_ISSUE', issueId: 'issue-1',
      })
      const next = reduce(selected, {
        type: 'UPDATE_ISSUE_STATE', issueId: 'issue-1', status,
      })
      expect(next.mode).toBe('loaded')
      if (next.mode !== 'loaded') return
      expect(next.selectedIssueId).toBeNull()
      expect(next.scrollRequest).toBeNull()
    },
  )

  it.each(['accepted', 'dismissed'] as const)(
    'does not locate an issue whose state is %s',
    (status) => {
      const closed = reduce(loadedState(), {
        type: 'UPDATE_ISSUE_STATE', issueId: 'issue-1', status,
      })
      const next = reduce(closed, {
        type: 'SCROLL_TO_ISSUE', issueId: 'issue-1',
      })
      expect(next).toEqual(closed)
    },
  )

  it('clears selection after accepting the selected AI revision', () => {
    const selected = reduce(loadedState(), {
      type: 'SCROLL_TO_ISSUE', issueId: 'issue-1',
    })
    const started = startSession(selected)
    const accepted = reduce(started, {
      type: 'AI_REVISE_ACCEPT',
      issueId: 'issue-1',
      sessionId: 'session-1',
    })
    expect(accepted.mode).toBe('loaded')
    if (accepted.mode !== 'loaded') return
    expect(accepted.selectedIssueId).toBeNull()
    expect(accepted.scrollRequest).toBeNull()
  })
})
