import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ChapterContentVersionStore,
  createEmptyOutlineDocument,
  OutlineSnapshotStore,
  saveOutline,
} from '@muses/writing-core'
import type { DraftProposal, OutlineDocument } from '@muses/writing-contracts'
import { OutlineHandlers, composeBibleSummary } from './outline-handlers'

// ── Fix ③b: the book bible is projected into the outliner runs that consume
// it (volume-expand / single-chapter / chapter-create) so the model isn't
// told "书籍设定摘要为空". The renderer can't reach the bible, so the IPC
// layer fills bookBibleSummary from the runtime state's bookBible.

describe('composeBibleSummary', () => {
  it('joins the non-empty bible sections', () => {
    const out = composeBibleSummary({
      storyFrame: '少年觉醒疑点系统，全网通缉下自证清白',
      volumeMap: '第一卷：系统觉醒；第二卷：反追查',
      bookRules: '系统提示不可对外暴露',
    })
    expect(out).toContain('少年觉醒疑点系统')
    expect(out).toContain('第一卷：系统觉醒')
    expect(out).toContain('系统提示不可对外暴露')
  })

  it('returns empty string for an absent or all-empty bible', () => {
    expect(composeBibleSummary(null)).toBe('')
    expect(composeBibleSummary(undefined)).toBe('')
    expect(composeBibleSummary({ storyFrame: '', volumeMap: '', bookRules: '' })).toBe('')
  })

  it('omits empty sections but keeps present ones', () => {
    const out = composeBibleSummary({ storyFrame: '核心设定', volumeMap: '', bookRules: '' })
    expect(out).toContain('核心设定')
    expect(out).not.toContain('【卷映射】')
  })
})

describe('OutlineHandlers — bible projection into outliner runs', () => {
  let tmp: string
  let doc: OutlineDocument
  let store: OutlineSnapshotStore
  let chapterSeam: ChapterContentVersionStore

  beforeEach(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'outline-handler-bible-'))
    doc = createEmptyOutlineDocument('book-1', 'Test Book')
    await saveOutline(tmp, doc)
    store = OutlineSnapshotStore.load(tmp)
    chapterSeam = new ChapterContentVersionStore({ rootDir: tmp })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  const event = () =>
    ({
      sender: {
        send: () => {},
        isDestroyed: () => false,
      },
    }) as unknown as Electron.IpcMainInvokeEvent

  function makeHandlers(opts: {
    bibleSummary?: string
    onAgentInput: (input: unknown) => void
  }): OutlineHandlers {
    return new OutlineHandlers({
      getBookRoot: () => tmp,
      getBookTitle: () => 'Test Book',
      getStagedOutlines: () => [],
      ...(opts.bibleSummary !== undefined
        ? { getBookBibleSummary: () => opts.bibleSummary as string }
        : {}),
      runAgent: async (_name, _bookId, input) => {
        opts.onAgentInput(input)
        return { items: [] } as DraftProposal
      },
      getOutlineSnapshotStore: () => store,
      getChapterSeam: () => chapterSeam,
    })
  }

  it('injects the bible summary into a chapter-create run context', async () => {
    let captured: { context?: { bookBibleSummary?: string } } | null = null
    let resolveRan: () => void = () => {}
    const ran = new Promise<void>((r) => {
      resolveRan = r
    })
    const h = makeHandlers({
      bibleSummary: '核心设定：少年觉醒疑点系统',
      onAgentInput: (input) => {
        captured = input as { context?: { bookBibleSummary?: string } }
        resolveRan()
      },
    })
    await h.load('book-1')
    await h.runOutliner(event(), {
      bookId: 'book-1',
      mode: 'chapter-create',
      context: { parentId: doc.rootId, chapterNumber: 2, neighborSummaries: [], bookBibleSummary: '' },
      baseDocumentVersion: doc.version,
    })
    await ran
    expect(captured!.context!.bookBibleSummary).toBe('核心设定：少年觉醒疑点系统')
  })

  it('does NOT inject a bible summary into cold-start (which does not consume it)', async () => {
    let captured: { context?: Record<string, unknown> } | null = null
    let resolveRan: () => void = () => {}
    const ran = new Promise<void>((r) => {
      resolveRan = r
    })
    const h = makeHandlers({
      bibleSummary: '核心设定：少年觉醒疑点系统',
      onAgentInput: (input) => {
        captured = input as { context?: Record<string, unknown> }
        resolveRan()
      },
    })
    await h.load('book-1')
    await h.runOutliner(event(), {
      bookId: 'book-1',
      mode: 'cold-start',
      context: { premise: 'p', tone: 't', genre: 'g', targetWords: 100000 },
      baseDocumentVersion: doc.version,
    })
    await ran
    expect(captured!.context!).not.toHaveProperty('bookBibleSummary')
  })
})
