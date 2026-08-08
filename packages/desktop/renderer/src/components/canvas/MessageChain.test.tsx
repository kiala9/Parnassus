// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ChatSegment } from '../../../../shared/session'
import { MessageChain } from './MessageChain'

afterEach(cleanup)

type ChainSegment = Extract<ChatSegment, { kind: 'thinking' | 'toolCall' }>

const thinking = (text: string, title?: string): ChainSegment => ({
  kind: 'thinking',
  text,
  ...(title !== undefined ? { title } : {}),
})

const readTool = (state: 'running' | 'done', summary = 'readChapter · 第 12 章'): ChainSegment => ({
  kind: 'toolCall',
  toolCallId: 'r1',
  agent: 'orchestrator',
  summary,
  args: null,
  state,
  readonly: true,
})

const plannerRunning = (): Extract<ChainSegment, { kind: 'toolCall' }> => ({
  kind: 'toolCall',
  toolCallId: 'p1',
  agent: 'planner',
  summary: '出第 2-3 章细纲',
  args: { chapterRange: '2-3', brief: 'x' },
  state: 'running',
  items: [
    { label: '第 2 章 细纲', state: 'doing' },
    { label: '第 3 章 细纲', state: 'pending' },
  ],
})

const plannerDone = (): ChainSegment => ({
  ...plannerRunning(),
  state: 'done',
  resultText: '{"staged":[2,3],"failed":[]}',
  items: [
    { label: '第 2 章 细纲', state: 'done', chapter: 2, runId: 'planrun-2-a' },
    { label: '第 3 章 细纲', state: 'done', chapter: 3, runId: 'planrun-3-b' },
  ],
})

const oracleRunning = (): ChainSegment => ({
  kind: 'toolCall',
  toolCallId: 'o1',
  agent: 'oracle',
  summary: '扫榜：都市脑洞',
  args: null,
  state: 'running',
})

const plannerConsent = (): ChainSegment => ({
  kind: 'toolCall',
  toolCallId: 'c1',
  agent: 'planner',
  summary: '出第 2-3 章细纲',
  args: { chapterRange: '2-3', brief: 'x' },
  state: 'pending',
})

describe('MessageChain — presence & row order', () => {
  it('renders nothing at all with zero chain segments', () => {
    const { container } = render(
      <MessageChain segments={[]} isPending={false} hasTextContent={false} />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('lays timeline rows in original segment order', () => {
    const { container } = render(
      <MessageChain
        segments={[thinking('先定位'), readTool('done'), thinking('再对照')]}
        isPending={false}
        hasTextContent={true}
      />,
    )
    const kinds = Array.from(container.querySelectorAll('.tl-item')).map((el) =>
      el.getAttribute('data-kind'),
    )
    expect(kinds).toEqual(['thinking', 'tool', 'thinking'])
  })
})

describe('MessageChain — accordion state machine', () => {
  it('auto-expands while streaming with no text content yet', () => {
    const { container } = render(
      <MessageChain segments={[thinking('推理中')]} isPending={true} hasTextContent={false} />,
    )
    expect(container.querySelector('.chain')?.getAttribute('data-open')).toBe('true')
  })

  it('auto-collapses once the first text content arrives', () => {
    const { container } = render(
      <MessageChain segments={[thinking('推理完')]} isPending={true} hasTextContent={true} />,
    )
    expect(container.querySelector('.chain')?.getAttribute('data-open')).toBe('false')
  })

  it('stays collapsed for a finished message by default', () => {
    const { container } = render(
      <MessageChain segments={[thinking('推理')]} isPending={false} hasTextContent={true} />,
    )
    expect(container.querySelector('.chain')?.getAttribute('data-open')).toBe('false')
  })

  it('manual toggle overrides automation (collapse while auto-expanded)', () => {
    const { container } = render(
      <MessageChain segments={[thinking('推理中')]} isPending={true} hasTextContent={false} />,
    )
    const chain = container.querySelector('.chain')
    expect(chain?.getAttribute('data-open')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /正在思考/ }))
    expect(chain?.getAttribute('data-open')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: /正在思考/ }))
    expect(chain?.getAttribute('data-open')).toBe('true')
  })

  it('manual toggle expands a finished (auto-collapsed) chain', () => {
    const { container } = render(
      <MessageChain segments={[thinking('推理')]} isPending={false} hasTextContent={true} />,
    )
    const chain = container.querySelector('.chain')
    expect(chain?.getAttribute('data-open')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: /已思考/ }))
    expect(chain?.getAttribute('data-open')).toBe('true')
  })

  it('exposes a persisted planner result by default and still allows manual collapse', () => {
    const { container } = render(
      <MessageChain segments={[thinking('推理'), plannerDone()]} isPending={false} hasTextContent />,
    )
    const chain = container.querySelector('.chain')
    expect(chain?.getAttribute('data-open')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: /已思考 · 已调用工具/ }))
    expect(chain?.getAttribute('data-open')).toBe('false')
  })

  it('a pending consent (non-readonly toolCall) FORCES expanded even after text arrived', () => {
    const { container } = render(
      <MessageChain
        segments={[thinking('推理'), plannerConsent()]}
        isPending={true}
        hasTextContent={true}
      />,
    )
    expect(container.querySelector('.chain')?.getAttribute('data-open')).toBe('true')
    // Consent card stays visible & interactive inside the chain.
    expect(container.querySelector('.toolcard')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /同意并执行/ })).toBeInTheDocument()
  })
})

