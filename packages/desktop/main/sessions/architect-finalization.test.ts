import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ArchitectFinalizationReceiptStore,
  CodexProposalStore,
  CodexStore,
  EditProposalStore,
  type Pipeline,
} from '@muses/writing-core'
import {
  emptyRuntimeState,
  type FoundationDraftV1,
  type FoundationDraftV2,
  type RuntimeState,
} from '@muses/writing-contracts'
import {
  serializeHookDocument,
  serializeVolumeMapDocument,
} from '@muses/writing-formats'
import { gateWorkshopBookBible } from '../ipc/bookbible-format-gate.js'
import { BookBibleDraftStore } from './bookbible-draft-store.js'
import { finalizeArchitectDraft } from './architect-finalization.js'

const CREATED_AT = '2026-07-19T12:00:00.000Z'

function foundation(overrides: Partial<FoundationDraftV1> = {}): FoundationDraftV1 {
  return {
    storyFrame: '旧城失火，沈砚追查真凶。',
    volumeMap: serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '追凶',
        emotionalArc: '压抑 → 反击',
        objective: '找到纵火者',
        keyResults: ['锁定嫌疑人'],
        bridgePromise: '真凶另有其人',
        irreversibleEvent: '旧城焚毁',
      }],
      pacingPrinciples: ['每三章推进一次线索'],
    }),
    roles: `---ROLE---
name: 沈砚
tier: major
---CONTENT---
冷静克制的追凶者。
`,
    bookRules: `protagonist:
  name: 沈砚
  behavioralConstraints: [不伤无辜]
genreLock:
  primary: 悬疑
`,
    pendingHooks: serializeHookDocument([{
      id: 'H001',
      description: '纵火者身份',
      type: 'mystery',
      status: 'planted',
      startChapter: 0,
      lastAdvancedChapter: 0,
      expectedPayoff: '揭晓真凶',
      payoffTiming: 'mid-arc',
      coreHook: true,
      notes: '',
    }]),
    ...overrides,
  }
}

function pipelineHarness(initial = emptyRuntimeState()): {
  pipeline: Pipeline
  state: () => RuntimeState
  apply: ReturnType<typeof vi.fn>
} {
  let state = structuredClone(initial)
  const apply = vi.fn((projection: {
    storyFrame: string
    volumeMap: string
    roles: string
    bookRules: string
    pendingHooks: string
  }) => {
    const previous = structuredClone(state)
    state = {
      ...state,
      codexSeeded: true,
      bookBible: {
        ...state.bookBible,
        storyFrame: projection.storyFrame,
        volumeMap: projection.volumeMap,
        roles: projection.roles,
        bookRules: projection.bookRules,
        rawPendingHooks: projection.pendingHooks,
      },
    }
    let undone = false
    let committed = false
    return {
      state,
      commit: () => {
        committed = true
      },
      undo: () => {
        if (undone) return
        state = previous
        undone = true
      },
      get committed() {
        return committed
      },
    }
  })
  return {
    pipeline: {
      runtimeState: () => state,
      applyBookBibleDraftTransaction: apply,
    } as unknown as Pipeline,
    state: () => structuredClone(state),
    apply,
  }
}

