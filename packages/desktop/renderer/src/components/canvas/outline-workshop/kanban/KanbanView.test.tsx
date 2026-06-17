// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { KanbanView } from './KanbanView.js'
import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'

const now = '2026-01-01T00:00:00Z'

function makeChapter(
  id: string,
  pipelineChapter: number,
  overrides: Partial<OutlineNode> = {},
): OutlineNode {
  return {
    id,
    type: 'chapter',
    version: 0,
    title: `Chapter ${pipelineChapter}`,
    synopsis: {
      synopsisTemplate: 'chapter-default',
      summary: '',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'human_draft',
    },
    contentStatus: 'planned',
    provenance: { source: 'human' },
    children: [],
    pipelineChapter,
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as OutlineNode
}

function makeDoc(): OutlineDocument {
  return {
    schemaVersion: 1,
    bookId: 'b1',
    version: 0,
    rootId: 'root',
    nodes: {
      root: {
        id: 'root',
        type: 'book',
        version: 0,
        title: 'Book',
        synopsis: {
          synopsisTemplate: 'volume-default',
          summary: '',
          beats: [],
          constraints: { mustInclude: [], mustAvoid: [] },
          reviewState: 'human_draft',
        },
        contentStatus: 'planned',
        provenance: { source: 'human' },
        children: ['ch-1', 'ch-2'],
        wordCount: 0,
        createdAt: now,
        updatedAt: now,
      } as OutlineNode,
      'ch-1': makeChapter('ch-1', 1),
      'ch-2': makeChapter('ch-2', 2),
    },
    plans: {},
    certifications: {},
    proposals: {},
    transactionJournals: {},
    proposalImpacts: {},
    codexLinks: {},
    synopsisTemplates: {},
    createdAt: now,
    updatedAt: now,
  } as OutlineDocument
}

afterEach(() => {
  cleanup()
})

describe('KanbanView — dead-control hide-on-undef contract', () => {
  it('renders zero action buttons when no handlers are provided', () => {
    const { container } = render(<KanbanView doc={makeDoc()} />)
    // Two chapter cards render but expose no action buttons; no 新章节 either.
    expect(container.querySelectorAll('.ow-kb-act').length).toBe(0)
    expect(container.querySelector('.ow-kb-add')).toBeNull()
  })

  it('renders 新章节 only when onAddChapter is provided and fires the handler', () => {
    const onAdd = vi.fn()
    const { getByLabelText } = render(
      <KanbanView doc={makeDoc()} onAddChapter={onAdd} />,
    )
    const addBtn = getByLabelText('新章节')
    fireEvent.click(addBtn)
    expect(onAdd).toHaveBeenCalledTimes(1)
  })

  it('forwards onStartPlanning to each planned card', () => {
    const onStart = vi.fn()
    const { getAllByRole } = render(
      <KanbanView doc={makeDoc()} onStartPlanning={onStart} />,
    )
    const planBtns = getAllByRole('button', { name: '开始计划' })
    expect(planBtns).toHaveLength(2)
    fireEvent.click(planBtns[0]!)
    fireEvent.click(planBtns[1]!)
    expect(onStart).toHaveBeenCalledWith('ch-1')
    expect(onStart).toHaveBeenCalledWith('ch-2')
  })

  it('still renders chapter cards (CH numbers + meta) without any handler', () => {
    const { container } = render(<KanbanView doc={makeDoc()} />)
    const nums = container.querySelectorAll('.ow-kb-num')
    expect(nums).toHaveLength(2)
    expect(nums[0]?.textContent).toContain('CH.1')
    expect(nums[1]?.textContent).toContain('CH.2')
  })
})

describe('KanbanView — Kanban prose preview batch IPC (bela #586 Fix C)', () => {
  // Helper: build a doc with a mix of contentStatus so we can verify
  // the batch only asks about written chapters (drafted/revised/completed)
  // and never the planned ones.
  function makeMixedDoc(): OutlineDocument {
    return {
      schemaVersion: 1,
      bookId: 'b-mix',
      version: 0,
      rootId: 'root',
      nodes: {
        root: {
          id: 'root',
          type: 'book',
          version: 0,
          title: 'Book',
          synopsis: {
            synopsisTemplate: 'volume-default',
            summary: '',
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: 'human_draft',
          },
          contentStatus: 'planned',
          provenance: { source: 'human' },
          children: ['ch-planned', 'ch-drafted', 'ch-completed', 'ch-revised'],
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
        'ch-planned': makeChapter('ch-planned', 1),
        'ch-drafted': makeChapter('ch-drafted', 2, {
          contentStatus: 'drafted',
          wordCount: 2400,
        }),
        'ch-completed': makeChapter('ch-completed', 3, {
          contentStatus: 'completed',
          wordCount: 3000,
        }),
        'ch-revised': makeChapter('ch-revised', 4, {
          contentStatus: 'revised',
          wordCount: 2700,
        }),
      },
      plans: {},
      certifications: {},
      proposals: {},
      transactionJournals: {},
      proposalImpacts: {},
      codexLinks: {},
      synopsisTemplates: {},
      createdAt: now,
      updatedAt: now,
    } as OutlineDocument
  }

  beforeEach(() => {
    ;(window as unknown as { muses?: unknown }).muses = undefined
  })

  afterEach(() => {
    delete (window as unknown as { muses?: unknown }).muses
  })

  it('does not crash and stays on the fallback cascade when window.muses is unavailable', () => {
    // Hide-on-undef: in browser-only dev there is no preload bridge.
    // KanbanView should render every card without throwing.
    const { container } = render(<KanbanView doc={makeMixedDoc()} />)
    expect(container.querySelectorAll('.ow-kb-card').length).toBe(4)
    expect(container.querySelector('.ow-kb-prose-preview')).toBeNull()
  })

  it('issues exactly one batch request listing only written chapter nodeIds', async () => {
    const chapterPreviews = vi
      .fn()
      .mockResolvedValue({ previews: {} })
    ;(window as unknown as { muses: unknown }).muses = {
      outline: { chapterPreviews },
    }
    render(<KanbanView doc={makeMixedDoc()} />)

    await waitFor(() => expect(chapterPreviews).toHaveBeenCalledTimes(1))
    const call = chapterPreviews.mock.calls[0]?.[0] as {
      bookId: string
      nodeIds: string[]
      maxChars?: number
    }
    expect(call.bookId).toBe('b-mix')
    // Drafted + completed + revised → in. Planned → out.
    expect(call.nodeIds.sort()).toEqual(['ch-completed', 'ch-drafted', 'ch-revised'])
    // Full-text mode: the card scrolls the whole chapter body, so the
    // batch request asks main for unlimited text (no 140-char preview).
    expect(call.maxChars).toBe(0)
  })

  it('maps the returned previews onto the matching cards and leaves un-mapped cards on the cascade', async () => {
    const chapterPreviews = vi.fn().mockResolvedValue({
      previews: {
        'ch-drafted': {
          text: 'drafted prose preview',
          source: 'draft' as const,
          truncated: false,
        },
        'ch-completed': {
          text: 'committed text preview…',
          source: 'chapter-text' as const,
          truncated: true,
        },
        // ch-revised intentionally absent — main couldn't resolve a source
      },
    })
    ;(window as unknown as { muses: unknown }).muses = {
      outline: { chapterPreviews },
    }
    const { container } = render(<KanbanView doc={makeMixedDoc()} />)

    await waitFor(() => {
      expect(container.querySelectorAll('.ow-kb-prose-preview').length).toBe(2)
    })
    const previews = container.querySelectorAll<HTMLElement>('.ow-kb-prose-preview')
    const texts = Array.from(previews).map((el) => el.textContent)
    expect(texts).toContain('drafted prose preview')
    expect(texts).toContain('committed text preview…')
    // ch-revised had no preview in the response — its card falls back
    // to the outline cascade (no prose preview node rendered for it).
    expect(texts).not.toContain(undefined)
  })

  it('ignores a stale earlier response when a later request has already resolved', async () => {
    // Simulate the race: first call resolves AFTER the second. Without
    // the seq guard the older payload would overwrite the newer state.
    let resolveFirst: ((v: { previews: Record<string, unknown> }) => void) | null = null
    const firstPromise = new Promise<{ previews: Record<string, unknown> }>((res) => {
      resolveFirst = res
    })
    const secondPromise = Promise.resolve({
      previews: {
        'ch-drafted': {
          text: 'second response wins',
          source: 'chapter-text' as const,
          truncated: false,
        },
      },
    })

    let callCount = 0
    const chapterPreviews = vi.fn().mockImplementation(() => {
      callCount += 1
      return callCount === 1 ? firstPromise : secondPromise
    })
    ;(window as unknown as { muses: unknown }).muses = {
      outline: { chapterPreviews },
    }

    // First render → first request (pending).
    const initial = makeMixedDoc()
    const { rerender, container } = render(<KanbanView doc={initial} />)
    await waitFor(() => expect(chapterPreviews).toHaveBeenCalledTimes(1))

    // Mutate the chapter set (add a new written chapter) so writtenKey
    // changes and the effect re-fires with a new sequence.
    const next: OutlineDocument = {
      ...initial,
      nodes: {
        ...initial.nodes,
        root: {
          ...(initial.nodes.root as OutlineNode),
          children: [...(initial.nodes.root as OutlineNode).children, 'ch-new'],
        } as OutlineNode,
        'ch-new': makeChapter('ch-new', 5, {
          contentStatus: 'drafted',
          wordCount: 1000,
        }),
      },
    }
    rerender(<KanbanView doc={next} />)
    await waitFor(() => expect(chapterPreviews).toHaveBeenCalledTimes(2))

    // Second request resolves first.
    await act(async () => {
      await secondPromise
    })

    // Now the stale first request resolves. The seq guard MUST drop it
    // so the visible preview stays "second response wins".
    await act(async () => {
      resolveFirst?.({
        previews: {
          'ch-drafted': {
            text: 'STALE response — must be ignored',
            source: 'chapter-text',
            truncated: false,
          },
        },
      })
      await firstPromise
    })

    const draftedCard = container.querySelector('.ow-kb-prose-preview')
    expect(draftedCard?.textContent).toBe('second response wins')
    expect(container.textContent).not.toContain('STALE response')
  })

  it('does not crash or wipe state when the request rejects', async () => {
    const chapterPreviews = vi.fn().mockRejectedValue(new Error('IPC boom'))
    ;(window as unknown as { muses: unknown }).muses = {
      outline: { chapterPreviews },
    }
    const { container } = render(<KanbanView doc={makeMixedDoc()} />)

    await waitFor(() => expect(chapterPreviews).toHaveBeenCalledTimes(1))
    // Cards still rendered; no prose preview nodes; outline cascade
    // surfaces for the written chapters.
    expect(container.querySelectorAll('.ow-kb-card').length).toBe(4)
    expect(container.querySelectorAll('.ow-kb-prose-preview').length).toBe(0)
  })

  // bela #738 regression: two books with the same chapter nodeId and
  // same writtenKey must not surface book A's prose preview on book
  // B's card during the gap between bookId change and the new IPC
  // landing — neither while pending nor after rejection. Render reads
  // previews dict by chId; the bug is that the dict carries no scope
  // and a reused nodeId would inherit the old book's text.
  function makeSingleChapterDoc(bookId: string): OutlineDocument {
    return {
      schemaVersion: 1,
      bookId,
      version: 0,
      rootId: 'root',
      nodes: {
        root: {
          id: 'root',
          type: 'book',
          version: 0,
          title: `Book ${bookId}`,
          synopsis: {
            synopsisTemplate: 'volume-default',
            summary: '',
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: 'human_draft',
          },
          contentStatus: 'planned',
          provenance: { source: 'human' },
          children: ['ch-1'],
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
        'ch-1': makeChapter('ch-1', 1, {
          contentStatus: 'completed',
          wordCount: 2400,
        }),
      },
      plans: {},
      certifications: {},
      proposals: {},
      transactionJournals: {},
      proposalImpacts: {},
      codexLinks: {},
      synopsisTemplates: {},
      createdAt: now,
      updatedAt: now,
    } as OutlineDocument
  }

  type PreviewRes = { previews: Record<string, unknown> }

  it('does not leak preview from book A onto book B while the new request is pending', async () => {
    const deferreds: Array<{
      promise: Promise<PreviewRes>
      resolve: (v: PreviewRes) => void
      reject: (e: Error) => void
    }> = []
    const chapterPreviews = vi.fn().mockImplementation(() => {
      let resolve!: (v: PreviewRes) => void
      let reject!: (e: Error) => void
      const promise = new Promise<PreviewRes>((res, rej) => {
        resolve = res
        reject = rej
      })
      deferreds.push({ promise, resolve, reject })
      return promise
    })
    ;(window as unknown as { muses: unknown }).muses = {
      outline: { chapterPreviews },
    }

    const docA = makeSingleChapterDoc('book-A')
    const docB = makeSingleChapterDoc('book-B')

    const { container, rerender } = render(<KanbanView doc={docA} />)
    await waitFor(() => expect(chapterPreviews).toHaveBeenCalledTimes(1))
    // Resolve book A's response — preview lands on the card.
    await act(async () => {
      deferreds[0]!.resolve({
        previews: {
          'ch-1': {
            text: 'BOOK A prose',
            source: 'chapter-text' as const,
            truncated: false,
          },
        },
      })
      await deferreds[0]!.promise
    })
    expect(container.querySelector('.ow-kb-prose-preview')?.textContent).toBe(
      'BOOK A prose',
    )

    // Now switch to book B with the same chapter id. The IPC fires
    // but stays pending. During this gap the card MUST fall back to
    // the outline cascade — never render book A's prose.
    rerender(<KanbanView doc={docB} />)
    await waitFor(() => expect(chapterPreviews).toHaveBeenCalledTimes(2))
    expect(container.querySelector('.ow-kb-prose-preview')).toBeNull()
    expect(container.textContent).not.toContain('BOOK A prose')
    expect(container.querySelectorAll('.ow-kb-card').length).toBe(1)

    // Resolving book B's response lands B's prose on the card cleanly.
    await act(async () => {
      deferreds[1]!.resolve({
        previews: {
          'ch-1': {
            text: 'BOOK B prose',
            source: 'chapter-text' as const,
            truncated: false,
          },
        },
      })
      await deferreds[1]!.promise
    })
    expect(container.querySelector('.ow-kb-prose-preview')?.textContent).toBe(
      'BOOK B prose',
    )
  })

  it('does not leak preview from book A onto book B when book B request rejects', async () => {
    const deferreds: Array<{
      promise: Promise<PreviewRes>
      resolve: (v: PreviewRes) => void
      reject: (e: Error) => void
    }> = []
    const chapterPreviews = vi.fn().mockImplementation(() => {
      let resolve!: (v: PreviewRes) => void
      let reject!: (e: Error) => void
      const promise = new Promise<PreviewRes>((res, rej) => {
        resolve = res
        reject = rej
      })
      deferreds.push({ promise, resolve, reject })
      return promise
    })
    ;(window as unknown as { muses: unknown }).muses = {
      outline: { chapterPreviews },
    }

    const docA = makeSingleChapterDoc('book-A')
    const docB = makeSingleChapterDoc('book-B')

    const { container, rerender } = render(<KanbanView doc={docA} />)
    await waitFor(() => expect(chapterPreviews).toHaveBeenCalledTimes(1))
    await act(async () => {
      deferreds[0]!.resolve({
        previews: {
          'ch-1': {
            text: 'BOOK A prose',
            source: 'chapter-text' as const,
            truncated: false,
          },
        },
      })
      await deferreds[0]!.promise
    })
    expect(container.querySelector('.ow-kb-prose-preview')?.textContent).toBe(
      'BOOK A prose',
    )

    // Switch to book B; the new IPC rejects.
    rerender(<KanbanView doc={docB} />)
    await waitFor(() => expect(chapterPreviews).toHaveBeenCalledTimes(2))
    await act(async () => {
      deferreds[1]!.reject(new Error('B rejected'))
      try {
        await deferreds[1]!.promise
      } catch {
        // expected
      }
    })

    // Even after rejection, book A's prose MUST NOT render against
    // book B's card. The cross-book leak must close even on the
    // failure path — without state scoping it would leak indefinitely.
    expect(container.querySelector('.ow-kb-prose-preview')).toBeNull()
    expect(container.textContent).not.toContain('BOOK A prose')
  })

  it('retains the previously good preview when a same-book request rejects', async () => {
    // Complement to the cross-book tests: same-scope rejection must
    // NOT throw away a previously good preview. This is the
    // documented "transient blip" behavior the user explicitly opted
    // to keep.
    const deferreds: Array<{
      promise: Promise<PreviewRes>
      resolve: (v: PreviewRes) => void
      reject: (e: Error) => void
    }> = []
    const chapterPreviews = vi.fn().mockImplementation(() => {
      let resolve!: (v: PreviewRes) => void
      let reject!: (e: Error) => void
      const promise = new Promise<PreviewRes>((res, rej) => {
        resolve = res
        reject = rej
      })
      deferreds.push({ promise, resolve, reject })
      return promise
    })
    ;(window as unknown as { muses: unknown }).muses = {
      outline: { chapterPreviews },
    }

    const initial = makeSingleChapterDoc('book-X')
    const { container, rerender } = render(<KanbanView doc={initial} />)
    await waitFor(() => expect(chapterPreviews).toHaveBeenCalledTimes(1))
    await act(async () => {
      deferreds[0]!.resolve({
        previews: {
          'ch-1': {
            text: 'good prose preview',
            source: 'chapter-text' as const,
            truncated: false,
          },
        },
      })
      await deferreds[0]!.promise
    })
    expect(container.querySelector('.ow-kb-prose-preview')?.textContent).toBe(
      'good prose preview',
    )

    // Trigger a re-fetch within the same book by mutating writtenKey:
    // add another written chapter to the same doc.
    const next: OutlineDocument = {
      ...initial,
      nodes: {
        ...initial.nodes,
        root: {
          ...(initial.nodes.root as OutlineNode),
          children: [...(initial.nodes.root as OutlineNode).children, 'ch-2'],
        } as OutlineNode,
        'ch-2': makeChapter('ch-2', 2, {
          contentStatus: 'drafted',
          wordCount: 1500,
        }),
      },
    }
    rerender(<KanbanView doc={next} />)
    await waitFor(() => expect(chapterPreviews).toHaveBeenCalledTimes(2))
    await act(async () => {
      deferreds[1]!.reject(new Error('same-book retry blip'))
      try {
        await deferreds[1]!.promise
      } catch {
        // expected
      }
    })

    // Same-scope rejection: previous good preview for ch-1 must remain.
    expect(container.querySelector('.ow-kb-prose-preview')?.textContent).toBe(
      'good prose preview',
    )
  })
})
