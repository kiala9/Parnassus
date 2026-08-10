import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../providers/provider-store', () => ({
  providerStore: {
    onRoutingChanged: vi.fn(() => () => undefined),
    getRoutingConfig: vi.fn(() => ({
      agents: [],
      defaults: { provider: 'mock', model: 'mock', temperature: 0.7 },
      allowStyleClassMixing: false,
    })),
    getContinuityConfig: vi.fn(() => ({ intervalChapters: 10 })),
    getDefaultLLM: vi.fn(() => ({
      provider: { id: 'mock-provider' },
      model: { slug: 'mock-model' },
    })),
  },
}))

const host = vi.hoisted(() => ({
  readiness: new Map<string, unknown>(),
  runtime: { execute: vi.fn() },
  bus: { emit: vi.fn() },
}))

vi.mock('../pipeline-host', () => ({
  PipelineHost: {
    get: () => ({
      bus: host.bus,
      buildAgentRuntime: () => host.runtime,
      setBookGenerationReadiness: (bookId: string, readiness: unknown) => {
        host.readiness.set(bookId, readiness)
      },
      updateBookGenerationReadiness: (bookId: string, readiness: unknown) => {
        host.readiness.set(bookId, readiness)
      },
      clearBookGenerationReadiness: (bookId: string) => {
        host.readiness.delete(bookId)
      },
      assertBookGenerationReady: () => undefined,
    }),
  },
}))

import type { ChapterSpecCandidateV0 } from '@muses/writing-contracts'
import { PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0 } from '@muses/writing-contracts'
import {
  type AgentHandler,
  type AgentRegistry,
  FORMAL_AUDIT_ISSUE_ID_V0,
  chapterSpecCandidateHashV0,
  sha256Utf8,
} from '@muses/writing-core'

import * as bookManagerModule from './book-manager'

const { bookManager } = bookManagerModule
const require = createRequire(import.meta.url)

const roots: string[] = []

interface PlannerCatalogInput {
  readonly planningCatalogSnapshotId: string
  readonly planningCatalogView: {
    readonly planningCatalogSnapshotId: string
    readonly normalizationPolicyVersion: string
    readonly entities: ReadonlyArray<{
      readonly entityId: string
      readonly canonicalName: string
      readonly aliases: readonly string[]
      readonly kind: string
      readonly supportedProfiles: readonly string[]
    }>
  }
}

afterEach(async () => {
  bookManager.close()
  host.readiness.clear()
  while (roots.length > 0) await rm(roots.pop()!, { recursive: true, force: true })
})

function strictCandidate(
  entityId: string,
  planningCatalogSnapshotId: string,
  useLegacyFakeSupport = false,
): ChapterSpecCandidateV0 {
  return {
    schemaVersion: 0,
    chapterId: 'chapter-1',
    chapterNumber: 1,
    planningCatalogSnapshotId,
    objective: 'Use retained canon under a pinned runtime authority',
    narrativeFunctions: ['HOOK'],
    riskFlags: [],
    beats: [{
      beatId: 'beat-1',
      required: true,
      dependency: { kind: 'BOUND', codexUseIds: ['use-1'] },
      intent: 'Surface the retained character',
      orderAfter: [],
      proofCriteria: [{
        criterionId: 'criterion-1',
        claimSchemaId: useLegacyFakeSupport ? 'claim.scalar' : 'claim.m1.scalar.number',
        claimSchemaVersion: 0,
        expected: 1,
      }],
      expectedStateDeltaIds: ['delta-1'],
      focalizationScopeId: 'scope-1',
    }],
    codexUses: [{
      useId: 'use-1',
      entityId,
      profile: 'MENTION',
      surfaceIntent: 'EXPLICIT',
      required: true,
    }],
    focalization: { mode: 'SINGLE', scopeIds: ['scope-1'] },
    length: {
      target: 3000,
      minAcceptable: 2500,
      metric: 'CJK_CONTENT_CHARS',
      includePunctuation: true,
      countingPolicyVersion: 'count-v1',
    },
    expectedStateDeltas: [{
      deltaId: 'delta-1',
      schemaId: useLegacyFakeSupport ? 'state.scalar' : 'delta.m1.scalar.number',
      schemaVersion: 0,
      payload: 1,
    }],
  }
}

function resolveCatalogEntityId(input: unknown, surface: string): string {
  const catalogInput = input as PlannerCatalogInput
  const entity = catalogInput.planningCatalogView.entities.find((item) =>
    item.canonicalName === surface || item.aliases.includes(surface))
  if (entity === undefined) throw new Error(`Planner catalog does not contain ${surface}`)
  return entity.entityId
}

