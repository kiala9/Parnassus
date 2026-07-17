import { describe, it, expect, vi, beforeAll } from 'vitest'

// Capture the object handed to contextBridge.exposeInMainWorld so we can assert
// the *runtime* bridge surface — not the hand-maintained renderer type, which
// has drifted before (window.muses.editorPrompt and window.muses.fs.writeFile
// were both declared in global.d.ts long before the bridge actually exposed
// them, so typecheck stayed green while the call threw at runtime).
const { exposed, invoke } = vi.hoisted(() => ({
  exposed: {} as Record<string, any>,
  invoke: vi.fn(() => Promise.resolve()),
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
    on: vi.fn(),
    removeListener: vi.fn(),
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
