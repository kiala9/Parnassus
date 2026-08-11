import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  resetPipelineHarness,
  cleanupPipelineHarness,
  createCurrentPipelineBook,
  invokeIpc,
} from '../pipeline-host.test-utils'

beforeEach(() => resetPipelineHarness())
afterEach(() => cleanupPipelineHarness())

describe('gate resolve liveness guard is wired before mutation', () => {
  it('rejects continuity accept-issue for a run with no activeRun/resolver (static takeover) before mutating', async () => {
    const book = await createCurrentPipelineBook()
    const spy = vi.spyOn(
      book.pipeline as unknown as { acceptContinuityIssue: () => void },
      'acceptContinuityIssue',
    )
    await expect(
      invokeIpc('continuity:resolve-gate', {
        runId: 'ghost-run', chapter: 1,
        action: 'accept-issue',
        issueId: 'x',
      }),
    ).rejects.toThrow(/gate action rejected/)
    expect(spy).not.toHaveBeenCalled()
  })

  it('rejects resolve-revise-gate for a run with no activeRun/resolver (static takeover)', async () => {
    await createCurrentPipelineBook()
    await expect(
      invokeIpc('pipeline:resolve-revise-gate', {
        runId: 'ghost-run',
        chapter: 1,
        action: 'skip',
      }),
    ).rejects.toThrow(/gate action rejected/)
  })

  it('rejects resolve-story-conflict for a run with no activeRun/resolver (static takeover)', async () => {
    await createCurrentPipelineBook()
    await expect(
      invokeIpc('pipeline:resolve-story-conflict', {
        runId: 'ghost-run',
        warningId: 'w1',
        action: 'accept-new',
      }),
    ).rejects.toThrow(/gate action rejected/)
  })
})