describe('MessageChain — accordion chrome wording', () => {
  it('streaming thinking shows 正在思考… with shimmer', () => {
    const { container } = render(
      <MessageChain segments={[thinking('推理中')]} isPending={true} hasTextContent={false} />,
    )
    const title = container.querySelector('.chain-title')
    expect(title?.textContent).toBe('正在思考…')
    expect(title?.classList.contains('shimmer')).toBe(true)
  })

  it('shows a completed chain while the message tail is already streaming text', () => {
    const { container } = render(
      <MessageChain
        segments={[thinking('推理完')]} isPending={true} isActive={false} hasTextContent={true}
      />,
    )
    expect(container.querySelector('.chain-title')?.textContent).toBe('已思考')
    expect(container.querySelector('.chain-title')?.classList.contains('shimmer')).toBe(false)
    expect(container.querySelector('.chain')?.hasAttribute('data-active')).toBe(false)
    expect(container.querySelector('.tl-item')?.classList.contains('is-active')).toBe(false)
    expect(container.querySelector('.chain-sub')?.textContent).not.toContain('仍在继续')
  })

  it('streaming read tool shows 读取中…', () => {
    const { container } = render(
      <MessageChain segments={[readTool('running')]} isPending={true} hasTextContent={false} />,
    )
    expect(container.querySelector('.chain-title')?.textContent).toBe('读取中…')
  })

  it('done title reflects content: 已思考 · 已读取 with quantitative subtitle', () => {
    const { container } = render(
      <MessageChain
        segments={[thinking('一二三四五'), readTool('done')]}
        isPending={false}
        hasTextContent={true}
      />,
    )
    expect(container.querySelector('.chain-title')?.textContent).toBe('已思考 · 已读取')
    const sub = container.querySelector('.chain-sub')?.textContent ?? ''
    expect(sub).toContain('5 字')
    expect(sub).toContain('1 步工具调用')
  })
})

