import { describe, it, expect, vi, beforeAll } from 'vitest'

// Capture the object handed to contextBridge.exposeInMainWorld so we can assert
// the *runtime* bridge surface — not the hand-maintained renderer type, which
// has drifted before (window.muses.editorPrompt and window.muses.fs.writeFile
// were both declared in global.d.ts long before the bridge actually exposed
// them, so typecheck stayed green while the call threw at runtime).
const { exposed, invoke, on, removeListener } = vi.hoisted(() => ({
  exposed: {} as Record<string, any>,
  invoke: vi.fn(() => Promise.resolve()),
  on: vi.fn(),
  removeListener: vi.fn(),
}))

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, api: unknown) => {
      exposed[key] = api
    },
  },
  ipcRenderer: {
    invoke,
    send: vi.fn(),
    on,
    removeListener,
    setMaxListeners: vi.fn(),
  },
}))

beforeAll(async () => {
  await import('./index')
})

describe('preload muses.fs bridge surface', () => {
  it('exposes fs.writeFile as a function', () => {
    expect(typeof exposed.muses.fs.writeFile).toBe('function')
  })

  it('fs.writeFile invokes the fs:write-file channel with {bookId, relPath, content}', async () => {
    invoke.mockClear()
    await exposed.muses.fs.writeFile('book-1', '.swarm/chapters/0001/text.md', 'hello')
    expect(invoke).toHaveBeenCalledWith('fs:write-file', {
      bookId: 'book-1',
      relPath: '.swarm/chapters/0001/text.md',
      content: 'hello',
    })
  })
})

describe('preload continuity audit bridge surface', () => {
  it('exposes interval suggestion state helpers', () => {
    expect(typeof exposed.muses.continuityAudit.getState).toBe('function')
    expect(typeof exposed.muses.continuityAudit.resolveIntervalSuggestion).toBe('function')
  })

  it('invokes continuity state channels with typed payloads', async () => {
    invoke.mockClear()
    await exposed.muses.continuityAudit.getState()
    expect(invoke).toHaveBeenCalledWith('continuity:get-state')

    invoke.mockClear()
    await exposed.muses.continuityAudit.resolveIntervalSuggestion({
      suggestionId: 'cis-1',
      action: 'accept',
    })
    expect(invoke).toHaveBeenCalledWith('continuity:resolve-interval-suggestion', {
      suggestionId: 'cis-1',
      action: 'accept',
    })
  })

  it('exposes P7-3 sidecar and rule-writeback bridge helpers', () => {
    expect(typeof exposed.muses.continuityAudit.resolveSidecar).toBe('function')
    expect(typeof exposed.muses.continuityAudit.applyRulePatch).toBe('function')
    expect(typeof exposed.muses.continuityAudit.rejectRulePatch).toBe('function')
  })

  it('invokes continuity sidecar and rule-writeback channels with typed payloads', async () => {
    const token = {
      runId: 'run-1',
      roundIndex: 0,
      chapterIndex: 3,
      proposalId: 'prop-1',
      candidateHash: 'hash-1',
    }

    invoke.mockClear()
    await exposed.muses.continuityAudit.resolveSidecar({
      action: 'confirm',
      token,
    })
    expect(invoke).toHaveBeenCalledWith('continuity:resolve-sidecar', {
      action: 'confirm',
      token,
    })

    invoke.mockClear()
    await exposed.muses.continuityAudit.applyRulePatch('patch-1')
    expect(invoke).toHaveBeenCalledWith('continuity:apply-rule-patch', { patchId: 'patch-1' })

    invoke.mockClear()
    await exposed.muses.continuityAudit.rejectRulePatch('patch-2')
    expect(invoke).toHaveBeenCalledWith('continuity:reject-rule-patch', { patchId: 'patch-2' })
  })
})

describe('preload drafts bridge surface', () => {
  it('exposes drafts.readAttempt as a function', () => {
    expect(typeof exposed.muses.drafts.readAttempt).toBe('function')
  })

  it('drafts.readAttempt invokes the drafts:read-attempt channel', async () => {
    invoke.mockClear()
    await exposed.muses.drafts.readAttempt({ bookId: 'book-1', chapter: 12, attemptId: 'attempt-000001' })
    expect(invoke).toHaveBeenCalledWith('drafts:read-attempt', {
      bookId: 'book-1',
      chapter: 12,
      attemptId: 'attempt-000001',
    })
  })
})

describe('preload pipeline event bridge surface', () => {
  it('exposes pipeline stage-exited subscription', () => {
    expect(typeof exposed.muses.events.onPipelineStageExited).toBe('function')
  })
})

