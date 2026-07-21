import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ChapterContentVersionStore,
  EditProposalStore,
  OutlineSnapshotStore,
  hashString,
} from '@muses/writing-core'
import type {
  EditProposal,
  EditProposalTarget,
  OutlineDocument,
} from '@muses/writing-contracts'
import { bookBibleDraftStore, type BookBibleDraft } from '../sessions/bookbible-draft-store'
import type { BookBibleDraftContentV1 } from '../../shared/ipc-contract'
import { wireEditProposalHandlers } from './edit-proposal-handlers'

type Handler = (_event: unknown, input: unknown) => unknown

class IpcMainMock {
  readonly handlers = new Map<string, Handler>()

  handle(channel: string, handler: Handler): void {
    this.handlers.set(channel, handler)
  }

  invoke(channel: string, input: unknown): unknown {
    const handler = this.handlers.get(channel)
    if (!handler) throw new Error(`missing handler ${channel}`)
    return handler({ sender: { send: vi.fn() } }, input)
  }
}

const bibleContent = (
  overrides: Partial<BookBibleDraftContentV1> = {},
): BookBibleDraftContentV1 => ({
  storyFrame: '故事',
  volumeMap: '卷纲',
  roles: '旧角色',
  bookRules: '规则',
  pendingHooks: '伏笔',
  ...overrides,
})

const finalBibleDraft = (content = bibleContent()): BookBibleDraft => ({
  index: 1,
  status: 'final',
  createdAt: '2026-06-19T00:00:00.000Z',
  architectOutput: content,
  auditReport: {
    totalScore: 90,
    passed: true,
    dimensions: [],
    overallFeedback: '',
  },
  activeRevision: 2,
  finalRevision: 2,
  revisions: [
    {
      version: 1,
      label: 'draft',
      source: 'architect',
      createdAt: '2026-06-19T00:00:00.000Z',
      content: bibleContent({ roles: '第一版角色' }),
    },
    {
      version: 2,
      label: 'final',
      source: 'user-live-edit',
      createdAt: '2026-06-19T00:01:00.000Z',
      content,
    },
  ],
})

const outlineDoc = (): OutlineDocument => ({
  bookId: 'book-1',
  version: 7,
  rootIds: ['node-1'],
  nodes: {
    'node-1': {
      id: 'node-1',
      type: 'chapter',
      title: '第一章',
      parentId: null,
      children: [],
      order: 0,
      status: 'written',
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'human_draft',
      },
      provenance: { source: 'human' },
      version: 3,
      pipelineChapter: 1,
      createdAt: '2026-06-19T00:00:00.000Z',
      updatedAt: '2026-06-19T00:00:00.000Z',
    },
  },
  proposals: {},
  createdAt: '2026-06-19T00:00:00.000Z',
  updatedAt: '2026-06-19T00:00:00.000Z',
} as unknown as OutlineDocument)