describe('MessageChain — rows', () => {
  it('clamps a thinking body longer than 8 lines behind a 展开 button', () => {
    const text = Array.from({ length: 10 }, (_, i) => `第 ${i + 1} 行`).join('\n')
    const { container } = render(
      <MessageChain segments={[thinking(text)]} isPending={false} hasTextContent={true} />,
    )
    const wrap = container.querySelector('.clamp-wrap')
    expect(wrap).toBeInTheDocument()
    expect(wrap?.getAttribute('data-clamped')).toBe('true')
    const btn = screen.getByRole('button', { name: /^展开$/ })
    fireEvent.click(btn)
    expect(wrap?.getAttribute('data-clamped')).toBe('false')
    expect(screen.getByRole('button', { name: /^收起$/ })).toBeInTheDocument()
  })

  it('does not clamp a thinking body of 8 lines or fewer', () => {
    const text = Array.from({ length: 8 }, (_, i) => `第 ${i + 1} 行`).join('\n')
    const { container } = render(
      <MessageChain segments={[thinking(text)]} isPending={false} hasTextContent={true} />,
    )
    expect(container.querySelector('.clamp-wrap')).not.toBeInTheDocument()
    expect(container.querySelector('.tl-body')).toBeInTheDocument()
  })

  it('uses the segment title and falls back to 思考中/已推理', () => {
    const { container, rerender } = render(
      <MessageChain
        segments={[thinking('x', '先定位两次出场的描写')]}
        isPending={false}
        hasTextContent={true}
      />,
    )
    expect(container.querySelector('.tl-title')?.textContent).toBe('先定位两次出场的描写')
    rerender(
      <MessageChain segments={[thinking('x')]} isPending={false} hasTextContent={true} />,
    )
    expect(container.querySelector('.tl-title')?.textContent).toBe('已推理')
    rerender(
      <MessageChain segments={[thinking('x')]} isPending={true} hasTextContent={false} />,
    )
    expect(container.querySelector('.tl-title')?.textContent).toBe('思考中')
  })

  it('renders a readonly read-tool call as a compact 已读取 row', () => {
    const { container } = render(
      <MessageChain segments={[readTool('done')]} isPending={false} hasTextContent={true} />,
    )
    const row = container.querySelector('.tl-item[data-kind="tool"]')
    expect(row).toBeInTheDocument()
    expect(row?.querySelector('.tl-title')?.textContent).toBe('readChapter · 第 12 章')
    expect(row?.querySelector('.card-badge')?.textContent).toBe('已读取')
    // Compact row — no full consent card.
    expect(container.querySelector('.toolcard')).not.toBeInTheDocument()
  })

  it('renders a running read tool with a 读取中 badge and active pulse', () => {
    const { container } = render(
      <MessageChain segments={[readTool('running')]} isPending={true} hasTextContent={false} />,
    )
    const row = container.querySelector('.tl-item[data-kind="tool"]')
    expect(row?.querySelector('.card-badge')?.textContent).toBe('读取中')
    expect(row?.classList.contains('is-active')).toBe(true)
  })

  it('renders an interrupted readonly tool as a terminal failure', () => {
    const interrupted = {
      ...readTool('done'),
      resultText: 'ERROR: 上次执行因应用关闭而中断',
    }
    const { container } = render(
      <MessageChain segments={[interrupted]} isPending={false} hasTextContent={true} />,
    )
    const row = container.querySelector('.tl-item[data-kind="tool"]')
    expect(row).toHaveAttribute('data-failed', 'true')
    expect(row?.querySelector('.card-badge')?.textContent).toBe('读取中断')
  })

  it('renders an interrupted planner without fake archived film state', () => {
    const interrupted: ChainSegment = {
      kind: 'toolCall',
      toolCallId: 'p-interrupted',
      agent: 'planner',
      summary: '出第 2-3 章细纲',
      args: { chapterRange: '2-3', brief: 'x' },
      state: 'done',
      resultText: 'ERROR: 上次执行因应用关闭而中断',
    }
    const { container } = render(
      <MessageChain segments={[interrupted]} isPending={false} hasTextContent={true} />,
    )
    expect(container.querySelector('.pf-card')).not.toBeInTheDocument()
    expect(container.querySelector('.toolcard')).toHaveAttribute('data-failed', 'true')
    expect(container.querySelector('.card-badge')?.textContent).toBe('运行中断')
    expect(container.textContent).not.toContain('已存档')
  })

  it('embeds PlannerFilmCard for a running planner call', () => {
    const { container } = render(
      <MessageChain segments={[plannerRunning()]} isPending={true} hasTextContent={false} />,
    )
    expect(container.querySelector('.tl-item .pf-card')).toBeInTheDocument()
    expect(container.querySelector('.toolcard')).not.toBeInTheDocument()
  })

  it('embeds OracleCard for a running oracle call', () => {
    const { container } = render(
      <MessageChain segments={[oracleRunning()]} isPending={true} hasTextContent={false} />,
    )
    expect(container.querySelector('.tl-item .pf-card[data-agent="oracle"]')).toBeInTheDocument()
  })
})