describe('preload BookBible marker state bridge surface', () => {
  it('exposes and forwards durable marker issue state updates', async () => {
    expect(typeof exposed.muses.pipeline.setBookBibleMarkerIssueState).toBe('function')
    const input = {
      bookId: 'book-1',
      draftIndex: 2,
      revision: 3,
      issueId: 'issue-1',
      state: 'dismissed',
    }

    invoke.mockClear()
    await exposed.muses.pipeline.setBookBibleMarkerIssueState(input)

    expect(invoke).toHaveBeenCalledWith(
      'pipeline:set-bookbible-marker-issue-state',
      input,
    )
  })
})

describe('preload outline proposal bridge surface', () => {
  it('exposes outline.generatePlan and invokes the outline:generate-plan channel', async () => {
    expect(typeof exposed.muses.outline.generatePlan).toBe('function')

    const input = {
      bookId: 'book-1',
      nodeId: 'node-1',
      chapter: 2,
      baseVersion: 10,
      brief: 'focus this chapter',
    }

    invoke.mockClear()
    await exposed.muses.outline.generatePlan(input)
    expect(invoke).toHaveBeenCalledWith('outline:generate-plan', input)
  })

  it('exposes outline.abortGeneratePlan and invokes the outline:abort-generate-plan channel', async () => {
    expect(typeof exposed.muses.outline.abortGeneratePlan).toBe('function')

    const input = { bookId: 'book-1' }

    invoke.mockClear()
    await exposed.muses.outline.abortGeneratePlan(input)
    expect(invoke).toHaveBeenCalledWith('outline:abort-generate-plan', input)
  })

  it('exposes batch impact acknowledgement', async () => {
    expect(typeof exposed.muses.outline.acknowledgeImpacts).toBe('function')

    const input = {
      bookId: 'book-1',
      impactIds: ['impact-1', 'impact-2'],
      expectedVersion: 7,
    }

    invoke.mockClear()
    await exposed.muses.outline.acknowledgeImpacts(input)
    expect(invoke).toHaveBeenCalledWith('outline:acknowledge-impacts', input)
  })
})

describe('preload muses.codexProposal bridge surface', () => {
  it('exposes five invoke helpers and onChange (no upsert)', () => {
    expect(typeof exposed.muses.codexProposal.list).toBe('function')
    expect(typeof exposed.muses.codexProposal.read).toBe('function')
    expect(typeof exposed.muses.codexProposal.accept).toBe('function')
    expect(typeof exposed.muses.codexProposal.acceptEdited).toBe('function')
    expect(typeof exposed.muses.codexProposal.reject).toBe('function')
    expect(typeof exposed.muses.codexProposal.onChange).toBe('function')
    expect(exposed.muses.codexProposal.upsert).toBeUndefined()
  })

  it('invokes list/read/accept/accept-edited/reject channels with typed payloads', async () => {
    invoke.mockClear()
    await exposed.muses.codexProposal.list({ bookId: 'book-1', status: 'pending' })
    expect(invoke).toHaveBeenCalledWith('codex-proposal:list', {
      bookId: 'book-1',
      status: 'pending',
    })

    invoke.mockClear()
    await exposed.muses.codexProposal.read({ bookId: 'book-1', proposalId: 'p1' })
    expect(invoke).toHaveBeenCalledWith('codex-proposal:read', {
      bookId: 'book-1',
      proposalId: 'p1',
    })

    invoke.mockClear()
    await exposed.muses.codexProposal.accept({ bookId: 'book-1', proposalId: 'p1' })
    expect(invoke).toHaveBeenCalledWith('codex-proposal:accept', {
      bookId: 'book-1',
      proposalId: 'p1',
    })

    const edits = [
      { intentIndex: 0, field: 'data.currentLocation', edit: { kind: 'set', value: '皇城' } },
      { intentIndex: 0, field: 'data.currentState', edit: { kind: 'unset' } },
    ]
    invoke.mockClear()
    await exposed.muses.codexProposal.acceptEdited({
      bookId: 'book-1',
      proposalId: 'p1',
      edits,
    })
    expect(invoke).toHaveBeenCalledWith('codex-proposal:accept-edited', {
      bookId: 'book-1',
      proposalId: 'p1',
      edits,
    })

    invoke.mockClear()
    await exposed.muses.codexProposal.reject({
      bookId: 'book-1',
      proposalId: 'p1',
      reason: 'no',
    })
    expect(invoke).toHaveBeenCalledWith('codex-proposal:reject', {
      bookId: 'book-1',
      proposalId: 'p1',
      reason: 'no',
    })
  })

  it('onChange subscribes to event:codex-proposal-updated and unsubscribe removes listener', () => {
    on.mockClear()
    removeListener.mockClear()
    const cb = vi.fn()
    const off = exposed.muses.codexProposal.onChange(cb)
    expect(on).toHaveBeenCalledWith('event:codex-proposal-updated', expect.any(Function))
    const handler = on.mock.calls.find((call) => call[0] === 'event:codex-proposal-updated')?.[1]
    expect(typeof handler).toBe('function')
    off()
    expect(removeListener).toHaveBeenCalledWith('event:codex-proposal-updated', handler)
  })
})
