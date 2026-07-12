import { describe, expect, it } from 'vitest'
import type { MarkerIssue, MarkerIssueStates, MarkerResult } from '../../../../../shared/ipc-contract'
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

describe('markerRevisionReducer locks', () => {
  it('releases the global lock after an AI revise stream completes', () => {
    const started = reduce(loadedState(), {
      type: 'START_AI_REVISE',
      issueId: 'issue-1',
      section: 'roles',
      streamId: 'stream-1',
    })
    expect(isLocked(started)).toBe(true)

    const completed = reduce(started, {
      type: 'AI_REVISE_DONE',
      streamId: 'stream-1',
      status: 'complete',
    })

    expect(isLocked(completed)).toBe(false)
    expect(isLockedForSection(completed, 'roles')).toBe(false)
  })

  it('locks only the section targeted by an active AI revise stream', () => {
    const started = reduce(loadedState(), {
      type: 'START_AI_REVISE',
      issueId: 'issue-1',
      section: 'roles',
      streamId: 'stream-1',
    })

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
    },
  )

  it('clears selection after accepting the selected AI revision', () => {
    const selected = reduce(loadedState(), {
      type: 'SCROLL_TO_ISSUE', issueId: 'issue-1',
    })
    const started = reduce(selected, {
      type: 'START_AI_REVISE',
      issueId: 'issue-1',
      section: 'roles',
      streamId: 'stream-1',
    })
    const accepted = reduce(started, {
      type: 'AI_REVISE_ACCEPT', issueId: 'issue-1',
    })
    expect(accepted.mode).toBe('loaded')
    if (accepted.mode !== 'loaded') return
    expect(accepted.selectedIssueId).toBeNull()
  })
})
