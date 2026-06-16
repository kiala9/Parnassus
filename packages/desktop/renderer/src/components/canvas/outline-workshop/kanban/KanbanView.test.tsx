// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import { KanbanView } from './KanbanView.js'
import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'

const now = '2026-01-01T00:00:00Z'

function makeChapter(id: string, pipelineChapter: number): OutlineNode {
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
  it('renders zero buttons when no handlers are provided', () => {
    const { container } = render(<KanbanView doc={makeDoc()} />)
    // Two chapter cards render but expose no action buttons; no 新章节 either.
    expect(container.querySelectorAll('button').length).toBe(0)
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