describe('EditProposalHandlers', () => {
  let tmp: string
  let ipcMain: IpcMainMock
  let store: EditProposalStore
  let chapterSeam: ChapterContentVersionStore
  let outlineSnapshotStore: OutlineSnapshotStore
  let doc: OutlineDocument
  let broadcasts: Array<{ channel: string; payload: unknown }>
  let pipeline: { applyLiveBibleEdit: ReturnType<typeof vi.fn> }
  let saveSeq: number

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), 'muses-edit-proposal-ipc-'))
    ipcMain = new IpcMainMock()
    store = EditProposalStore.load(tmp)
    chapterSeam = new ChapterContentVersionStore({ rootDir: tmp })
    outlineSnapshotStore = OutlineSnapshotStore.load(tmp)
    doc = outlineDoc()
    pipeline = { applyLiveBibleEdit: vi.fn() }
    saveSeq = 100
    broadcasts = []
    wireEditProposalHandlers({
      ipcMain: ipcMain as never,
      outlineHandlers: {
        peekDocument: () => ({ doc, version: doc.version }),
        getDocumentForExternalMutation: (_bookId, expectedVersion) => {
          if (doc.version !== expectedVersion) {
            throw new Error(`version mismatch: expected ${expectedVersion}, current ${doc.version}`)
          }
          return { doc, version: doc.version }
        },
      },
      getCurrentBook: () => ({
        summary: { bookId: 'book-1', path: tmp },
        editProposalStore: store,
        chapterContentVersionStore: chapterSeam,
        outlineSnapshotStore,
        pipeline,
      }),
      broadcast: (channel, payload) => broadcasts.push({ channel, payload }),
      now: () => '2026-06-19T00:02:00.000Z',
      createId: () => `proposal-${store.list().length + 1}`,
      createSegmentId: () => `segment-${store.list().length + 1}`,
      nextSaveSeq: () => {
        saveSeq += 1
        return saveSeq
      },
    })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('creates a node proposal from the loaded outline and materializes content hash from chapter seam', () => {
    chapterSeam.commitVersion(1, { text: '前文旧句后文' })

    const proposal = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'node', nodeId: 'node-1', chapterNumber: 1 },
      segments: [{ anchor: { before: '前文', oldText: '旧句', after: '后文' }, newText: '新句' }],
    }) as EditProposal

    expect(proposal).toMatchObject({
      id: 'proposal-1',
      target: { kind: 'node', nodeId: 'node-1', chapterNumber: 1 },
      baseRef: {
        kind: 'node',
        contentRef: { chapterNumber: 1, contentVersion: 1 },
        nodeVersion: 3,
        textHash: hashString('前文旧句后文'),
      },
      baseOwnerHash: hashString('前文旧句后文'),
      segments: [{ id: 'segment-1', status: 'pending' }],
    })
    expect(store.read('proposal-1')).toEqual(proposal)
    expect(broadcasts).toEqual([{
      channel: 'event:edit-proposal-updated',
      payload: { bookId: 'book-1', proposalId: 'proposal-1', proposal, reason: 'create' },
    }])
  })

  it('rejects node create when no chapter text content can be captured and does not write a sidecar', () => {
    expect(() => ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'node', nodeId: 'node-1', chapterNumber: 1 },
      segments: [{ anchor: { before: '', oldText: '旧句', after: '' }, newText: '新句' }],
    })).toThrow(/chapter 1 content/i)

    expect(store.list()).toEqual([])
  })

  it('creates a bible proposal from the finalized active revision and section hash', () => {
    bookBibleDraftStore.write(tmp, finalBibleDraft(bibleContent({ roles: '终版角色' })))
    bookBibleDraftStore.markRevisionFinal(tmp, 1, 2)

    const proposal = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'bible', section: 'roles' },
      segments: [{ id: 'role-seg', anchor: { before: '终版', oldText: '角色', after: '' }, newText: '人物' }],
    }) as EditProposal

    expect(proposal).toMatchObject({
      target: { kind: 'bible', section: 'roles' },
      baseRef: { kind: 'bible', revision: 2 },
      baseOwnerHash: hashString('终版角色'),
      segments: [{ id: 'role-seg', status: 'pending' }],
    })
  })

  it('rejects target/baseRef mismatch before writing the proposal', () => {
    expect(() => ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'node', nodeId: 'node-1', chapterNumber: 1 },
      baseRef: { kind: 'bible', revision: 1 },
      segments: [{ anchor: { before: '', oldText: '旧句', after: '' }, newText: '新句' }],
    })).toThrow(/target.kind must match baseRef.kind/)

    expect(store.list()).toEqual([])
  })

  it('lists, reads, resolves pending proposals, and broadcasts the resolution', () => {
    const target: EditProposalTarget = { kind: 'bible', section: 'roles' }
    const proposal = store.create({
      id: 'proposal-existing',
      target,
      baseRef: { kind: 'bible', revision: 1 },
      status: 'pending',
      segments: [
        { id: 'seg-a', anchor: { before: '', oldText: '旧', after: '' }, newText: '新' },
        { id: 'seg-b', anchor: { before: '', oldText: '旧二', after: '' }, newText: '新二', status: 'applied' },
      ],
      createdAt: '2026-06-19T00:01:00.000Z',
      updatedAt: '2026-06-19T00:01:00.000Z',
    })

    expect(ipcMain.invoke('edit-proposal:list', { bookId: 'book-1', target })).toEqual([proposal])
    expect(ipcMain.invoke('edit-proposal:read', { bookId: 'book-1', proposalId: 'proposal-existing' })).toEqual(proposal)

    const resolved = ipcMain.invoke('edit-proposal:resolve', {
      bookId: 'book-1',
      proposalId: 'proposal-existing',
      resolution: 'cancelled',
    }) as EditProposal

    expect(resolved.status).toBe('resolved')
    expect(resolved.segments).toEqual([
      expect.objectContaining({ id: 'seg-a', status: 'skipped', reason: 'cancelled' }),
      expect.objectContaining({ id: 'seg-b', status: 'applied' }),
    ])
    expect(store.read('proposal-existing')).toEqual(resolved)
    expect(broadcasts).toContainEqual({
      channel: 'event:edit-proposal-updated',
      payload: { bookId: 'book-1', proposalId: 'proposal-existing', proposal: resolved, reason: 'resolve' },
    })
  })

  it('applies a selected node segment with one contentVersion bump and one auto snapshot', () => {
    chapterSeam.commitVersion(1, { text: '甲旧句乙旧句二丙' })
    const proposal = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'node', nodeId: 'node-1', chapterNumber: 1 },
      segments: [
        { id: 'seg-a', anchor: { before: '甲', oldText: '旧句', after: '乙' }, newText: '新句' },
        { id: 'seg-b', anchor: { before: '乙', oldText: '旧句二', after: '丙' }, newText: '新句二' },
      ],
    }) as EditProposal
    broadcasts = []

    const applied = ipcMain.invoke('edit-proposal:apply-items', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemIds: ['seg-a'],
      expectedOutlineVersion: 7,
    }) as EditProposal

    expect(chapterSeam.currentVersion(1)).toBe(2)
    expect(chapterSeam.readVersion({ chapterNumber: 1, contentVersion: 2 })?.text).toBe('甲新句乙旧句二丙')
    expect(outlineSnapshotStore.list('node-1')).toHaveLength(1)
    expect(applied).toMatchObject({
      status: 'partially-applied',
      latestNodeContentRef: { chapterNumber: 1, contentVersion: 2 },
      lastAppliedHash: hashString('甲新句乙旧句二丙'),
      segments: [
        {
          id: 'seg-a',
          status: 'applied',
          undo: {
            ownerHashBefore: hashString('甲旧句乙旧句二丙'),
            ownerHashAfter: hashString('甲新句乙旧句二丙'),
            nodeContentRef: { chapterNumber: 1, contentVersion: 2 },
          },
        },
        { id: 'seg-b', status: 'pending' },
      ],
    })
    expect(broadcasts).toContainEqual({
      channel: 'event:node-snapshot',
      payload: { bookId: 'book-1', nodeId: 'node-1', reason: 'snapshot' },
    })
  })

  it('rejects node apply when current chapter text drifted after proposal creation', () => {
    chapterSeam.commitVersion(1, { text: '甲旧句乙' })
    const proposal = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'node', nodeId: 'node-1', chapterNumber: 1 },
      segments: [{ id: 'seg-a', anchor: { before: '甲', oldText: '旧句', after: '乙' }, newText: '新句' }],
    }) as EditProposal
    chapterSeam.commitVersion(1, { text: '甲人工改乙' })

    expect(() => ipcMain.invoke('edit-proposal:apply-items', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemIds: ['seg-a'],
      expectedOutlineVersion: 7,
    })).toThrow(/chapter text changed/i)

    expect(chapterSeam.currentVersion(1)).toBe(2)
    expect(store.read(proposal.id)?.segments[0]?.status).toBe('pending')
  })

  it('marks ambiguous selected node item as conflict while applying an independent item', () => {
    chapterSeam.commitVersion(1, { text: '甲旧乙甲旧乙丙旧二丁' })
    const proposal = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'node', nodeId: 'node-1', chapterNumber: 1 },
      segments: [
        { id: 'ambiguous', anchor: { before: '甲', oldText: '旧', after: '乙' }, newText: '新' },
        { id: 'unique', anchor: { before: '丙', oldText: '旧二', after: '丁' }, newText: '新二' },
      ],
    }) as EditProposal

    const applied = ipcMain.invoke('edit-proposal:apply-items', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemIds: ['ambiguous', 'unique'],
      expectedOutlineVersion: 7,
    }) as EditProposal

    expect(chapterSeam.readVersion({ chapterNumber: 1, contentVersion: 2 })?.text).toBe('甲旧乙甲旧乙丙新二丁')
    expect(applied.segments).toEqual([
      expect.objectContaining({ id: 'ambiguous', status: 'conflict', reason: 'ambiguous-anchor' }),
      expect.objectContaining({ id: 'unique', status: 'applied', undo: expect.any(Object) }),
    ])
    expect(applied.segments[0]).not.toHaveProperty('undo')
  })

  it('rejects node apply when the live outline node version changed', () => {
    chapterSeam.commitVersion(1, { text: '甲旧句乙' })
    const proposal = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'node', nodeId: 'node-1', chapterNumber: 1 },
      segments: [{ id: 'seg-a', anchor: { before: '甲', oldText: '旧句', after: '乙' }, newText: '新句' }],
    }) as EditProposal
    doc = {
      ...doc,
      nodes: {
        ...doc.nodes,
        'node-1': { ...doc.nodes['node-1']!, version: 4 },
      },
    } as OutlineDocument

    expect(() => ipcMain.invoke('edit-proposal:apply-items', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemIds: ['seg-a'],
      expectedOutlineVersion: 7,
    })).toThrow(/node version/i)

    expect(chapterSeam.currentVersion(1)).toBe(1)
  })

  it('reverts one applied node segment by recomposition and preserves the other applied segment', () => {
    chapterSeam.commitVersion(1, { text: '甲旧句乙旧句二丙' })
    const proposal = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'node', nodeId: 'node-1', chapterNumber: 1 },
      segments: [
        { id: 'seg-a', anchor: { before: '甲', oldText: '旧句', after: '乙' }, newText: '新句' },
        { id: 'seg-b', anchor: { before: '乙', oldText: '旧句二', after: '丙' }, newText: '新句二' },
      ],
    }) as EditProposal
    ipcMain.invoke('edit-proposal:apply-items', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemIds: ['seg-a', 'seg-b'],
      expectedOutlineVersion: 7,
    })

    const reverted = ipcMain.invoke('edit-proposal:revert-item', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemId: 'seg-a',
      expectedOutlineVersion: 7,
    }) as EditProposal

    expect(chapterSeam.readVersion({ chapterNumber: 1, contentVersion: 3 })?.text).toBe('甲旧句乙新句二丙')
    expect(reverted.segments).toEqual([
      expect.objectContaining({ id: 'seg-a', status: 'reverted' }),
      expect.objectContaining({ id: 'seg-b', status: 'applied' }),
    ])
  })

  it('rejects node revert after manual chapter edit without changing statuses', () => {
    chapterSeam.commitVersion(1, { text: '甲旧句乙' })
    const proposal = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'node', nodeId: 'node-1', chapterNumber: 1 },
      segments: [{ id: 'seg-a', anchor: { before: '甲', oldText: '旧句', after: '乙' }, newText: '新句' }],
    }) as EditProposal
    ipcMain.invoke('edit-proposal:apply-items', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemIds: ['seg-a'],
      expectedOutlineVersion: 7,
    })
    chapterSeam.commitVersion(1, { text: '甲人工改乙' })

    expect(() => ipcMain.invoke('edit-proposal:revert-item', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemId: 'seg-a',
      expectedOutlineVersion: 7,
    })).toThrow(/chapter text changed/i)

    expect(store.read(proposal.id)?.segments[0]?.status).toBe('applied')
    expect(chapterSeam.currentVersion(1)).toBe(3)
  })

  it('applies a bible proposal to one section and preserves other fields', () => {
    bookBibleDraftStore.write(tmp, finalBibleDraft(bibleContent({ roles: '旧角色', storyFrame: '原故事' })))
    bookBibleDraftStore.markRevisionFinal(tmp, 1, 2)
    const proposal = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'bible', section: 'roles' },
      segments: [
        { id: 'role-a', anchor: { before: '旧', oldText: '角色', after: '' }, newText: '人物' },
        { id: 'role-b', anchor: { before: '', oldText: '旧', after: '角色' }, newText: '新' },
      ],
    }) as EditProposal

    const applied = ipcMain.invoke('edit-proposal:apply-items', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemIds: ['role-a'],
    }) as EditProposal

    const draft = bookBibleDraftStore.read(tmp, 1)!
    const active = draft.revisions?.find((revision) => revision.version === 3)!
    expect(active.content).toMatchObject({
      storyFrame: '原故事',
      volumeMap: '卷纲',
      roles: '旧人物',
      bookRules: '规则',
      pendingHooks: '伏笔',
    })
    expect(pipeline.applyLiveBibleEdit).toHaveBeenCalledOnce()
    expect(pipeline.applyLiveBibleEdit).toHaveBeenCalledWith(active.content, 'user', 1)
    expect(applied).toMatchObject({
      latestBibleRevision: 3,
      lastAppliedHash: hashString('旧人物'),
      segments: [
        { id: 'role-a', status: 'applied', undo: { bibleRevision: 3 } },
        { id: 'role-b', status: 'pending' },
      ],
    })
    expect(broadcasts).toContainEqual({
      channel: 'event:bookbible-live-edited',
      payload: { bookId: 'book-1', revision: 3 },
    })
  })

  it('rebases pending sibling section proposals after the first section creates a revision', () => {
    bookBibleDraftStore.write(tmp, finalBibleDraft(bibleContent({
      storyFrame: '旧故事',
      volumeMap: '旧卷纲',
    })))
    bookBibleDraftStore.markRevisionFinal(tmp, 1, 2)
    const story = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'bible', section: 'storyFrame' },
      segments: [{ id: 'story-full', anchor: { before: '', oldText: '旧故事', after: '' }, newText: '新故事' }],
    }) as EditProposal
    const volume = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'bible', section: 'volumeMap' },
      segments: [{ id: 'volume-full', anchor: { before: '', oldText: '旧卷纲', after: '' }, newText: '新卷纲' }],
    }) as EditProposal

    ipcMain.invoke('edit-proposal:apply-items', {
      bookId: 'book-1',
      proposalId: story.id,
      itemIds: ['story-full'],
    })
    expect(store.read(volume.id)?.latestBibleRevision).toBe(3)

    expect(() => ipcMain.invoke('edit-proposal:apply-items', {
      bookId: 'book-1',
      proposalId: volume.id,
      itemIds: ['volume-full'],
    })).not.toThrow()
    expect(bookBibleDraftStore.read(tmp, 1)?.activeRevision).toBe(4)
  })

  it('rejects bible apply after an external live bible revision', () => {
    bookBibleDraftStore.write(tmp, finalBibleDraft(bibleContent({ roles: '旧角色' })))
    bookBibleDraftStore.markRevisionFinal(tmp, 1, 2)
    const proposal = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'bible', section: 'roles' },
      segments: [{ id: 'role-a', anchor: { before: '旧', oldText: '角色', after: '' }, newText: '人物' }],
    }) as EditProposal
    bookBibleDraftStore.writeWorkingSidecar(tmp, 1, {
      baseRevision: 2,
      content: bibleContent({ roles: '外部角色' }),
      dirtyFields: ['roles'],
      updatedAt: '2026-06-19T00:03:00.000Z',
      clientSessionId: 'external',
      saveSeq: 101,
    })
    bookBibleDraftStore.commitSidecar(tmp, 1, 'external', 'user-live-edit')

    expect(() => ipcMain.invoke('edit-proposal:apply-items', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemIds: ['role-a'],
    })).toThrow(/bible revision changed/i)

    expect(store.read(proposal.id)?.segments[0]?.status).toBe('pending')
    expect(pipeline.applyLiveBibleEdit).not.toHaveBeenCalled()
  })

  it('persists bible conflicts while applying an independent selected segment', () => {
    bookBibleDraftStore.write(tmp, finalBibleDraft(bibleContent({ roles: '甲旧乙甲旧乙丙旧二丁' })))
    bookBibleDraftStore.markRevisionFinal(tmp, 1, 2)
    const proposal = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'bible', section: 'roles' },
      segments: [
        { id: 'ambiguous', anchor: { before: '甲', oldText: '旧', after: '乙' }, newText: '新' },
        { id: 'unique', anchor: { before: '丙', oldText: '旧二', after: '丁' }, newText: '新二' },
      ],
    }) as EditProposal

    const applied = ipcMain.invoke('edit-proposal:apply-items', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemIds: ['ambiguous', 'unique'],
    }) as EditProposal

    const draft = bookBibleDraftStore.read(tmp, 1)!
    expect(draft.revisions?.find((revision) => revision.version === 3)?.content)
      .toEqual(expect.objectContaining({ roles: '甲旧乙甲旧乙丙新二丁' }))
    expect(applied.segments).toEqual([
      expect.objectContaining({ id: 'ambiguous', status: 'conflict', reason: 'ambiguous-anchor' }),
      expect.objectContaining({ id: 'unique', status: 'applied', undo: expect.any(Object) }),
    ])
  })

  it('reverts one applied bible segment and preserves the other applied segment', () => {
    bookBibleDraftStore.write(tmp, finalBibleDraft(bibleContent({ roles: '甲旧句乙旧句二丙' })))
    bookBibleDraftStore.markRevisionFinal(tmp, 1, 2)
    const proposal = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'bible', section: 'roles' },
      segments: [
        { id: 'role-a', anchor: { before: '甲', oldText: '旧句', after: '乙' }, newText: '新句' },
        { id: 'role-b', anchor: { before: '乙', oldText: '旧句二', after: '丙' }, newText: '新句二' },
      ],
    }) as EditProposal
    ipcMain.invoke('edit-proposal:apply-items', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemIds: ['role-a', 'role-b'],
    })

    const reverted = ipcMain.invoke('edit-proposal:revert-item', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemId: 'role-a',
    }) as EditProposal

    const draft = bookBibleDraftStore.read(tmp, 1)!
    expect(draft.revisions?.find((revision) => revision.version === 4)?.content)
      .toEqual(expect.objectContaining({ roles: '甲旧句乙新句二丙' }))
    expect(reverted.segments).toEqual([
      expect.objectContaining({ id: 'role-a', status: 'reverted' }),
      expect.objectContaining({ id: 'role-b', status: 'applied' }),
    ])
  })

  it('rejects bible revert after any external live bible revision', () => {
    bookBibleDraftStore.write(tmp, finalBibleDraft(bibleContent({ roles: '甲旧句乙' })))
    bookBibleDraftStore.markRevisionFinal(tmp, 1, 2)
    const proposal = ipcMain.invoke('edit-proposal:create', {
      bookId: 'book-1',
      target: { kind: 'bible', section: 'roles' },
      segments: [{ id: 'role-a', anchor: { before: '甲', oldText: '旧句', after: '乙' }, newText: '新句' }],
    }) as EditProposal
    ipcMain.invoke('edit-proposal:apply-items', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemIds: ['role-a'],
    })
    bookBibleDraftStore.writeWorkingSidecar(tmp, 1, {
      baseRevision: 3,
      content: bibleContent({ roles: '外部角色' }),
      dirtyFields: ['roles'],
      updatedAt: '2026-06-19T00:04:00.000Z',
      clientSessionId: 'external',
      saveSeq: 102,
    })
    bookBibleDraftStore.commitSidecar(tmp, 1, 'external', 'user-live-edit')

    expect(() => ipcMain.invoke('edit-proposal:revert-item', {
      bookId: 'book-1',
      proposalId: proposal.id,
      itemId: 'role-a',
    })).toThrow(/bible revision changed/i)

    expect(store.read(proposal.id)?.segments[0]?.status).toBe('applied')
    expect(pipeline.applyLiveBibleEdit).toHaveBeenCalledTimes(1)
  })
})