describe('finalizeArchitectDraft', () => {
  let root: string
  let draftStore: BookBibleDraftStore
  let codexStore: CodexStore
  let codexProposalStore: CodexProposalStore
  let editProposalStore: EditProposalStore

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'muses-architect-finalize-'))
    draftStore = new BookBibleDraftStore()
    codexStore = CodexStore.load(root)
    codexProposalStore = CodexProposalStore.load(root)
    editProposalStore = EditProposalStore.load(root)
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  function writeCandidate(content: FoundationDraftV1): ReturnType<typeof gateWorkshopBookBible> {
    draftStore.write(root, {
      index: 1,
      architectOutput: content,
      auditReport: null,
      status: 'pending',
      createdAt: CREATED_AT,
    })
    const gate = gateWorkshopBookBible(content)
    if (gate.status === 'invalid' || gate.status === 'needs_input') {
      throw new Error(`test fixture failed gate: ${gate.status}`)
    }
    return gate
  }

  it('commits Chapter 0 Codex, runtime truth, final marker, and ownership receipt', () => {
    const candidate = foundation()
    const gate = writeCandidate(candidate)
    const runtime = pipelineHarness()

    const result = finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 0,
      expectedFoundationVersion: 1,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: candidate,
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      now: () => CREATED_AT,
    })

    expect(result.mode).toBe('applied')
    expect(codexStore.list().map((entry) => entry.kind)).toEqual(
      expect.arrayContaining(['character', 'world_rule', 'hook']),
    )
    expect(runtime.state().codexSeeded).toBe(true)
    expect(draftStore.list(root).finalIndex).toBe(1)
    expect(draftStore.read(root, 1)?.finalRevision).toBe(1)
    const receipt = new ArchitectFinalizationReceiptStore(root).read()
    expect(receipt?.foundationVersion).toBe(1)
    expect(Object.keys(receipt?.entryVersions ?? {})).toEqual(
      expect.arrayContaining(codexStore.list().map((entry) => entry.id)),
    )
    expect(runtime.apply.mock.results[0]?.value.committed).toBe(true)
  })

  it('treats an exact Chapter 0 finalization retry as a durable no-op', () => {
    const candidate = foundation()
    const gate = writeCandidate(candidate)
    const runtime = pipelineHarness()
    const args = {
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 0,
      expectedFoundationVersion: 1 as const,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: candidate,
    }
    const deps = {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
      now: () => CREATED_AT,
    }

    finalizeArchitectDraft(args, deps)
    const receiptBefore = new ArchitectFinalizationReceiptStore(root).read()
    const codexBefore = codexStore.list()
    const runtimeBefore = runtime.state()
    const finalBefore = draftStore.read(root, 1)

    const retry = finalizeArchitectDraft(args, {
      ...deps,
      now: () => '2026-07-19T13:00:00.000Z',
    })

    expect(retry).toEqual({ mode: 'applied', changedIds: [], conflicts: [] })
    expect(runtime.apply).toHaveBeenCalledTimes(1)
    expect(new ArchitectFinalizationReceiptStore(root).read()).toEqual(receiptBefore)
    expect(codexStore.list()).toEqual(codexBefore)
    expect(runtime.state()).toEqual(runtimeBefore)
    expect(draftStore.read(root, 1)).toEqual(finalBefore)
  })

  it('rolls Codex and runtime back when the durable final marker fails', () => {
    const candidate = foundation()
    const gate = writeCandidate(candidate)
    const runtime = pipelineHarness()
    vi.spyOn(draftStore, 'markRevisionFinalTransaction').mockImplementation(() => {
      throw new Error('injected final marker failure')
    })

    expect(() => finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 0,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: candidate,
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
    })).toThrow(/injected final marker failure/)

    expect(codexStore.list()).toEqual([])
    expect(runtime.state()).toEqual(emptyRuntimeState())
    expect(draftStore.list(root).finalIndex).toBeNull()
    expect(new ArchitectFinalizationReceiptStore(root).read()).toBeNull()
  })

  it('rejects an unapproved V2 secret before any Chapter 0 store is mutated', () => {
    const fallbackReport = gateWorkshopBookBible(foundation())
    if (fallbackReport.status === 'invalid' || fallbackReport.status === 'needs_input') {
      throw new Error('fallback format report fixture is invalid')
    }
    const content: FoundationDraftV2 = {
      schemaVersion: 2,
      story_frame: '四卡 Story Frame',
      volume_map: foundation().volumeMap,
      codex_entries: [{
        id: 'codex:secret:pending',
        kind: 'secret',
        name: '尚未确认的真相',
        data: {
          text: '沈砚是失踪皇子',
          secretKind: 'identity',
          status: 'hidden',
          clues: [],
          authorApproved: false,
        },
      }],
      pending_hooks: foundation().pendingHooks,
    }
    draftStore.write(root, {
      index: 1,
      architectOutput: content,
      auditReport: null,
      status: 'pending',
      createdAt: CREATED_AT,
    })
    const runtime = pipelineHarness()

    expect(() => finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 0,
      expectedFoundationVersion: 2,
      content,
      formatReport: fallbackReport.formatReport,
      runtimeProjection: {
        storyFrame: content.story_frame,
        volumeMap: content.volume_map,
        roles: '',
        bookRules: '',
        pendingHooks: content.pending_hooks,
      },
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
    })).toThrow(/secret|authorApproved|revealSchedule/i)

    expect(codexStore.list()).toEqual([])
    expect(runtime.apply).not.toHaveBeenCalled()
    expect(draftStore.list(root).finalIndex).toBeNull()
    expect(new ArchitectFinalizationReceiptStore(root).read()).toBeNull()
  })

  it('Chapter >= 1 persists nonblocking Codex + narrative proposals only', () => {
    const desired = foundation({
      storyFrame: '新故事框架',
      volumeMap: foundation().volumeMap.replace('追凶', '追凶与反转'),
    })
    const gate = writeCandidate(desired)
    const initial = emptyRuntimeState()
    initial.bookBible.storyFrame = '旧故事框架'
    initial.bookBible.volumeMap = foundation().volumeMap
    initial.bookBible.roles = '旧角色投影'
    initial.bookBible.bookRules = '旧规则投影'
    initial.bookBible.rawPendingHooks = foundation().pendingHooks
    const runtime = pipelineHarness(initial)
    const before = runtime.state()

    const result = finalizeArchitectDraft({
      bookId: 'book-1',
      bookRoot: root,
      draftIndex: 1,
      revision: 1,
      revisionCreatedAt: CREATED_AT,
      chapter: 3,
      content: gate.content,
      formatReport: gate.formatReport,
      runtimeProjection: desired,
      baseBibleRevision: 7,
    }, {
      pipeline: runtime.pipeline,
      codexStore,
      codexProposalStore,
      editProposalStore,
      draftStore,
    })

    expect(result.mode).toBe('proposed')
    if (result.mode === 'proposed') {
      expect(result.codexProposalId).toBeDefined()
      expect(result.bibleProposalIds).toHaveLength(2)
    }
    expect(codexStore.list()).toEqual([])
    expect(runtime.state()).toEqual(before)
    expect(draftStore.list(root).finalIndex).toBeNull()
    expect(new ArchitectFinalizationReceiptStore(root).read()).toBeNull()
    expect(codexProposalStore.list()).toHaveLength(1)
    expect(editProposalStore.list().map((proposal) => proposal.target)).toEqual([
      { kind: 'bible', section: 'storyFrame' },
      { kind: 'bible', section: 'volumeMap' },
    ])
  })
})
