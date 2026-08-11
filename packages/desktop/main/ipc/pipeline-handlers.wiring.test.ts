import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, 'pipeline-handlers.ts'), 'utf8').replace(/\r\n/g, '\n')
const outlineBridgeSource = readFileSync(join(here, 'outline-bridge-shared.ts'), 'utf8').replace(/\r\n/g, '\n')

describe('pipeline handler wiring', () => {
  it('registers drafts:read-attempt through the active book root', () => {
    expect(source).toContain("'drafts:read-attempt'")
    expect(source).toContain('handleDraftsReadAttempt(current.summary.path, current.summary.bookId, input)')
  })

  it('carries handler dependencies through recovery run launches', () => {
    const registrationSource = source.slice(
      source.indexOf('export function registerPipelineHandlers'),
      source.indexOf('function launchRecoveryRun'),
    )
    const recoverySource = source.slice(
      source.indexOf('function launchRecoveryRun'),
      source.indexOf('/**\n * Trailing run of deterministic'),
    )

    const recoveryLaunches = [
      ...registrationSource.matchAll(/launchRecoveryRun\(\{[\s\S]*?^\s+\}\)/gm),
    ].map((match) => match[0])

    // SP-K T5b: the inline resume/retry handlers now DELEGATE to the exported
    // fns (dedup), so only the remaining inline launches appear here. The
    // exported fns pass `pipelineDeps`, which registerPipelineHandlers assigns
    // from the wiring dependencies — asserted below.
    expect(recoveryLaunches).toHaveLength(2)
    for (const launch of recoveryLaunches) {
      expect(launch).toMatch(/\n\s+dependencies,\r?\n/)
    }
    expect(registrationSource).toContain('pipelineDeps = dependencies')
    expect(registrationSource).toContain('return resumeStagedRun(input)')
    expect(registrationSource).toContain('return retryStagedStage(input)')
    const exportedSource = source.slice(
      source.indexOf('export async function resumeStagedRun'),
      source.indexOf('export function registerPipelineHandlers'),
    )
    const exportedLaunches = [
      ...exportedSource.matchAll(
        /launchRecoveryRun\(\{[\s\S]*?dependencies:\s*pipelineDeps,/g,
      ),
    ]
    expect(exportedLaunches.length).toBeGreaterThanOrEqual(2)
    expect(recoverySource).toContain('readonly dependencies: PipelineHandlerDependencies')
    expect(recoverySource).toContain('args.dependencies')
    expect(recoverySource).toMatch(
      /runFullChapter\([\s\S]*meta\.staged\?\.gateSurface,\s*args\.dependencies,\s*\)/,
    )
  })

  it('loads outline docs and keeps approve-side outline persistence non-fatal', () => {
    expect(source).toContain("from './outline-bridge-shared.js'")
    expect(outlineBridgeSource).toContain('load(bookId: string): Promise<OutlineDocument>')
    expect(outlineBridgeSource).toContain('async function loadOutlineBridgeDocument')
    expect(source).toContain("'begin-chapter-read-model'")
    expect(source).toContain("'chapter-approve'")
    expect(source).toContain('pipeline.setOutlineDocument(outlineDocForReadModel)')
    expect(source).toContain('countChapterTextCharacters(effectiveChapterText)')
    expect(source).toContain(".replace(/^#+\\s+/gm, '')")
    expect(source).toContain(".replace(/[\\s　]+/gu, '')")
    expect(source).toContain("console.warn('[pipeline] outline bridge persist failed:'")
  })

  it('archives Phase -1 guardrails through the run recorder and always unsubscribes', () => {
    const runSource = source.slice(
      source.indexOf('export async function runFullChapter('),
      source.indexOf('async function extractChapter('),
    )
    expect(runSource).toContain("internals.bus.on(\n    'pipeline.phase1Guardrail'")
    expect(runSource).toContain('if (event.snapshot.runId !== runId) return')
    expect(runSource).toContain('activeRecorder?.phase1Guardrail(event.snapshot)')
    expect(source).toContain('priorRecordingComplete: meta.recordingComplete')
    const finallySource = runSource.slice(runSource.lastIndexOf('} finally {'))
    expect(finallySource).toContain('unsubscribePhase1Guardrail()')
  })

  it('forwards summary.chapterWordCount as buildPlannerInput wordBudget in the planner dispatch (C3 v2)', () => {
    // The planner dispatch lives between `const runPlanning = shouldRun` and
    // the next `if (runPlanning) {` block. Slice that range and assert the
    // wordBudget wiring reaches buildPlannerInput.
    const start = source.indexOf('const runPlanning = shouldRun')
    const end = source.indexOf('if (runPlanning) {', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const plannerDispatch = source.slice(start, end)
    expect(plannerDispatch).toContain('wordBudget: summary.chapterWordCount')
    expect(plannerDispatch).toContain('buildPlannerInput(')
  })

  it('every replacePendingProposal call site is guarded by pendingProposalView (SP-K field bug 1b8feb29)', () => {
    // A resumed run's pipeline has no pendingProposal (cleared at staging /
    // fresh on rehydrate) while the extraction workspace restores scratch
    // from checkpoints — an unguarded replacePendingProposal throws
    // 'chain never seeded' and stages the run as stage-error.
    const calls = [...source.matchAll(/pipeline\.replacePendingProposal\(/g)]
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      const windowBefore = source.slice(Math.max(0, call.index! - 800), call.index!)
      expect(windowBefore).toContain('pendingProposalView() !== undefined')
    }
  })

})
