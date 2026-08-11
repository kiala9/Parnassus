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

// Word-count governance (chapter-end/self-repair overhaul spec §B/§C).
// Book target 3000 → softMin 2550, hardMin 1500, resolve threshold
// ceil(2550×0.95) = 2423. The shared mock writer draft is exactly 2100
// latin words: in the band (accepted by the writer gate, no self-repair)
// but under softMin → the pipeline must inject wc-001 as the first issue.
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
    // 2600 ≥ 2423 → the revise crosses the tolerance threshold.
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

  it('revise that stays short: wc-001 re-injected with updated counts', { timeout: 30_000 }, async () => {
    await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
      chapterWordCount: TARGET_WORDS,
    })
    // 2200 < 2423 → still short after the round.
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

    // Boss can still release the short draft — no new loop is forced.
    await resolveReviseGate({ runId, chapter: 1, action: 'skip' })
    await waitForRunCompleted(runId)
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
