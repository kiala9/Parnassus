import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ChapterContentVersionStore,
  EditProposalStore,
  hashString,
} from '@muses/writing-core'
import type {
  EditProposal,
  EditProposalTarget,
  OutlineDocument,
} from '@muses/writing-contracts'
import { bookBibleDraftStore, type BookBibleDraft, type BookBibleDraftContent } from '../sessions/bookbible-draft-store'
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

const bibleContent = (overrides: Partial<BookBibleDraftContent> = {}): BookBibleDraftContent => ({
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
      synopsis: '',
      version: 3,
      chapterNumber: 1,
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
  let broadcasts: Array<{ channel: string; payload: unknown }>

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), 'muses-edit-proposal-ipc-'))
    ipcMain = new IpcMainMock()
    store = EditProposalStore.load(tmp)
    chapterSeam = new ChapterContentVersionStore({ rootDir: tmp })
    broadcasts = []
    wireEditProposalHandlers({
      ipcMain: ipcMain as never,
      outlineHandlers: {
        peekDocument: () => ({ doc: outlineDoc(), version: 7 }),
        getDocumentForExternalMutation: () => ({ doc: outlineDoc(), version: 7 }),
      },
      getCurrentBook: () => ({
        summary: { bookId: 'book-1', path: tmp },
        editProposalStore: store,
        chapterContentVersionStore: chapterSeam,
      }),
      broadcast: (channel, payload) => broadcasts.push({ channel, payload }),
      now: () => '2026-06-19T00:02:00.000Z',
      createId: () => `proposal-${store.list().length + 1}`,
      createSegmentId: () => `segment-${store.list().length + 1}`,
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
})
