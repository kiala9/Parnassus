import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  ORIGINAL_WRITER_TEXT,
  beginFullRun,
  cleanupPipelineHarness,
  createCurrentPipelineBook,
  eventPayloads,
  makeRuntimeStateWithSummaries,
  readChapterText,
  resetPipelineHarness,
  resolveReviseGate,
  setReviserTextOverride,
  waitForEvent,
  waitForRunCompleted,
} from './pipeline-host.test-utils'

// Word-count governance (writer-context-contract v2 + chapter-end overhaul).
// Book target 3000 → minAcceptable = floor(3000×0.85) = 2550, hardMin 1500.
// The shared mock writer draft is exactly 2100 latin words: above hardMin but
// below minAcceptable → pipeline injects wc-001; skip/accept is NEVER-overridable.
const TARGET_WORDS = 3000

function longText(label: string, words: number): string {
  return Array.from({ length: words }, (_v, i) => `${label}-${i + 1}`).join(' ')
}

function settledGates() {
  return eventPayloads('event:revise-gate-pending').filter(
    (p) => p.smallCa?.status !== 'pending',
  )
}

describe('pipeline host word-count governance', () => {
  beforeEach(async () => {
    await resetPipelineHarness()
  })

  afterEach(async () => {
    setReviserTextOverride(null)
    await cleanupPipelineHarness()
  })

  it('short band draft: wc-001 injected first; a sufficient revise resolves it', { timeout: 30_000 }, async () => {
    const { rootDir } = await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
      chapterWordCount: TARGET_WORDS,
    })
    // 2600 ≥ minAcceptable 2550 → revise clears the NEVER length violation.
    const expandedText = longText('expanded-revision', 2600)
    setReviserTextOverride(expandedText)

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )

    // Gate 1: the deterministic word-count issue leads the digest list.
    const firstGate = settledGates()[0]
    expect(firstGate?.reviseIssues?.[0]).toMatchObject({ id: 'wc-001' })
    const description = String(firstGate?.reviseIssues?.[0]?.description ?? '')
    expect(description).toContain('2100')
    expect(description).toContain('2550')

    await resolveReviseGate({ runId, chapter: 1, action: 'run' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) =>
        payload.runId === runId
        && payload.smallCa?.status !== 'pending'
        && settledGates().length >= 2,
    )

    // Gate 2: recheck resolved the issue — no re-injection.
    const secondGate = settledGates()[1]
    expect(
      (secondGate?.reviseIssues ?? []).some((issue) => issue.id === 'wc-001'),
    ).toBe(false)

    await resolveReviseGate({ runId, chapter: 1, action: 'skip' })
    await waitForRunCompleted(runId)

    const savedText = await readChapterText(rootDir, 1)
    expect(savedText).toBe(expandedText)
  })

  it('revise that stays short: wc-001 re-injected; skip rejected under NEVER', { timeout: 30_000 }, async () => {
    await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
      chapterWordCount: TARGET_WORDS,
    })
    // 2200 < softMin 2550 → still short after the round; v2 makes minAcceptable
    // non-skippable (overridePolicy NEVER), so boss/author approval cannot promote.
    setReviserTextOverride(longText('still-short-revision', 2200))

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )
    expect(settledGates()[0]?.reviseIssues?.[0]).toMatchObject({ id: 'wc-001' })

    await resolveReviseGate({ runId, chapter: 1, action: 'run' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) =>
        payload.runId === runId
        && payload.smallCa?.status !== 'pending'
        && settledGates().length >= 2,
    )

    const secondGate = settledGates()[1]
    expect(secondGate?.reviseIssues?.[0]).toMatchObject({ id: 'wc-001' })
    expect(String(secondGate?.reviseIssues?.[0]?.description ?? '')).toContain('2200')
    expect(secondGate?.availableActions).toEqual(['run', 'revert', 'revert-best'])
    expect(secondGate?.availableActions).not.toContain('skip')
    expect(secondGate?.lengthValidation).toMatchObject({
      coverage: 'AVAILABLE',
      valid: false,
      actualCount: 2200,
      contract: { minAcceptable: 2550, target: TARGET_WORDS },
      violation: { code: 'LENGTH_FAIL', overridePolicy: 'NEVER' },
    })

    // Author/boss "accept current" must not promote a draft below minAcceptable.
    await expect(
      resolveReviseGate({ runId, chapter: 1, action: 'skip' }),
    ).rejects.toThrow(/LENGTH_FAIL: chapter length 2200 is below required minimum 2550/)
  })

  it('draft at/above softMin: no wc-001 anywhere', async () => {
    await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
      // 2100-word mock draft ≥ softMin floor(2400×0.85)=2040 → clean.
      chapterWordCount: 2400,
    })

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )
    const gate = settledGates()[0]
    expect(
      (gate?.reviseIssues ?? []).some((issue) => issue.id === 'wc-001'),
    ).toBe(false)

    await resolveReviseGate({ runId, chapter: 1, action: 'skip' })
    await waitForRunCompleted(runId)
    expect(ORIGINAL_WRITER_TEXT.length).toBeGreaterThan(0)
  })
})
