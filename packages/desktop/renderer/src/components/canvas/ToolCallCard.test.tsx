// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, fireEvent, screen, cleanup } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { ToolCallCard } from './ToolCallCard'
import type { ChatSegment } from '../../../../shared/session'

afterEach(cleanup)

type ToolCallSegment = Extract<ChatSegment, { kind: 'toolCall' }>

function planSegment(over: Partial<ToolCallSegment> = {}): ToolCallSegment {
  return {
    kind: 'toolCall',
    toolCallId: 'c1',
    agent: 'planner',
    summary: '出第 51–55 章细纲',
    args: { chapterRange: '51-55', brief: '下山／旧识照面／不摊牌' },
    state: 'pending',
    ...over,
  }
}

function getCard(container: HTMLElement): HTMLElement {
  const card = container.querySelector('.toolcard')
  if (!card) throw new Error('toolcard not found')
  return card as HTMLElement
}

const noop = () => {}

describe('ToolCallCard', () => {
  it('pending oracle: renders consentPreview track, default 4 agents, quota warning (not 审稿)', () => {
    render(
      <ToolCallCard
        segment={{
          kind: 'toolCall',
          toolCallId: 'o1',
          agent: 'oracle',
          summary: '市场神谕：番茄 玄幻',
          args: {
            consentPreview: {
              track: 'xAI 联网研究（网页检索 · 多智能体）',
              agentCount: 4,
              quotaWarning: '扫榜会调用联网检索与多 agent，可能快速消耗 xAI 额度；请确认后再运行。',
              summary: 'tomato/bestseller · week',
            },
          },
          state: 'pending',
        }}
        onApprove={noop}
        onEditApprove={noop}
        onDecline={noop}
      />,
    )
    expect(screen.getByTestId('oracle-consent-preview')).toBeInTheDocument()
    expect(screen.getByText(/xAI 联网研究/)).toBeInTheDocument()
    expect(screen.getByText('市场神谕')).toBeInTheDocument()
    expect(screen.getByText('4')).toBeInTheDocument()
    expect(screen.getByText(/快速消耗 xAI 额度/)).toBeInTheDocument()
    expect(screen.queryByText(/审稿/)).not.toBeInTheDocument()
  })

  it('pending: renders summary, derived per-chapter checklist, and consent buttons', () => {
    const { container } = render(
      <ToolCallCard
        segment={planSegment()}
        onApprove={noop}
        onEditApprove={noop}
        onDecline={noop}
      />,
    )
    expect(getCard(container)).toHaveAttribute('data-state', 'pending')
    expect(screen.getByText(/出第 51–55 章细纲/)).toBeInTheDocument()
    // chapterRange "51-55" → 5 derived checklist items
    expect(container.querySelectorAll('.tc-todo li')).toHaveLength(5)
    expect(screen.getByText(/第 51 章/)).toBeInTheDocument()
    expect(screen.getByText(/第 55 章/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /同意并执行/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /不用/ })).toBeInTheDocument()
    expect(screen.getByText('需你同意')).toHaveClass('card-badge', 'card-badge--info')
  })

  it('pending: clicking 同意并执行 fires onApprove', () => {
    const onApprove = vi.fn()
    render(
      <ToolCallCard
        segment={planSegment()}
        onApprove={onApprove}
        onEditApprove={noop}
        onDecline={noop}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /同意并执行/ }))
    expect(onApprove).toHaveBeenCalledTimes(1)
  })

  it('pending: clicking 不用 fires onDecline', () => {
    const onDecline = vi.fn()
    render(
      <ToolCallCard
        segment={planSegment()}
        onApprove={noop}
        onEditApprove={noop}
        onDecline={onDecline}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /不用/ }))
    expect(onDecline).toHaveBeenCalledTimes(1)
  })

  it('改参数: edits chapterRange + brief then 确认 fires onEditApprove with edited args', () => {
    const onEditApprove = vi.fn()
    render(
      <ToolCallCard
        segment={planSegment()}
        onApprove={noop}
        onEditApprove={onEditApprove}
        onDecline={noop}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /改参数/ }))
    fireEvent.change(screen.getByLabelText(/chapterRange/i), { target: { value: '60-61' } })
    fireEvent.change(screen.getByLabelText(/brief/i), { target: { value: '新方向' } })
    fireEvent.click(screen.getByRole('button', { name: /确认/ }))
    expect(onEditApprove).toHaveBeenCalledTimes(1)
    expect(onEditApprove).toHaveBeenCalledWith({ chapterRange: '60-61', brief: '新方向' })
  })

  it('running: shows a spinner and hides consent actions', () => {
    const { container } = render(
      <ToolCallCard
        segment={planSegment({ state: 'running' })}
        onApprove={noop}
        onEditApprove={noop}
        onDecline={noop}
      />,
    )
    expect(getCard(container)).toHaveAttribute('data-state', 'running')
    expect(container.querySelector('.spin')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /同意并执行/ })).not.toBeInTheDocument()
    expect(screen.getByText('执行中')).toHaveClass('card-badge', 'card-badge--info')
  })

  it('done: renders checked checklist items and no consent actions', () => {
    const { container } = render(
      <ToolCallCard
        segment={planSegment({ state: 'done', resultText: 'OUTLINE planner' })}
        onApprove={noop}
        onEditApprove={noop}
        onDecline={noop}
      />,
    )
    expect(getCard(container)).toHaveAttribute('data-state', 'done')
    expect(container.querySelectorAll('.tc-todo li.done')).toHaveLength(5)
    expect(screen.queryByRole('button', { name: /同意并执行/ })).not.toBeInTheDocument()
    expect(screen.getByText('已存档')).toHaveClass('card-badge', 'card-badge--neutral')
  })

  it('done: a chapter item with a runId exposes a 查看 link that fires parnassus:open-run', () => {
    const onOpen = vi.fn()
    window.addEventListener('parnassus:open-run', onOpen as EventListener)
    try {
      render(
        <ToolCallCard
          segment={planSegment({
            state: 'done',
            items: [
              { label: '第 2 章 细纲', state: 'done', runId: 'planrun-2-abc', chapter: 2 },
              { label: '第 3 章 细纲', state: 'done' }, // no runId → not openable
            ],
          })}
          onApprove={noop}
          onEditApprove={noop}
          onDecline={noop}
        />,
      )
      // only the run-linked item gets a 查看 affordance
      const links = screen.getAllByRole('button', { name: /查看/ })
      expect(links).toHaveLength(1)
      fireEvent.click(links[0]!)
      expect(onOpen).toHaveBeenCalledTimes(1)
      const detail = (onOpen.mock.calls[0]![0] as CustomEvent).detail
      expect(detail).toEqual({ runId: 'planrun-2-abc', chapter: 2 })
    } finally {
      window.removeEventListener('parnassus:open-run', onOpen as EventListener)
    }
  })

  it('tolerates additive checklist fields: a failed-state item with detail renders without crashing', () => {
    // TBO Ship3 B7 guard: sessions written by the new emit side (state 'failed'
    // + detail) must not break this legacy card, which only styles done/doing.
    const { container } = render(
      <ToolCallCard
        segment={planSegment({
          state: 'done',
          items: [
            { label: '第 2 章 细纲', state: 'done', detail: 'g2' },
            { label: '第 3 章 细纲', state: 'failed', detail: 'provider timeout' },
          ],
        })}
        onApprove={noop}
        onEditApprove={noop}
        onDecline={noop}
      />,
    )
    expect(container.querySelectorAll('.tc-todo li')).toHaveLength(2)
    expect(screen.getByText(/第 3 章/)).toBeInTheDocument()
  })

  it('declined: gets a muted modifier class and not the active-proposal sparkle glyph', () => {
    const { container } = render(
      <ToolCallCard
        segment={planSegment({ state: 'declined' })}
        onApprove={noop}
        onEditApprove={noop}
        onDecline={noop}
      />,
    )
    const card = getCard(container)
    expect(card).toHaveAttribute('data-state', 'declined')
    // declined must be visually distinct from an active proposal: a modifier
    // class drives the muted styling, and the consent actions are gone.
    expect(card.classList.contains('declined')).toBe(true)
    expect(screen.queryByRole('button', { name: /同意并执行/ })).not.toBeInTheDocument()
    expect(screen.getByText('已跳过')).toHaveClass('card-badge', 'card-badge--neutral')
  })

  it('audit segment: renders summary without a per-chapter checklist', () => {
    const { container } = render(
      <ToolCallCard
        segment={{
          kind: 'toolCall',
          toolCallId: 'c2',
          agent: 'auditor',
          summary: '审 第 5 章',
          args: { target: { kind: 'chapter', chapter: 5 } },
          state: 'pending',
        }}
        onApprove={noop}
        onEditApprove={noop}
        onDecline={noop}
      />,
    )
    expect(screen.getByText(/审 第 5 章/)).toBeInTheDocument()
    expect(container.querySelectorAll('.tc-todo li')).toHaveLength(0)
  })

  it('disabled: consent buttons are not clickable', () => {
    const onApprove = vi.fn()
    render(
      <ToolCallCard
        segment={planSegment()}
        disabled
        onApprove={onApprove}
        onEditApprove={noop}
        onDecline={noop}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /同意并执行/ }))
    expect(onApprove).not.toHaveBeenCalled()
  })

  it('Ship 2: readonly read-tool card renders compact — no consent buttons even when pending', () => {
    render(
      <ToolCallCard
        segment={{
          kind: 'toolCall',
          toolCallId: 'r1',
          agent: 'orchestrator',
          summary: '读取设定圣经',
          args: {},
          state: 'pending',
          readonly: true,
        }}
        onApprove={noop}
        onEditApprove={noop}
        onDecline={noop}
      />,
    )
    expect(screen.getByText('读取设定圣经')).toBeInTheDocument()
    expect(screen.queryByText('同意并执行')).not.toBeInTheDocument()
    expect(screen.queryByText('不用')).not.toBeInTheDocument()
    expect(screen.queryByTestId('tc-consent-summary')).not.toBeInTheDocument()
  })

  it('Ship 2: readonly read-tool card shows 已读取 once done', () => {
    render(
      <ToolCallCard
        segment={{
          kind: 'toolCall',
          toolCallId: 'r2',
          agent: 'orchestrator',
          summary: '读取第 3 章',
          args: { chapter: 3 },
          state: 'done',
          readonly: true,
        }}
        onApprove={noop}
        onEditApprove={noop}
        onDecline={noop}
      />,
    )
    expect(screen.getByText('已读取')).toBeInTheDocument()
    expect(screen.getByText('读取第 3 章')).toBeInTheDocument()
    expect(screen.queryByText('同意并执行')).not.toBeInTheDocument()
  })
})
