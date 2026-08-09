import { mkdtemp, rm } from 'node:fs/promises'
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
import {
  type AgentHandler,
  type AgentRegistry,
  chapterSpecCandidateHashV0,
  sha256Utf8,
} from '@muses/writing-core'

import * as bookManagerModule from './book-manager'

const { bookManager } = bookManagerModule

const roots: string[] = []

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

describe('BookManager ChapterSpec production composition', () => {
  it('keeps the production authority factory absent from the raw module namespace', () => {
    expect(Object.prototype.hasOwnProperty.call(
      bookManagerModule,
      'createChapterSpecRuntimeDependencies',
    )).toBe(false)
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
    const entry = current.codexStore.create({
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
      const planningCatalogSnapshotId = (input as {
        readonly planningCatalogSnapshotId: string
      }).planningCatalogSnapshotId
      const candidate = strictCandidate(entry.id, planningCatalogSnapshotId, useLegacyFakeSupport)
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
    current.codexStore.create({
      id: 'codex:character:alou',
      kind: 'character',
      name: '阿萝',
      data: { role: 'ally' },
    })
    const unboundMemoText = `${memoText}\n阿萝在门外等待。`
    handlers.set('planner', {
      name: 'planner',
      invoke: async (input) => plannerResult(input, unboundMemoText),
    })
    current.pipeline.beginChapter(1)
    await expect(current.pipeline.plan({ chapterNumber: 1 })).rejects.toMatchObject({
      code: 'UNBOUND_CODEX_MENTION',
    })
    expect(current.pipeline.pendingChapterSpecReceiptView()).toBeUndefined()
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
    const entry = current.codexStore.create({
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
        const planningCatalogSnapshotId = (input as {
          readonly planningCatalogSnapshotId: string
        }).planningCatalogSnapshotId
        const fake = strictCandidate(entry.id, planningCatalogSnapshotId, true)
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
})
