import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ChapterContentVersionStore,
  createEmptyOutlineDocument,
  createNode,
  getChildren,
  OutlineSnapshotStore,
  saveOutline,
  updateNode,
} from '@muses/writing-core'
import type { DraftProposal, OutlineDocument, OutlineNode } from '@muses/writing-contracts'
import { OutlineHandlers } from './outline-handlers'

function chapterInput(title: string): Omit<OutlineNode, 'id' | 'createdAt' | 'updatedAt'> {
  return {
    type: 'chapter',
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: 'chapter-default',
      summary: '',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'human_draft',
    },
    contentStatus: 'drafted',
    provenance: { source: 'human' },
    children: [],
    wordCount: 0,
    pipelineChapter: 1,
  }
}

function volumeInput(title: string): Omit<OutlineNode, 'id' | 'createdAt' | 'updatedAt'> {
  return {
    type: 'volume',
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: 'volume-default',
      summary: '',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'human_draft',
    },
    contentStatus: 'planned',
    provenance: { source: 'human' },
    children: [],
    wordCount: 0,
  }
}

describe('OutlineHandlers node snapshots', () => {
  let tmp: string
  let doc: OutlineDocument
  let nodeId: string
  let store: OutlineSnapshotStore
  let chapterSeam: ChapterContentVersionStore
  let sent: Array<{ channel: string; payload: unknown }>

  beforeEach(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'outline-handler-snapshots-'))
    doc = createEmptyOutlineDocument('book-1', 'Test Book')
    doc = createNode(doc, doc.rootId, chapterInput('第一章'))
    nodeId = getChildren(doc, doc.rootId)[0]!.id
    await saveOutline(tmp, doc)
    store = OutlineSnapshotStore.load(tmp)
    chapterSeam = new ChapterContentVersionStore({ rootDir: tmp })
    chapterSeam.commitVersion(1, { text: 'v1 prose' })
    sent = []
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  function handlers(): OutlineHandlers {
    return new OutlineHandlers({
      getBookRoot: () => tmp,
      getBookTitle: () => 'Test Book',
      getStagedOutlines: () => [],
      runAgent: async () => ({ items: [] }) as DraftProposal,
      getOutlineSnapshotStore: () => store,
      getChapterSeam: () => chapterSeam,
    })
  }

  const event = () => ({
    sender: {
      send: (channel: string, payload: unknown) => {
        sent.push({ channel, payload })
      },
    },
  }) as Electron.IpcMainInvokeEvent

  it('snapshots, lists, reads, restores, and updates cached outline state', async () => {
    const h = handlers()
    await h.load('book-1')
    const ref = await h.snapshotNode(event(), { bookId: 'book-1', nodeId, expectedVersion: doc.version })
    expect(ref).toMatchObject({ nodeId, version: 1, trigger: 'manual' })
    expect(sent).toContainEqual({ channel: 'event:node-snapshot', payload: { bookId: 'book-1', nodeId, reason: 'snapshot' } })
    expect(await h.nodeHistory({ bookId: 'book-1', nodeId })).toHaveLength(1)
    expect((await h.readSnapshot({ bookId: 'book-1', nodeId, snapshotVersion: 1 }))?.node.title).toBe('第一章')

    const updated = updateNode(doc, nodeId, { title: '当前标题' })
    await h.updateNode(event(), { bookId: 'book-1', nodeId, patch: { title: '当前标题' }, expectedVersion: doc.version })
    const restored = await h.restoreNode(event(), { bookId: 'book-1', nodeId, snapshotVersion: 1, expectedVersion: updated.version })

    expect(restored.nodes[nodeId]!.title).toBe('第一章')
    expect(sent.some((item) => item.channel === 'outline:changed')).toBe(true)
    expect(sent).toContainEqual({ channel: 'event:node-snapshot', payload: { bookId: 'book-1', nodeId, reason: 'restore' } })
    await expect(h.updateNode(event(), { bookId: 'book-1', nodeId, patch: { title: 'stale' }, expectedVersion: updated.version })).rejects.toThrow(/version mismatch/)
  })

  it('throws version mismatch before snapshotting', async () => {
    const h = handlers()
    await h.load('book-1')

    await expect(h.snapshotNode(event(), { bookId: 'book-1', nodeId, expectedVersion: doc.version + 1 })).rejects.toThrow(/version mismatch/)
    expect(store.list(nodeId)).toEqual([])
  })

  it('auto-snapshots certified chapter outlines', async () => {
    const h = handlers()
    await h.load('book-1')

    await h.certify(event(), { bookId: 'book-1', nodeId, expectedVersion: doc.version })

    const refs = store.list(nodeId)
    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({ trigger: 'auto', label: '认证大纲 v0' })
  })

  it('auto-snapshots completed chapter bridge updates with current contentRef', async () => {
    const h = handlers()
    await h.load('book-1')
    const completed = updateNode(doc, nodeId, { contentStatus: 'completed', wordCount: 7 })

    await h.persistBridgeUpdate('book-1', completed, event().sender)

    const refs = store.list(nodeId)
    expect(refs).toHaveLength(1)
    const payload = store.read(nodeId, refs[0]!.version)?.payload
    expect(refs[0]).toMatchObject({ trigger: 'auto', label: '完成第1章' })
    expect(payload?.contentRef).toEqual({ chapterNumber: 1, contentVersion: 1 })

    await h.persistBridgeUpdate('book-1', completed, event().sender)
    expect(store.list(nodeId)).toHaveLength(1)
  })

  it('drops snapshot history for deleted subtrees', async () => {
    const withVolume = createNode(doc, doc.rootId, volumeInput('第一卷'))
    const volumeId = getChildren(withVolume, withVolume.rootId).at(-1)!.id
    const withChild = createNode(withVolume, volumeId, { ...chapterInput('第二章'), pipelineChapter: 2 })
    const childId = getChildren(withChild, volumeId)[0]!.id
    await saveOutline(tmp, withChild)
    // Keep text.md on disk for chapter 2 — load() now demotes drafted
    // chapters whose text is missing (reconcileDeletedChapters), which
    // would bump the document version and break expectedVersion below.
    chapterSeam.commitVersion(2, { text: 'v1 prose' })

    const h = handlers()
    await h.load('book-1')
    await h.snapshotNode(event(), { bookId: 'book-1', nodeId: volumeId, expectedVersion: withChild.version })
    await h.snapshotNode(event(), { bookId: 'book-1', nodeId: childId, expectedVersion: withChild.version })
    expect(store.list(volumeId)).toHaveLength(1)
    expect(store.list(childId)).toHaveLength(1)

    await h.deleteNode(event(), { bookId: 'book-1', nodeId: volumeId, expectedVersion: withChild.version })

    expect(store.list(volumeId)).toEqual([])
    expect(store.list(childId)).toEqual([])
  })
})
