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

const markerResult: MarkerResult = {
  issues: [issue],
  runId: 'run-1',
  generatedAt: '2026-06-15T00:00:00.000Z',
  model: 'gpt-5.5',
  provider: 'opencode-go',
  promptRef: 'prompt',
  markerStatus: 'complete',
}

const issueStates: MarkerIssueStates = {
  'issue-1': 'open',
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