describe('BookManager ChapterSpec production composition', () => {
  it('pins identical Unicode 15.1 catalog bytes under host Node and shipped Electron 33', () => {
    const script = [
      "import { normalizePlanningCatalogSurfaceV0 } from '@muses/writing-contracts'",
      "const normalized = normalizePlanningCatalogSurfaceV0('\\u{1ccd6}')",
      "process.stdout.write(JSON.stringify({ hex: Buffer.from(normalized).toString('hex'), electron: process.versions.electron ?? null }))",
    ].join(';')
    const options = { cwd: process.cwd(), encoding: 'utf8' as const }
    const nodeResult = JSON.parse(execFileSync(
      process.execPath,
      ['--input-type=module', '-e', script],
      options,
    )) as { readonly hex: string; readonly electron: string | null }
    const electronResult = JSON.parse(execFileSync(
      require('electron') as string,
      ['--input-type=module', '-e', script],
      {
        ...options,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      },
    )) as { readonly hex: string; readonly electron: string | null }

    expect(nodeResult).toEqual({ hex: 'f09cb396', electron: null })
    expect(electronResult.hex).toBe(nodeResult.hex)
    expect(electronResult.electron).toMatch(/^33\./)
  })

  it('keeps raw artifact publication authority absent from public module namespaces', async () => {
    expect(Object.prototype.hasOwnProperty.call(
      bookManagerModule,
      'createChapterSpecRuntimeDependencies',
    )).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(bookManagerModule, 'createWriterContextRuntimeFactory')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(await import('@muses/writing-core'), 'commitArtifactV0')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(await import('@muses/writing-core'), 'FileSystemArtifactCommitStoreV0')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(await import('@muses/writing-core'), 'createFileSystemArtifactCommitPersistenceV0')).toBe(false)
  })

  it('runs an accepted empty-universe ChapterSpec through the durable formal Writer runtime', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'muses-book-manager-writer-context-'))
    roots.push(parent)
    const created = await bookManager.create({
      path: parent,
      bookTitle: 'Formal Writer Context Runtime',
      genre: 'fantasy',
      platform: 'qidian',
      targetChapters: 10,
      chapterWordCount: 2000,
      synopsis: 'A minimal formal runtime canary.',
    })
    const current = bookManager.getCurrent()!
    const registry = (current.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const handlers = (registry as unknown as { readonly handlers: Map<string, AgentHandler> }).handlers
    handlers.set('planner', {
      name: 'planner',
      invoke: async (input) => {
        const planningCatalogSnapshotId = (input as PlannerCatalogInput).planningCatalogSnapshotId
        const candidate: ChapterSpecCandidateV0 = {
          schemaVersion: 0,
          chapterId: 'chapter-empty',
          chapterNumber: 1,
          planningCatalogSnapshotId,
          objective: 'Write the production formal canary',
          narrativeFunctions: ['SETUP'],
          riskFlags: [], beats: [], codexUses: [],
          focalization: { mode: 'OMNISCIENT', scopeIds: ['narrator'] },
          length: { target: 2000, minAcceptable: 1700, metric: 'CJK_CONTENT_CHARS', includePunctuation: false, countingPolicyVersion: 'cjk-content-chars-v1' },
          expectedStateDeltas: [],
        }
        const memoText = 'formal empty universe'
        return {
          chapterSpecCandidate: candidate,
          plannerMemoArtifact: {
            schemaVersion: 0, parserVersion: 'planner-chapter-spec-v2', chapterNumber: 1,
            memoText, memoUtf8Hash: sha256Utf8(memoText), memoByteLength: new TextEncoder().encode(memoText).byteLength,
            candidateHash: chapterSpecCandidateHashV0(candidate),
          },
        }
      },
    })
    handlers.set('composer', { name: 'composer', invoke: async () => { throw new Error('legacy Composer invoked') } })
    const writer = vi.fn(async (input: unknown, context: unknown) => ({
      chapterTitle: 'Formal', chapterText: '字'.repeat(2000), rawResponse: 'formal', input, context,
    }))
    handlers.set('writer', { name: 'writer', invoke: writer })

    current.pipeline.setActiveRunId('run-production-formal')
    current.pipeline.beginChapter(1)
    await current.pipeline.plan({ chapterNumber: 1 })
    current.pipeline.approvePlanMemo()
    const composed = await current.pipeline.compose({})
    expect(composed).toHaveProperty('formalWriterContextBuild.status', 'READY')
    const bases = (composed as { formalWriterContextBuild: { repeatableReadBases: Record<string, { artifactId: string }> } })
      .formalWriterContextBuild.repeatableReadBases
    expect(bases.disclosureLedgerBaseRevision!.artifactId).toBe(`disclosure-ledger:${current.summary.bookId}`)
    expect(bases.characterKnowledgeBaseRevision!.artifactId).toBe(`character-knowledge:${current.summary.bookId}`)
    expect(bases.manuscriptSnapshotRevision!.artifactId).toBe(`planning-input:${current.summary.bookId}`)
    expect(new Set(Object.values(bases).map((revision) => revision.artifactId)).size).toBe(3)
    const acceptedBeforeRestart = current.pipeline.pendingChapterSpecReceiptView()!
    const authorityDir = path.join(created.path, '.muses', 'runtime', 'writer-context-v0', 'chapter-spec-authorities')
    const authorityFiles = (await readdir(authorityDir)).filter((name) => /^[a-f0-9]{64}\.json$/.test(name))
    expect(authorityFiles).toHaveLength(1)
    const orphanName = authorityFiles[0] === `${'f'.repeat(64)}.json` ? `${'e'.repeat(64)}.json` : `${'f'.repeat(64)}.json`
    await copyFile(path.join(authorityDir, authorityFiles[0]!), path.join(authorityDir, orphanName))
    bookManager.close()
    await bookManager.open(created.path)
    const reopened = bookManager.getCurrent()!
    const reopenedRegistry = (reopened.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const reopenedHandlers = (reopenedRegistry as unknown as { readonly handlers: Map<string, AgentHandler> }).handlers
    const productionWriter = reopenedHandlers.get('writer')!
    const productionAuditor = reopenedHandlers.get('auditor')!
    const productionReviser = reopenedHandlers.get('reviser')!
    const formalCounts = { writer: 0, auditor: 0, reviser: 0, legacyAuditor: 0, legacyReviser: 0 }
    const toolHosts: unknown[] = []
    const runtimeRequests: Array<{ readonly agent: string; readonly messages: readonly { readonly content: string }[] }> = []
    host.runtime.execute.mockImplementation(async (request: { readonly agent: string; readonly messages: readonly { readonly content: string }[] }) => {
      runtimeRequests.push(request)
      const content = request.agent === 'writer'
        ? ['=== CHAPTER_TITLE ===', 'Formal', '=== CHAPTER_CONTENT ===', '字'.repeat(2000), '=== CHAPTER_END ==='].join('\n')
        : request.agent === 'auditor'
          ? JSON.stringify({ schemaVersion: 'formal-audit-provider-decision-v0', issues: [] })
          : (() => { throw new Error(`unexpected formal provider ${request.agent}`) })()
      return { content, sessionId: 'formal-book-manager', tokens: { prompt: 1, completion: 1 } }
    })
    let dispatchedInput: unknown
    let dispatchedContext: unknown
    const formalDispatch = vi.fn(async (input: unknown, context: unknown) => {
      formalCounts.writer += 1
      toolHosts.push((context as { readonly toolHost?: unknown }).toolHost)
      dispatchedInput = input
      dispatchedContext = context
      return productionWriter.invoke(input, context as never)
    })
    const replanner = vi.fn(async () => { throw new Error('Planner must not run during accepted-authority recovery') })
    const recomposer = vi.fn(async () => { throw new Error('legacy Composer must not run during formal recovery') })
    reopenedHandlers.set('planner', { name: 'planner', invoke: replanner })
    reopenedHandlers.set('composer', { name: 'composer', invoke: recomposer })
    reopenedHandlers.set('writer', { name: 'writer', invoke: formalDispatch })
    reopenedHandlers.set('auditor', { name: 'auditor', invoke: (input, ctx) => {
      if (typeof input === 'object' && input !== null && 'formalAuditorContext' in input) formalCounts.auditor += 1
      else formalCounts.legacyAuditor += 1
      toolHosts.push(ctx.toolHost)
      return productionAuditor.invoke(input, ctx)
    } })
    reopenedHandlers.set('reviser', { name: 'reviser', invoke: (input, ctx) => {
      if (typeof input === 'object' && input !== null && 'formalReviserContext' in input) formalCounts.reviser += 1
      else formalCounts.legacyReviser += 1
      toolHosts.push(ctx.toolHost)
      return productionReviser.invoke(input, ctx)
    } })
    reopened.pipeline.setActiveRunId('run-production-formal')
    reopened.pipeline.skipPlanning(1)
    expect(reopened.pipeline.pendingChapterSpecReceiptView()).toEqual({
      ...acceptedBeforeRestart,
      status: 'IDEMPOTENT',
    })
    const pinCalls = vi.spyOn(reopened.codexStore, 'assertEntryCurrent')
    const codexList = vi.spyOn(reopened.codexStore, 'list')
    const readinessReads = vi.spyOn(reopened.codexStore, 'listReadinessBlockers')
    const routeResolve = vi.spyOn(reopened.pipeline.router, 'resolve')
    const routeAlternates = vi.spyOn(reopened.pipeline.router, 'alternates')
    const recoveredComposed = await reopened.pipeline.compose({})
    expect(recoveredComposed).toHaveProperty('formalWriterContextBuild.executionContextId',
      (composed as { formalWriterContextBuild: { executionContextId: string } }).formalWriterContextBuild.executionContextId)
    const written = await reopened.pipeline.write({ context: recoveredComposed, memo: 'legacy must be ignored', targetWords: 2000 })
    expect(written).toHaveProperty('formalDraftStatus', 'AWAITING_AUDITOR')
    await expect(reopened.pipeline.audit({ chapterText: 'caller raw must be ignored' })).resolves.toMatchObject({ passed: true })
    expect(replanner).not.toHaveBeenCalled()
    expect(recomposer).not.toHaveBeenCalled()
    expect(formalDispatch).toHaveBeenCalledTimes(1)
    expect(formalDispatch.mock.calls[0]![0]).toHaveProperty('formalWriterContext.invocation.payload.payload.frozenToolCatalog', [])
    expect(formalDispatch.mock.calls[0]![1]).not.toHaveProperty('toolHost')
    expect(runtimeRequests.map((request) => request.agent)).toEqual(['writer', 'auditor'])
    expect(formalCounts).toEqual({ writer: 1, auditor: 1, reviser: 0, legacyAuditor: 0, legacyReviser: 0 })
    expect(toolHosts).toEqual([undefined, undefined])
    expect(codexList).not.toHaveBeenCalled()
    expect(readinessReads).not.toHaveBeenCalled()
    expect(routeResolve).not.toHaveBeenCalled()
    expect(routeAlternates).not.toHaveBeenCalled()
    expect(pinCalls).not.toHaveBeenCalled()
    const forgedInput = structuredClone(dispatchedInput) as {
      formalWriterContext: { bundleEnvelope: { payload: { targetAgent: string } } }
    }
    forgedInput.formalWriterContext.bundleEnvelope.payload.targetAgent = 'AUDITOR'
    host.runtime.execute.mockClear()
    await expect(productionWriter.invoke(forgedInput, dispatchedContext as never)).rejects.toThrow(/CONTEXT_HASH_MISMATCH/)
    expect(host.runtime.execute).not.toHaveBeenCalled()
    expect(reopened.pipeline.pendingChapterSpecReceiptView()?.artifactId).not.toBe('chapter-empty')

    bookManager.close()
    await bookManager.open(created.path)
    const committed = bookManager.getCurrent()!
    const committedRegistry = (committed.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const committedHandlers = (committedRegistry as unknown as { readonly handlers: Map<string, AgentHandler> }).handlers
    committedHandlers.set('planner', { name: 'planner', invoke: async () => { throw new Error('Planner must not run for committed recovery') } })
    committed.pipeline.setActiveRunId('run-production-formal')
    committed.pipeline.skipPlanning(1)
    const committedContext = await committed.pipeline.compose({})
    expect(committedContext).toHaveProperty('formalRecoveryStatus', 'COMMITTED')
    const committedWrite = await committed.pipeline.write({ context: committedContext, targetWords: 2000 })
    const formalReceipt = (committedWrite as { formalArtifactCommit: { artifactId: string; status: string } }).formalArtifactCommit
    expect(formalReceipt).toMatchObject({ status: 'COMMITTED' })
    expect(runtimeRequests.map((request) => request.agent)).toEqual(['writer', 'auditor'])

    bookManager.close()
    const journalPath = path.join(created.path, '.muses', 'runtime', 'writer-context-v0', 'writer-context.authority.journal')
    const journal = await readFile(journalPath)
    const tamperIndex = Math.floor(journal.length / 2)
    journal[tamperIndex] = journal[tamperIndex]! ^ 0x01
    await writeFile(journalPath, journal)
    await expect(bookManager.open(created.path)).rejects.toThrow(/CONTEXT_HASH_MISMATCH/)

  }, 180_000)

  it('reopens the exact scalar AWAITING_REVISER chain and commits only the Reviser child', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'muses-book-manager-writer-scalar-'))
    roots.push(parent)
    const created = await bookManager.create({
      path: parent,
      bookTitle: 'Formal Scalar Writer Context',
      genre: 'fantasy',
      platform: 'qidian',
      targetChapters: 10,
      chapterWordCount: 2000,
      synopsis: 'A typed scalar production bridge.',
    })
    const current = bookManager.getCurrent()!
    current.codexStore.create({
      id: 'codex:cheat:scalar', kind: 'cheat', name: '天演外挂',
      data: { cheatType: 'system', maxLevel: 10, abilities: [], usageConstraints: [] },
    })
    const registry = (current.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const handlers = (registry as unknown as { readonly handlers: Map<string, AgentHandler> }).handlers
    handlers.set('planner', {
      name: 'planner',
      invoke: async (input) => {
        const planningCatalogSnapshotId = (input as PlannerCatalogInput).planningCatalogSnapshotId
        const chapterNumber = (input as PlannerCatalogInput & { chapterNumber: number }).chapterNumber
        const suffix = chapterNumber === 1 ? '' : `-${chapterNumber}`
        const candidate: ChapterSpecCandidateV0 = {
          schemaVersion: 0, chapterId: `chapter-scalar${suffix}`, chapterNumber, planningCatalogSnapshotId,
          objective: 'State the exact typed ceiling', narrativeFunctions: ['SETUP'], riskFlags: [],
          beats: [{
            beatId: `beat-scalar${suffix}`, required: true,
            dependency: { kind: 'BOUND', codexUseIds: [`use-scalar${suffix}`] },
            intent: 'State the exact ceiling', orderAfter: [],
            proofCriteria: [{
              criterionId: `proof-scalar${suffix}`, claimSchemaId: 'claim.m1.scalar.number', claimSchemaVersion: 0, expected: 10,
            }],
            expectedStateDeltaIds: [],
          }],
          codexUses: [{
            useId: `use-scalar${suffix}`, entityId: 'codex:cheat:scalar', profile: 'CONSTRAIN', surfaceIntent: 'EXPLICIT', required: true,
          }],
          focalization: { mode: 'OMNISCIENT', scopeIds: ['narrator'] },
          length: { target: 2000, minAcceptable: 1700, metric: 'CJK_CONTENT_CHARS', includePunctuation: false, countingPolicyVersion: 'cjk-content-chars-v1' },
          expectedStateDeltas: [],
        }
        const memoText = `formal typed scalar ${chapterNumber}`
        return {
          chapterSpecCandidate: candidate,
          plannerMemoArtifact: {
            schemaVersion: 0, parserVersion: 'planner-chapter-spec-v2', chapterNumber,
            memoText, memoUtf8Hash: sha256Utf8(memoText), memoByteLength: new TextEncoder().encode(memoText).byteLength,
            candidateHash: chapterSpecCandidateHashV0(candidate),
          },
        }
      },
    })
    const legacyComposer = vi.fn(async () => { throw new Error('legacy Composer invoked') })
    handlers.set('composer', { name: 'composer', invoke: legacyComposer })
    const productionWriter = handlers.get('writer')!
    const productionAuditor = handlers.get('auditor')!
    const productionReviser = handlers.get('reviser')!
    const formalCounts = { writer: 0, auditor: 0, reviser: 0, legacyAuditor: 0, legacyReviser: 0 }
    const toolHosts: unknown[] = []
    handlers.set('writer', { name: 'writer', invoke: (input, ctx) => {
      formalCounts.writer += 1
      toolHosts.push(ctx.toolHost)
      return productionWriter.invoke(input, ctx)
    } })
    handlers.set('auditor', { name: 'auditor', invoke: (input, ctx) => {
      if (typeof input === 'object' && input !== null && 'formalAuditorContext' in input) formalCounts.auditor += 1
      else formalCounts.legacyAuditor += 1
      toolHosts.push(ctx.toolHost)
      return productionAuditor.invoke(input, ctx)
    } })
    handlers.set('reviser', { name: 'reviser', invoke: (input, ctx) => {
      if (typeof input === 'object' && input !== null && 'formalReviserContext' in input) formalCounts.reviser += 1
      else formalCounts.legacyReviser += 1
      toolHosts.push(ctx.toolHost)
      return productionReviser.invoke(input, ctx)
    } })
    const writerDraft = `天演外挂的最高等级是10。${'字'.repeat(2000)}`
    const revisedDraft = `天演外挂的最高等级是10。${'文'.repeat(2000)}`
    const providerRequests: string[] = []
    host.runtime.execute.mockImplementation(async (request: { readonly agent: string; readonly messages: readonly { readonly content: string }[] }) => {
      providerRequests.push(request.agent)
      let content: string
      if (request.agent === 'writer') {
        content = ['=== CHAPTER_TITLE ===', 'Scalar', '=== CHAPTER_CONTENT ===', writerDraft, '=== CHAPTER_END ==='].join('\n')
      } else if (request.agent === 'auditor') {
        content = JSON.stringify({
          schemaVersion: 'formal-audit-provider-decision-v0',
          issues: [{
            id: FORMAL_AUDIT_ISSUE_ID_V0,
            kind: 'SAFE_REVISION_REQUIRED_V0',
            evidence: { startUtf8Byte: 0, endUtf8Byte: 3 },
          }],
        })
      } else if (request.agent === 'reviser') {
        content = ['=== REVISED_CONTENT ===', revisedDraft, '=== REVISION_END ==='].join('\n')
      } else {
        throw new Error(`unexpected formal provider ${request.agent}`)
      }
      expect(request).not.toHaveProperty('toolHost')
      expect(request).not.toHaveProperty('tools')
      return { content, sessionId: 'formal-scalar-book-manager', tokens: { prompt: 1, completion: 1 } }
    })
    current.pipeline.setActiveRunId('run-production-scalar')
    current.pipeline.beginChapter(1)
    await current.pipeline.plan({ chapterNumber: 1 })
    current.pipeline.approvePlanMemo()
    const composed = await current.pipeline.compose({})
    expect(composed).toHaveProperty('formalWriterContextBuild.status', 'READY')
    const pinCalls = vi.spyOn(current.codexStore, 'assertEntryCurrent')
    const codexList = vi.spyOn(current.codexStore, 'list')
    const readinessReads = vi.spyOn(current.codexStore, 'listReadinessBlockers')
    const routeResolve = vi.spyOn(current.pipeline.router, 'resolve')
    const routeAlternates = vi.spyOn(current.pipeline.router, 'alternates')
    const written = await current.pipeline.write({ context: composed, memo: 'ignored', targetWords: 2000 })
    expect(written).toMatchObject({ chapterText: writerDraft, formalDraftStatus: 'AWAITING_AUDITOR' })
    await expect(current.pipeline.audit({ chapterText: 'caller raw ignored' })).resolves.toMatchObject({ passed: false })
    expect(providerRequests).toEqual(['writer', 'auditor'])
    expect(formalCounts).toEqual({ writer: 1, auditor: 1, reviser: 0, legacyAuditor: 0, legacyReviser: 0 })
    expect(toolHosts).toEqual([undefined, undefined])
    expect(legacyComposer).not.toHaveBeenCalled()
    expect(codexList).not.toHaveBeenCalled()
    expect(readinessReads).not.toHaveBeenCalled()
    expect(routeResolve).not.toHaveBeenCalled()
    expect(routeAlternates).not.toHaveBeenCalled()
    expect(pinCalls).toHaveBeenCalledTimes(2)
    const journalPath = path.join(created.path, '.muses', 'runtime', 'writer-context-v0', 'writer-context.authority.journal')
    const beforeRevision = await readFile(journalPath).then((value) => value.toString('utf8'), () => '')
    expect(beforeRevision).not.toContain('"schemaVersion":"artifact-commit-v3"')

    bookManager.close()
    await bookManager.open(created.path)
    const reopened = bookManager.getCurrent()!
    const reopenedRegistry = (reopened.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const reopenedHandlers = (reopenedRegistry as unknown as { readonly handlers: Map<string, AgentHandler> }).handlers
    const reopenedReviser = reopenedHandlers.get('reviser')!
    reopenedHandlers.set('planner', { name: 'planner', invoke: async () => { throw new Error('planner must not run during Reviser recovery') } })
    reopenedHandlers.set('composer', { name: 'composer', invoke: legacyComposer })
    reopenedHandlers.set('writer', { name: 'writer', invoke: async () => { throw new Error('Writer must not repeat during Reviser recovery') } })
    reopenedHandlers.set('auditor', { name: 'auditor', invoke: async () => { throw new Error('Auditor must not repeat during Reviser recovery') } })
    reopenedHandlers.set('reviser', { name: 'reviser', invoke: (input, ctx) => {
      formalCounts.reviser += 1
      toolHosts.push(ctx.toolHost)
      return reopenedReviser.invoke(input, ctx)
    } })
    reopened.pipeline.setActiveRunId('run-production-scalar')
    reopened.pipeline.skipPlanning(1)
    const reopenedPins = vi.spyOn(reopened.codexStore, 'assertEntryCurrent')
    const reopenedCodexList = vi.spyOn(reopened.codexStore, 'list')
    const reopenedReadiness = vi.spyOn(reopened.codexStore, 'listReadinessBlockers')
    const reopenedRouteResolve = vi.spyOn(reopened.pipeline.router, 'resolve')
    const reopenedRouteAlternates = vi.spyOn(reopened.pipeline.router, 'alternates')
    const recovered = await reopened.pipeline.compose({})
    expect(recovered).toHaveProperty('formalRecoveryStatus', 'AWAITING_REVISER')
    const recoveredWrite = await reopened.pipeline.write({ context: recovered, targetWords: 2000 })
    expect(recoveredWrite).toMatchObject({ chapterText: writerDraft, formalDraftStatus: 'AWAITING_REVISER' })
    await expect(reopened.pipeline.audit({})).resolves.toMatchObject({ passed: false })
    expect(providerRequests).toEqual(['writer', 'auditor'])
    const revised = await reopened.pipeline.revise({ chapterText: 'caller raw ignored' })
    expect(revised).toMatchObject({ revisedText: revisedDraft, formalArtifactCommit: { status: 'COMMITTED' } })
    expect(providerRequests).toEqual(['writer', 'auditor', 'reviser'])
    expect(formalCounts).toEqual({ writer: 1, auditor: 1, reviser: 1, legacyAuditor: 0, legacyReviser: 0 })
    expect(toolHosts).toEqual([undefined, undefined, undefined])
    expect(reopenedCodexList).not.toHaveBeenCalled()
    expect(reopenedReadiness).not.toHaveBeenCalled()
    expect(reopenedRouteResolve).not.toHaveBeenCalled()
    expect(reopenedRouteAlternates).not.toHaveBeenCalled()
    // One exact pre-provider Reviser fence plus one synchronous source-publication fence.
    expect(reopenedPins).toHaveBeenCalledTimes(2)
    const journal = (await readFile(journalPath)).toString('utf8')
    expect(journal).toContain('"schemaVersion":"artifact-commit-v3"')
    expect(journal).toContain('"producerAgent":"REVISER"')
    expect(journal).toContain(`"parentDraftHash":"${sha256Utf8(writerDraft)}"`)
    expect(journal).toContain(`"draftContentHash":"${sha256Utf8(revisedDraft)}"`)

    bookManager.close()
    await bookManager.open(created.path)
    const committed = bookManager.getCurrent()!
    committed.pipeline.setActiveRunId('run-production-scalar')
    committed.pipeline.skipPlanning(1)
    const committedContext = await committed.pipeline.compose({})
    expect(committedContext).toHaveProperty('formalRecoveryStatus', 'COMMITTED')
    expect(await committed.pipeline.write({ context: committedContext, targetWords: 2000 }))
      .toMatchObject({ chapterText: revisedDraft, formalDraftStatus: 'COMMITTED' })
    expect((await committed.pipeline.audit({})).passed).toBe(false)
    await expect(committed.pipeline.revise({})).resolves.toMatchObject({ revisedText: revisedDraft })
    expect(providerRequests).toEqual(['writer', 'auditor', 'reviser'])
  }, 240_000)

  it('fences live Codex drift immediately before Writer/provider invocation with no artifact', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'muses-book-manager-writer-scalar-stale-'))
    roots.push(parent)
    await bookManager.create({
      path: parent, bookTitle: 'Formal Scalar Source Fence', genre: 'fantasy', platform: 'qidian',
      targetChapters: 10, chapterWordCount: 2000, synopsis: 'Frozen validators and live publication fence.',
    })
    const current = bookManager.getCurrent()!
    current.codexStore.create({
      id: 'codex:cheat:scalar-stale', kind: 'cheat', name: '天演外挂',
      data: { cheatType: 'system', maxLevel: 10, abilities: [], usageConstraints: [] },
    })
    const registry = (current.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const handlers = (registry as unknown as { readonly handlers: Map<string, AgentHandler> }).handlers
    const composer = vi.fn(async () => { throw new Error('legacy Composer invoked') })
    const writer = vi.fn(async () => ({
      chapterTitle: 'Scalar', chapterText: `天演外挂的最高等级是10。${'字'.repeat(2000)}`, rawResponse: 'scalar',
    }))
    handlers.set('composer', { name: 'composer', invoke: composer })
    handlers.set('writer', { name: 'writer', invoke: writer })
    handlers.set('planner', {
      name: 'planner',
      invoke: async (input) => {
        const planningCatalogSnapshotId = (input as PlannerCatalogInput).planningCatalogSnapshotId
        const candidate: ChapterSpecCandidateV0 = {
          schemaVersion: 0, chapterId: 'chapter-scalar-stale', chapterNumber: 1, planningCatalogSnapshotId,
          objective: 'State the exact typed ceiling', narrativeFunctions: ['SETUP'], riskFlags: [],
          beats: [{
            beatId: 'beat-scalar-stale', required: true,
            dependency: { kind: 'BOUND', codexUseIds: ['use-scalar-stale'] },
            intent: 'State the exact ceiling', orderAfter: [],
            proofCriteria: [{
              criterionId: 'proof-scalar-stale', claimSchemaId: 'claim.m1.scalar.number', claimSchemaVersion: 0, expected: 10,
            }], expectedStateDeltaIds: [],
          }],
          codexUses: [{
            useId: 'use-scalar-stale', entityId: 'codex:cheat:scalar-stale',
            profile: 'CONSTRAIN', surfaceIntent: 'EXPLICIT', required: false,
          }],
          focalization: { mode: 'OMNISCIENT', scopeIds: ['narrator'] },
          length: { target: 2000, minAcceptable: 1700, metric: 'CJK_CONTENT_CHARS', includePunctuation: false, countingPolicyVersion: 'cjk-content-chars-v1' },
          expectedStateDeltas: [],
        }
        const memoText = 'formal typed scalar stale fence'
        return {
          chapterSpecCandidate: candidate,
          plannerMemoArtifact: {
            schemaVersion: 0, parserVersion: 'planner-chapter-spec-v2', chapterNumber: 1,
            memoText, memoUtf8Hash: sha256Utf8(memoText), memoByteLength: new TextEncoder().encode(memoText).byteLength,
            candidateHash: chapterSpecCandidateHashV0(candidate),
          },
        }
      },
    })
    current.pipeline.setActiveRunId('run-production-scalar-stale')
    current.pipeline.beginChapter(1)
    await current.pipeline.plan({ chapterNumber: 1 })
    current.pipeline.approvePlanMemo()
    const composed = await current.pipeline.compose({})
    expect(composed).toHaveProperty('formalWriterContextBuild.status', 'READY')
    const telemetryBeforeWrite = current.pipeline.latestPhase1GuardrailSnapshot()
    const sourceBeforeDrift = current.codexStore.get('codex:cheat:scalar-stale')!
    current.codexStore.update(sourceBeforeDrift.id, sourceBeforeDrift.version, {
      kind: 'cheat', ops: [{ op: 'set', field: 'notes', value: 'revision-pinned metadata drift' }],
    })
    const pinSpy = vi.spyOn(current.codexStore, 'assertEntryCurrent')
    await expect(current.pipeline.write({ context: composed, memo: 'ignored', targetWords: 2000 }))
      .rejects.toMatchObject({ code: 'STALE_CONTEXT' })
    expect(current.pipeline.phase()).toBe('awaiting_write')
    expect(current.pipeline.latestPhase1GuardrailSnapshot()).toEqual(telemetryBeforeWrite)
    expect(writer).not.toHaveBeenCalled()
    expect(pinSpy).toHaveBeenCalledTimes(1)
    expect(composer).not.toHaveBeenCalled()
  }, 60_000)

  it('blocks unsupported nonempty Codex without invoking legacy Composer or Writer', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'muses-book-manager-writer-context-blocked-'))
    roots.push(parent)
    await bookManager.create({
      path: parent,
      bookTitle: 'Blocked Writer Context Runtime',
      genre: 'fantasy',
      platform: 'qidian',
      targetChapters: 10,
      chapterWordCount: 2000,
      synopsis: 'Unsupported authority must fail closed.',
    })
    const current = bookManager.getCurrent()!
    const registry = (current.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const handlers = (registry as unknown as { readonly handlers: Map<string, AgentHandler> }).handlers
    const composer = vi.fn(async () => ({ legacy: true }))
    const writer = vi.fn(async () => ({ chapterTitle: 'unreachable', chapterText: 'unreachable' }))
    handlers.set('composer', { name: 'composer', invoke: composer })
    handlers.set('writer', { name: 'writer', invoke: writer })

    current.pipeline.setActiveRunId('run-production-blocked')
    current.codexStore.create({ id: 'codex:character:legacy', kind: 'character', name: '旧角色', data: { role: 'ally' } })
    handlers.set('planner', {
      name: 'planner',
      invoke: async (input) => {
        const planningCatalogSnapshotId = (input as PlannerCatalogInput).planningCatalogSnapshotId
        const candidate = strictCandidate(
          resolveCatalogEntityId(input, '旧角色'),
          planningCatalogSnapshotId,
        )
        const memoText = 'unsupported typed authority must block'
        return {
          chapterSpecCandidate: candidate,
          plannerMemoArtifact: {
            schemaVersion: 0, parserVersion: 'planner-chapter-spec-v2', chapterNumber: 1,
            memoText, memoUtf8Hash: sha256Utf8(memoText), memoByteLength: new TextEncoder().encode(memoText).byteLength,
            candidateHash: chapterSpecCandidateHashV0(candidate),
          },
        }
      },
    })
    current.pipeline.beginChapter(1)
    await current.pipeline.plan({ chapterNumber: 1 })
    current.pipeline.approvePlanMemo()
    await expect(current.pipeline.compose({})).rejects.toThrow(/UNSUPPORTED_CANON_CONSTRAINT/)
    expect(composer).not.toHaveBeenCalled()
    expect(writer).not.toHaveBeenCalled()
  })

  it('runs a strict Planner result through the real BookManager-owned Pipeline authorities', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'muses-book-manager-chapter-spec-'))
    roots.push(parent)
    await bookManager.create({
      path: parent,
      bookTitle: 'Trusted ChapterSpec Runtime',
      genre: 'fantasy',
      platform: 'qidian',
      targetChapters: 10,
      chapterWordCount: 3000,
      synopsis: '林秋必须在风暴来临前作出选择。',
    })
    const current = bookManager.getCurrent()!
    current.codexStore.create({
      id: 'codex:character:lin',
      kind: 'character',
      name: '林秋',
      data: { role: 'protagonist' },
    })
    const memoText = '---\nchapter: 1\ngoal: trusted\n---\n林秋必须做出选择。'
    const plannerResult = (
      input: unknown,
      text: string,
      useLegacyFakeSupport = false,
    ) => {
      const planningCatalogSnapshotId = (input as PlannerCatalogInput).planningCatalogSnapshotId
      const candidate = strictCandidate(
        resolveCatalogEntityId(input, '林秋'),
        planningCatalogSnapshotId,
        useLegacyFakeSupport,
      )
      return {
        chapterSpecCandidate: candidate,
        plannerMemoArtifact: {
          schemaVersion: 0 as const,
          parserVersion: 'planner-chapter-spec-v2',
          chapterNumber: 1,
          memoText: text,
          memoUtf8Hash: sha256Utf8(text),
          memoByteLength: new TextEncoder().encode(text).byteLength,
          candidateHash: chapterSpecCandidateHashV0(candidate),
        },
      }
    }
    const registry = (current.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const handlers = (registry as unknown as {
      readonly handlers: Map<string, AgentHandler>
    }).handlers
    handlers.set('planner', {
      name: 'planner',
      invoke: async (input) => plannerResult(input, memoText),
    })

    current.pipeline.beginChapter(1)
    await expect(current.pipeline.plan({ chapterNumber: 1 })).resolves.toBeDefined()
    expect(current.pipeline.pendingChapterSpecReceiptView()).toMatchObject({
      status: 'APPLIED',
      artifactId: `chapter-spec:${current.summary.bookId}:chapter-1`,
      revision: {
        authority: `book-manager:${current.summary.bookId}:chapter-spec:revision`,
        revision: 'r1',
      },
    })

    current.pipeline.rejectPlanMemo('exercise retained Codex detector')
    current.pipeline.reset()
    const alou = current.codexStore.create({
      id: 'codex:character:alou',
      kind: 'character',
      name: '阿萝',
      aliases: ['A-Luo', 'A Luo'],
      data: { role: 'ally' },
    })
    const unboundMemoText = `${memoText}\nＡ　　ＬＵＯ，也就是Ａ\u200b－ＬＵＯ，在门外等待。`
    const listSpy = vi.spyOn(current.codexStore, 'list')
    let listCallsAtPlanner = -1
    handlers.set('planner', {
      name: 'planner',
      invoke: async (input) => {
        listCallsAtPlanner = listSpy.mock.calls.length
        current.codexStore.archive(alou.id, alou.version)
        return plannerResult(input, unboundMemoText)
      },
    })
    current.pipeline.beginChapter(1)
    await expect(current.pipeline.plan({ chapterNumber: 1 })).rejects.toMatchObject({
      code: 'UNBOUND_CODEX_MENTION',
    })
    expect(current.pipeline.pendingChapterSpecReceiptView()).toBeUndefined()
    expect(listCallsAtPlanner).toBeGreaterThan(0)
    expect(listSpy).toHaveBeenCalledTimes(listCallsAtPlanner)
  })

  it('detects a decomposed Greek combining sequence against the frozen precomposed catalog surface', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'muses-book-manager-greek-normalization-'))
    roots.push(parent)
    await bookManager.create({
      path: parent,
      bookTitle: 'Pinned Greek Normalization',
      genre: 'fantasy',
      platform: 'qidian',
      targetChapters: 10,
      chapterWordCount: 3000,
      synopsis: '组合序列必须使用固定的全字符串归一化。',
    })
    const current = bookManager.getCurrent()!
    current.codexStore.create({ id: 'codex:character:lin', kind: 'character', name: '林秋', data: { role: 'protagonist' } })
    current.codexStore.create({ id: 'codex:character:greek', kind: 'character', name: '\u1f88', data: { role: 'ally' } })
    const registry = (current.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const handlers = (registry as unknown as { readonly handlers: Map<string, AgentHandler> }).handlers
    handlers.set('planner', {
      name: 'planner',
      invoke: async (input) => {
        const catalogInput = input as PlannerCatalogInput
        expect(catalogInput.planningCatalogView.normalizationPolicyVersion)
          .toBe(PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0)
        const source = strictCandidate(
          resolveCatalogEntityId(input, '林秋'),
          catalogInput.planningCatalogSnapshotId,
        )
        const text = '---\nchapter: 1\ngoal: greek\n---\n\u0391\u0313\u0345 arrives.'
        return {
          chapterSpecCandidate: source,
          plannerMemoArtifact: {
            schemaVersion: 0,
            parserVersion: 'planner-chapter-spec-v2',
            chapterNumber: 1,
            memoText: text,
            memoUtf8Hash: sha256Utf8(text),
            memoByteLength: new TextEncoder().encode(text).byteLength,
            candidateHash: chapterSpecCandidateHashV0(source),
          },
        }
      },
    })
    current.pipeline.beginChapter(1)
    await expect(current.pipeline.plan({ chapterNumber: 1 })).rejects.toMatchObject({
      code: 'UNBOUND_CODEX_MENTION',
    })
  })

  it('detects unbound mentions across every forbidden embedded control class', async () => {
    for (const [label, control] of [
      ['c1', '\u0085'],
      ['c0', '\u0001'],
      ['non-default-cf', '\u0600'],
      ['lone-surrogate', '\ud800'],
      ['line-separator', '\u2028'],
    ] as const) {
      const parent = await mkdtemp(path.join(tmpdir(), `muses-book-manager-control-${label}-`))
      roots.push(parent)
      await bookManager.create({
        path: parent,
        bookTitle: `Control ${label}`,
        genre: 'fantasy',
        platform: 'qidian',
        targetChapters: 10,
        chapterWordCount: 3000,
        synopsis: '控制字符不能绕过未绑定提及检测。',
      })
      const current = bookManager.getCurrent()!
      current.codexStore.create({
        id: 'codex:character:lin',
        kind: 'character',
        name: '林秋',
        data: { role: 'protagonist' },
      })
      current.codexStore.create({
        id: 'codex:character:alice',
        kind: 'character',
        name: 'Alice',
        data: { role: 'ally' },
      })
      const registry = (current.pipeline as unknown as { readonly registry: AgentRegistry }).registry
      const handlers = (registry as unknown as {
        readonly handlers: Map<string, AgentHandler>
      }).handlers
      handlers.set('planner', {
        name: 'planner',
        invoke: async (input) => {
          const catalogInput = input as PlannerCatalogInput
          const source = strictCandidate(
            resolveCatalogEntityId(input, '林秋'),
            catalogInput.planningCatalogSnapshotId,
          )
          const text = `---\nchapter: 1\ngoal: controls\n---\nAl${control}ice arrives.`
          return {
            chapterSpecCandidate: source,
            plannerMemoArtifact: {
              schemaVersion: 0,
              parserVersion: 'planner-chapter-spec-v2',
              chapterNumber: 1,
              memoText: text,
              memoUtf8Hash: sha256Utf8(text),
              memoByteLength: new TextEncoder().encode(text).byteLength,
              candidateHash: chapterSpecCandidateHashV0(source),
            },
          }
        },
      })

      current.pipeline.beginChapter(1)
      await expect(current.pipeline.plan({ chapterNumber: 1 }), label).rejects.toMatchObject({
        code: 'UNBOUND_CODEX_MENTION',
      })
      expect(current.pipeline.pendingChapterSpecReceiptView()).toBeUndefined()
      bookManager.close()
    }
  })

  it('maps bounded memo-fold expansion to CONTEXT_WORK_LIMIT', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'muses-book-manager-memo-fold-limit-'))
    roots.push(parent)
    await bookManager.create({
      path: parent,
      bookTitle: 'Bounded Memo Fold',
      genre: 'fantasy',
      platform: 'qidian',
      targetChapters: 10,
      chapterWordCount: 3000,
      synopsis: '备忘录折叠必须保持确定的工作量上限。',
    })
    const current = bookManager.getCurrent()!
    current.codexStore.create({
      id: 'codex:character:lin',
      kind: 'character',
      name: '林秋',
      data: { role: 'protagonist' },
    })
    const registry = (current.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const handlers = (registry as unknown as {
      readonly handlers: Map<string, AgentHandler>
    }).handlers
    handlers.set('planner', {
      name: 'planner',
      invoke: async (input) => {
        const catalogInput = input as PlannerCatalogInput
        const source = strictCandidate(
          resolveCatalogEntityId(input, '林秋'),
          catalogInput.planningCatalogSnapshotId,
        )
        const text = '\ufdfa'.repeat(130_000)
        return {
          chapterSpecCandidate: source,
          plannerMemoArtifact: {
            schemaVersion: 0,
            parserVersion: 'planner-chapter-spec-v2',
            chapterNumber: 1,
            memoText: text,
            memoUtf8Hash: sha256Utf8(text),
            memoByteLength: new TextEncoder().encode(text).byteLength,
            candidateHash: chapterSpecCandidateHashV0(source),
          },
        }
      },
    })

    current.pipeline.beginChapter(1)
    await expect(current.pipeline.plan({ chapterNumber: 1 })).rejects.toMatchObject({
      code: 'CONTEXT_WORK_LIMIT',
    })
    expect(current.pipeline.pendingChapterSpecReceiptView()).toBeUndefined()
  })

  it('maps a one-million-mark combining run to CONTEXT_WORK_LIMIT without leaking RangeError', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'muses-book-manager-combining-limit-'))
    roots.push(parent)
    await bookManager.create({
      path: parent,
      bookTitle: 'Bounded Combining Normalization',
      genre: 'fantasy',
      platform: 'qidian',
      targetChapters: 10,
      chapterWordCount: 3000,
      synopsis: '组合符运行必须保持标准错误边界。',
    })
    const current = bookManager.getCurrent()!
    current.codexStore.create({
      id: 'codex:character:lin',
      kind: 'character',
      name: '林秋',
      data: { role: 'protagonist' },
    })
    const registry = (current.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const handlers = (registry as unknown as {
      readonly handlers: Map<string, AgentHandler>
    }).handlers
    handlers.set('planner', {
      name: 'planner',
      invoke: async (input) => {
        const catalogInput = input as PlannerCatalogInput
        const source = strictCandidate(
          resolveCatalogEntityId(input, '林秋'),
          catalogInput.planningCatalogSnapshotId,
        )
        const text = '\u0301'.repeat(1_000_000)
        return {
          chapterSpecCandidate: source,
          plannerMemoArtifact: {
            schemaVersion: 0,
            parserVersion: 'planner-chapter-spec-v2',
            chapterNumber: 1,
            memoText: text,
            memoUtf8Hash: sha256Utf8(text),
            memoByteLength: new TextEncoder().encode(text).byteLength,
            candidateHash: chapterSpecCandidateHashV0(source),
          },
        }
      },
    })

    current.pipeline.beginChapter(1)
    let caught: unknown
    try {
      await current.pipeline.plan({ chapterNumber: 1 })
    } catch (error) {
      caught = error
    }
    expect(caught).toMatchObject({ code: 'CONTEXT_WORK_LIMIT' })
    expect(caught).not.toBeInstanceOf(RangeError)
    expect(current.pipeline.pendingChapterSpecReceiptView()).toBeUndefined()
  })

  it('rejects normalized cross-entity catalog collisions before invoking Planner', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'muses-book-manager-catalog-collision-'))
    roots.push(parent)
    await bookManager.create({
      path: parent,
      bookTitle: 'Ambiguous ChapterSpec Catalog',
      genre: 'fantasy',
      platform: 'qidian',
      targetChapters: 10,
      chapterWordCount: 3000,
      synopsis: '目录表面必须唯一。',
    })
    const current = bookManager.getCurrent()!
    current.codexStore.create({
      id: 'codex:character:one',
      kind: 'character',
      name: 'Ａ－ＬＵＯ',
      data: { role: 'ally' },
    })
    current.codexStore.create({
      id: 'codex:character:two',
      kind: 'character',
      name: '旁人',
      aliases: ['a-luo'],
      data: { role: 'minor' },
    })
    const registry = (current.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const handlers = (registry as unknown as {
      readonly handlers: Map<string, AgentHandler>
    }).handlers
    const invoke = vi.fn()
    handlers.set('planner', { name: 'planner', invoke })

    current.pipeline.beginChapter(1)
    let caught: unknown
    try {
      await current.pipeline.plan({ chapterNumber: 1 })
    } catch (error) {
      caught = error
    }
    expect(caught).toMatchObject({
      code: 'AMBIGUOUS_FACT',
    })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('rejects an oversized catalog surface before hashing or prompting', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'muses-book-manager-catalog-limit-'))
    roots.push(parent)
    await bookManager.create({
      path: parent,
      bookTitle: 'Bounded ChapterSpec Catalog',
      genre: 'fantasy',
      platform: 'qidian',
      targetChapters: 10,
      chapterWordCount: 3000,
      synopsis: '目录必须有工作量上限。',
    })
    const current = bookManager.getCurrent()!
    current.codexStore.create({
      id: 'codex:character:oversized',
      kind: 'character',
      name: '界'.repeat(700_000),
      data: { role: 'minor' },
    })
    const registry = (current.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const handlers = (registry as unknown as {
      readonly handlers: Map<string, AgentHandler>
    }).handlers
    const invoke = vi.fn()
    handlers.set('planner', { name: 'planner', invoke })

    current.pipeline.beginChapter(1)
    await expect(current.pipeline.plan({ chapterNumber: 1 })).rejects.toMatchObject({
      code: 'CONTEXT_WORK_LIMIT',
    })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('rejects 300k raw aliases by count before reading or normalizing alias items', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'muses-book-manager-alias-limit-'))
    roots.push(parent)
    await bookManager.create({
      path: parent,
      bookTitle: 'Bounded ChapterSpec Aliases',
      genre: 'fantasy',
      platform: 'qidian',
      targetChapters: 10,
      chapterWordCount: 3000,
      synopsis: '别名输入必须先限流。',
    })
    const current = bookManager.getCurrent()!
    const entry = current.codexStore.create({
      id: 'codex:character:alias-limit',
      kind: 'character',
      name: '别名角色',
      data: { role: 'minor' },
    })
    const rawAliases = new Proxy(Array<string>(300_001).fill('duplicate'), {
      get(target, property, receiver) {
        if (property === 'length') return Reflect.get(target, property, receiver)
        throw new Error(`raw alias item ${String(property)} was read before count rejection`)
      },
    })
    vi.spyOn(current.codexStore, 'list').mockReturnValue([{ ...entry, aliases: rawAliases }])
    const registry = (current.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const handlers = (registry as unknown as {
      readonly handlers: Map<string, AgentHandler>
    }).handlers
    const invoke = vi.fn()
    handlers.set('planner', { name: 'planner', invoke })

    current.pipeline.beginChapter(1)
    await expect(current.pipeline.plan({ chapterNumber: 1 })).rejects.toMatchObject({
      code: 'CONTEXT_WORK_LIMIT',
    })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('rejects the former hand-authored scalar support IDs in production', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'muses-book-manager-chapter-spec-fake-'))
    roots.push(parent)
    await bookManager.create({
      path: parent,
      bookTitle: 'Unsupported ChapterSpec Registry',
      genre: 'fantasy',
      platform: 'qidian',
      targetChapters: 10,
      chapterWordCount: 3000,
      synopsis: '林秋必须在风暴来临前作出选择。',
    })
    const current = bookManager.getCurrent()!
    current.codexStore.create({
      id: 'codex:character:lin',
      kind: 'character',
      name: '林秋',
      data: { role: 'protagonist' },
    })
    const registry = (current.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const handlers = (registry as unknown as {
      readonly handlers: Map<string, AgentHandler>
    }).handlers
    handlers.set('planner', {
      name: 'planner',
      invoke: async (input) => {
        const planningCatalogSnapshotId = (input as PlannerCatalogInput).planningCatalogSnapshotId
        const fake = strictCandidate(resolveCatalogEntityId(input, '林秋'), planningCatalogSnapshotId, true)
        const text = '---\nchapter: 1\ngoal: unsupported\n---\n林秋必须做出选择。'
        return {
          chapterSpecCandidate: fake,
          plannerMemoArtifact: {
            schemaVersion: 0,
            parserVersion: 'planner-chapter-spec-v2',
            chapterNumber: 1,
            memoText: text,
            memoUtf8Hash: sha256Utf8(text),
            memoByteLength: new TextEncoder().encode(text).byteLength,
            candidateHash: chapterSpecCandidateHashV0(fake),
          },
        }
      },
    })

    current.pipeline.beginChapter(1)
    await expect(current.pipeline.plan({ chapterNumber: 1 })).rejects.toMatchObject({
      code: 'UNSUPPORTED_CANON_CONSTRAINT',
    })
    expect(current.pipeline.pendingChapterSpecReceiptView()).toBeUndefined()
  })

  it('changes the runtime catalog identity when canonical name, aliases, or kind drift', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'muses-book-manager-catalog-identity-'))
    roots.push(parent)
    await bookManager.create({
      path: parent,
      bookTitle: 'Catalog Identity Character',
      genre: 'fantasy',
      platform: 'qidian',
      targetChapters: 10,
      chapterWordCount: 3000,
      synopsis: '目录身份必须固定。',
    })
    const current = bookManager.getCurrent()!
    let entity = current.codexStore.create({
      id: 'codex:stable:entity',
      kind: 'character',
      name: '林秋',
      aliases: ['Lin Qiu'],
      data: { role: 'protagonist' },
    })
    const registry = (current.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const handlers = (registry as unknown as {
      readonly handlers: Map<string, AgentHandler>
    }).handlers
    const snapshotIds: string[] = []
    handlers.set('planner', {
      name: 'planner',
      invoke: async (input) => {
        snapshotIds.push((input as PlannerCatalogInput).planningCatalogSnapshotId)
        return {
          frontmatter: { chapter: 1, goal: 'catalog', isGoldenOpening: false, threadRefs: [], wordBudget: 3000 },
          body: 'Catalog-only legacy memo.',
          rawResponse: 'Catalog-only legacy memo.',
        }
      },
    })

    current.pipeline.beginChapter(1)
    await current.pipeline.plan({ chapterNumber: 1 })
    current.pipeline.rejectPlanMemo('rename')
    current.pipeline.reset()
    entity = current.codexStore.update(entity.id, entity.version, {
      kind: 'character',
      ops: [{ op: 'set', field: 'name', value: '林秋改名' }],
    }).entry
    current.pipeline.beginChapter(1)
    await current.pipeline.plan({ chapterNumber: 1 })
    current.pipeline.rejectPlanMemo('alias')
    current.pipeline.reset()
    entity = current.codexStore.update(entity.id, entity.version, {
      kind: 'character',
      ops: [{ op: 'set', field: 'aliases', value: ['Lin Qiu', '小秋'] }],
    }).entry
    current.pipeline.beginChapter(1)
    await current.pipeline.plan({ chapterNumber: 1 })
    expect(new Set(snapshotIds)).toHaveLength(3)

    bookManager.close()
    const kindParent = await mkdtemp(path.join(tmpdir(), 'muses-book-manager-catalog-kind-'))
    roots.push(kindParent)
    await bookManager.create({
      path: kindParent,
      bookTitle: 'Catalog Identity Glossary',
      genre: 'fantasy',
      platform: 'qidian',
      targetChapters: 10,
      chapterWordCount: 3000,
      synopsis: '目录身份必须固定。',
    })
    const kindCurrent = bookManager.getCurrent()!
    kindCurrent.codexStore.create({
      id: 'codex:stable:entity',
      kind: 'glossary',
      name: '林秋',
      aliases: ['Lin Qiu'],
      data: { fields: {} },
    })
    const kindRegistry = (kindCurrent.pipeline as unknown as { readonly registry: AgentRegistry }).registry
    const kindHandlers = (kindRegistry as unknown as {
      readonly handlers: Map<string, AgentHandler>
    }).handlers
    let kindSnapshotId = ''
    kindHandlers.set('planner', {
      name: 'planner',
      invoke: async (input) => {
        kindSnapshotId = (input as PlannerCatalogInput).planningCatalogSnapshotId
        return {
          frontmatter: { chapter: 1, goal: 'catalog', isGoldenOpening: false, threadRefs: [], wordBudget: 3000 },
          body: 'Catalog-only legacy memo.',
          rawResponse: 'Catalog-only legacy memo.',
        }
      },
    })
    kindCurrent.pipeline.beginChapter(1)
    await kindCurrent.pipeline.plan({ chapterNumber: 1 })
    expect(kindSnapshotId).not.toBe(snapshotIds[0])
  })
})
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
