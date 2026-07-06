// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatSegment } from '../../../../shared/session'
import { PlannerFilmCard } from './PlannerFilmCard'

afterEach(cleanup)

type ToolCallSegment = Extract<ChatSegment, { kind: 'toolCall' }>

function seg(overrides: Partial<ToolCallSegment> = {}): ToolCallSegment {
  return {
    kind: 'toolCall',
    toolCallId: 'c1',
    agent: 'planner',
    summary: '出第 14-17 章细纲',
    args: { chapterRange: '14-17', brief: 'x' },
    state: 'running',
    items: [
      { label: '第 14 章 细纲', state: 'done', runId: 'planrun-14-a', chapter: 14, detail: '裂隙初现' },
      { label: '第 15 章 细纲', state: 'doing' },
      { label: '第 16 章 细纲', state: 'failed', detail: 'provider 超时' },
      { label: '第 17 章 细纲', state: 'pending' },
    ],
    ...overrides,
  } as ToolCallSegment
}

describe('PlannerFilmCard — running filmstrip', () => {
  it('renders one frame per item with state classes and exactly one doing frame', () => {
    const { container } = render(<PlannerFilmCard segment={seg()} />)
    const frames = container.querySelectorAll('.pf-frame')
    expect(frames).toHaveLength(4)
    expect(container.querySelectorAll('.pf-frame.done')).toHaveLength(1)
    expect(container.querySelectorAll('.pf-frame.doing')).toHaveLength(1)
    expect(container.querySelectorAll('.pf-frame.failed')).toHaveLength(1)
    expect(container.querySelectorAll('.pf-frame.pending')).toHaveLength(1)
  })

  it('shows progress as done-count / total and the goal + error details on frames', () => {
    render(<PlannerFilmCard segment={seg()} />)
    expect(screen.getByText('1')).toBeInTheDocument() // done count
    expect(screen.getByText(/\/ 4/)).toBeInTheDocument()
    expect(screen.getByText('裂隙初现')).toBeInTheDocument()
    expect(screen.getByText(/provider 超时/)).toBeInTheDocument()
  })

  it('queue numbers pending frames by remaining order', () => {
    const { container } = render(<PlannerFilmCard segment={seg()} />)
    const qn = container.querySelector('.pf-frame.pending .pf-qn')
    expect(qn?.textContent).toBe('#1')
  })

  it('done frame with runId opens the planrun; without runId no affordance (dead-control)', () => {
    const onOpen = vi.fn()
    window.addEventListener('parnassus:open-run', onOpen as EventListener)
    try {
      const { container } = render(
        <PlannerFilmCard
          segment={seg({
            items: [
              { label: '第 14 章 细纲', state: 'done', runId: 'planrun-14-a', chapter: 14, detail: 'g14' },
              { label: '第 15 章 细纲', state: 'done', detail: 'g15' }, // no runId
            ],
          })}
        />,
      )
      const links = screen.getAllByRole('button', { name: /查看细纲/ })
      expect(links).toHaveLength(1)
      fireEvent.click(links[0]!)
      expect(onOpen).toHaveBeenCalledTimes(1)
      expect((onOpen.mock.calls[0]![0] as CustomEvent).detail).toEqual({
        runId: 'planrun-14-a',
        chapter: 14,
      })
      expect(container.querySelectorAll('.pf-frame.done')).toHaveLength(2)
    } finally {
      window.removeEventListener('parnassus:open-run', onOpen as EventListener)
    }
  })
})

describe('PlannerFilmCard — terminal archive card', () => {
  it('all done → neutral 已存档 badge, and clicking expands the filmstrip back', () => {
    const { container } = render(
      <PlannerFilmCard
        segment={seg({
          state: 'done',
          items: [
            { label: '第 14 章 细纲', state: 'done', runId: 'planrun-14-a', chapter: 14, detail: 'g14' },
            { label: '第 15 章 细纲', state: 'done', runId: 'planrun-15-b', chapter: 15, detail: 'g15' },
          ],
        })}
      />,
    )
    const badge = container.querySelector('.card-badge')
    expect(badge).toHaveClass('card-badge--neutral')
    expect(badge?.textContent).toContain('已存档')
    expect(container.querySelector('.pf-strip')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /展开胶片/ }))
    expect(container.querySelector('.pf-strip')).toBeInTheDocument()
  })

  it('partial completion → warn 部分完成 badge with an honest tally line', () => {
    const { container } = render(
      <PlannerFilmCard
        segment={seg({
          state: 'done',
          items: [
            { label: '第 14 章 细纲', state: 'done', runId: 'planrun-14-a', chapter: 14, detail: 'g14' },
            { label: '第 15 章 细纲', state: 'failed', detail: 'provider 超时' },
            { label: '第 16 章 细纲', state: 'pending' },
          ],
        })}
      />,
    )
    const badge = container.querySelector('.card-badge')
    expect(badge).toHaveClass('card-badge--warn')
    expect(badge?.textContent).toContain('部分完成')
    expect(screen.getByText(/已出 1 \/ 3/)).toBeInTheDocument()
    expect(screen.getByText(/1 章失败/)).toBeInTheDocument()
    expect(screen.getByText(/1 章未起草/)).toBeInTheDocument()
  })

  it('逐章审阅 renders only when a done item carries a runId, and opens the first one', () => {
    const onOpen = vi.fn()
    window.addEventListener('parnassus:open-run', onOpen as EventListener)
    try {
      const { rerender } = render(
        <PlannerFilmCard
          segment={seg({
            state: 'done',
            items: [{ label: '第 14 章 细纲', state: 'done', detail: 'g14' }],
          })}
        />,
      )
      expect(screen.queryByRole('button', { name: /逐章审阅/ })).not.toBeInTheDocument()
      rerender(
        <PlannerFilmCard
          segment={seg({
            state: 'done',
            items: [
              { label: '第 14 章 细纲', state: 'done', runId: 'planrun-14-a', chapter: 14, detail: 'g14' },
            ],
          })}
        />,
      )
      fireEvent.click(screen.getByRole('button', { name: /逐章审阅/ }))
      expect((onOpen.mock.calls[0]![0] as CustomEvent).detail).toEqual({
        runId: 'planrun-14-a',
        chapter: 14,
      })
    } finally {
      window.removeEventListener('parnassus:open-run', onOpen as EventListener)
    }
  })
})
