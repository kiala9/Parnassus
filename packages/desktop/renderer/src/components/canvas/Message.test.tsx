// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage } from '../../../../shared/session'
import { Message } from './Message'

afterEach(cleanup)

describe('Message.tsx - assistant segments', () => {
  it('renders thinking + text segments in order', () => {
    const msg = {
      id: 'm', role: 'assistant', content: 'answer', createdAt: 't',
      segments: [
        { kind: 'thinking', text: 'reasoning' },
        { kind: 'text', text: 'answer' },
      ],
      pending: true,
    } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText('reasoning')).toBeInTheDocument()
    expect(screen.getByText('answer')).toBeInTheDocument()
  })

  it('falls back to content as single text segment when segments absent (legacy)', () => {
    const msg = {
      id: 'm', role: 'assistant', content: 'legacy answer', createdAt: 't',
    } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText('legacy answer')).toBeInTheDocument()
  })

  it('marks last text segment with is-pending-last (cursor rendered via CSS ::after for inline placement)', () => {
    const msg = {
      id: 'm', role: 'assistant', content: 'streaming', createdAt: 't',
      segments: [{ kind: 'text', text: 'streaming' }],
      pending: true,
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    const last = container.querySelector('.msg-text-segment.is-pending-last')
    expect(last).toBeInTheDocument()
    expect(last?.getAttribute('data-pending-last')).toBe('true')
  })

  it('renders aborted chip when aborted=true', () => {
    const msg = {
      id: 'm', role: 'assistant', content: 'partial', createdAt: 't',
      segments: [{ kind: 'text', text: 'partial' }],
      aborted: true,
    } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText(/已中止/)).toBeInTheDocument()
  })

  it('renders error chip when error set', () => {
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [],
      error: 'rate limited',
    } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText(/rate limited/)).toBeInTheDocument()
  })

  it('renders a ToolCallCard for toolCall segments and approve calls onResolveToolCall', () => {
    const onResolveToolCall = vi.fn()
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [
        { kind: 'text', text: '我来落细纲' },
        {
          kind: 'toolCall',
          toolCallId: 'c1',
          agent: 'planner',
          summary: '出第 51-55 章细纲',
          args: { chapterRange: '51-55', brief: 'x' },
          state: 'pending',
        },
      ],
      pending: true,
    } as ChatMessage
    const { container } = render(<Message msg={msg} onResolveToolCall={onResolveToolCall} />)
    expect(container.querySelector('.toolcard')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /同意并执行/ }))
    expect(onResolveToolCall).toHaveBeenCalledWith('c1', 'approve')
  })

  it('keeps pending tool-call consent INTERACTIVE while the turn is in-flight (disabled=true)', () => {
    // Regression: the orchestrator turn stays `sending`/`disabled` for its whole
    // life — INCLUDING while it awaits this consent. Gating the consent buttons on
    // `disabled` deadlocked it: you could not approve because the turn was "sending",
    // but it was "sending" because it was waiting for your approval.
    const onResolveToolCall = vi.fn()
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [
        {
          kind: 'toolCall',
          toolCallId: 'c1',
          agent: 'planner',
          summary: '出第 2-6 章细纲',
          args: { chapterRange: '2-6', brief: 'x' },
          state: 'pending',
        },
      ],
      pending: true,
    } as ChatMessage
    render(<Message msg={msg} disabled={true} onResolveToolCall={onResolveToolCall} />)
    const approve = screen.getByRole('button', { name: /同意并执行/ })
    expect(approve).not.toBeDisabled()
    fireEvent.click(approve)
    expect(onResolveToolCall).toHaveBeenCalledWith('c1', 'approve')
  })

  it('routes a RUNNING planner toolCall to PlannerFilmCard, not ToolCallCard (TBO Ship3 B7)', () => {
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [
        {
          kind: 'toolCall',
          toolCallId: 'c1',
          agent: 'planner',
          summary: '出第 2-3 章细纲',
          args: { chapterRange: '2-3', brief: 'x' },
          state: 'running',
          items: [
            { label: '第 2 章 细纲', state: 'doing' },
            { label: '第 3 章 细纲', state: 'pending' },
          ],
        },
      ],
      pending: true,
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    expect(container.querySelector('.pf-card')).toBeInTheDocument()
    expect(container.querySelector('.toolcard')).not.toBeInTheDocument()
  })

  it('keeps a DECLINED planner toolCall on ToolCallCard — nothing ran, no film (kole YELLOW-2)', () => {
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [
        {
          kind: 'toolCall',
          toolCallId: 'c1',
          agent: 'planner',
          summary: '出第 2-3 章细纲',
          args: { chapterRange: '2-3', brief: 'x' },
          state: 'declined',
        },
      ],
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    expect(container.querySelector('.toolcard.declined')).toBeInTheDocument()
    expect(container.querySelector('.pf-card, .pf-archive')).not.toBeInTheDocument()
    // title + state tag both say 已跳过 — presence anywhere is enough
    expect(screen.getAllByText(/已跳过/).length).toBeGreaterThan(0)
  })

  it('toolCall edit path forwards edited args to onResolveToolCall', () => {
    const onResolveToolCall = vi.fn()
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [
        {
          kind: 'toolCall',
          toolCallId: 'c1',
          agent: 'planner',
          summary: 's',
          args: { chapterRange: '51-55', brief: 'x' },
          state: 'pending',
        },
      ],
      pending: true,
    } as ChatMessage
    render(<Message msg={msg} onResolveToolCall={onResolveToolCall} />)
    fireEvent.click(screen.getByRole('button', { name: /改参数/ }))
    fireEvent.change(screen.getByLabelText(/chapterRange/i), { target: { value: '60-61' } })
    fireEvent.click(screen.getByRole('button', { name: '确认修改并执行' }))
    expect(onResolveToolCall).toHaveBeenCalledWith('c1', 'approve', { chapterRange: '60-61', brief: 'x' })
  })

  it('renders text segments through ReactMarkdown (bold/headings/lists rendered, not raw)', () => {
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [{ kind: 'text', text: '**bold** and *italic*' }],
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    // The asterisks should be consumed by markdown; <strong>/<em> should exist.
    expect(container.querySelector('strong')).toBeInTheDocument()
    expect(container.querySelector('em')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/\*\*bold\*\*/)
  })

  it('auto-collapses the chain once text content arrives, even while still pending (Ship 4)', () => {
    // Ship 4 (方向 A) supersedes P5-3 DRB fix 5: reasoning now lives in the
    // accordion chain ABOVE the text flow, and the chain auto-collapses as
    // soon as the first text segment arrives — mid-stream. Thinking content
    // stays mounted (CSS-collapsed, expandable by hand).
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [
        { kind: 'thinking', text: 'analyzing the request' },
        { kind: 'text', text: 'partial answer so far' },
      ],
      pending: true,
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    const chain = container.querySelector('.chain')
    expect(chain).toBeInTheDocument()
    expect(chain?.getAttribute('data-open')).toBe('false')
    // Thinking body still mounted (CSS collapse keeps the DOM), streaming meta.
    expect(screen.getByText(/analyzing the request/)).toBeInTheDocument()
    expect(container.textContent).toContain('思考中')
    expect(container.textContent).not.toContain('已推理')
  })

  // P5-4 T7 — cost chip rendering rules
  it('hides cost chip when msg.cost is undefined', () => {
    const msg = { id: 'm', role: 'assistant', content: 'hi', createdAt: 't' } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    expect(container.querySelector('.msg-footer-cost')).toBeNull()
  })

  it('renders $0.0000 when msg.cost is 0', () => {
    const msg = { id: 'm', role: 'assistant', content: 'hi', createdAt: 't', cost: 0 } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText('$0.0000')).toBeInTheDocument()
  })

  it('renders 4-decimal $0.0023 for positive cost', () => {
    const msg = { id: 'm', role: 'assistant', content: 'hi', createdAt: 't', cost: 0.00234 } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText('$0.0023')).toBeInTheDocument()
  })

  it('rounds tiny costs (< $0.0001) to $0.0000', () => {
    const msg = { id: 'm', role: 'assistant', content: 'hi', createdAt: 't', cost: 0.000045 } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText('$0.0000')).toBeInTheDocument()
  })

  it('does NOT render cost chip on user messages', () => {
    const msg = { id: 'm', role: 'user', content: 'hi', createdAt: 't', cost: 0.001 } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    expect(container.querySelector('.msg-footer-cost')).toBeNull()
  })

  it('cost chip carries title="本次响应费用" for accessibility', () => {
    const msg = { id: 'm', role: 'assistant', content: 'hi', createdAt: 't', cost: 0.001 } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    const chip = container.querySelector('.msg-footer-cost')
    expect(chip?.getAttribute('title')).toBe('本次响应费用')
  })
})

describe('Message.tsx - Ship 3 status chips', () => {
  it('renders truncation warning chip when finish.status is length', () => {
    const msg = {
      id: 'm', role: 'assistant', content: 'truncated', createdAt: 't',
      segments: [{ kind: 'text', text: 'truncated' }],
      finish: { status: 'length', stopReason: 'length' },
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    const chip = container.querySelector('.msg-status-warning')
    expect(chip).toBeInTheDocument()
    expect(chip?.textContent).toContain('输出可能被截断')
  })

  it('renders truncation warning chip when finish.status is degraded', () => {
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [{ kind: 'text', text: '' }],
      finish: { status: 'degraded' },
    } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText(/输出可能被截断/)).toBeInTheDocument()
  })

  it('renders no warning chip for a clean message (no finish field)', () => {
    const msg = {
      id: 'm', role: 'assistant', content: 'full', createdAt: 't',
      segments: [{ kind: 'text', text: 'full' }],
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    expect(container.querySelector('.msg-status-warning')).toBeNull()
  })

  it('renders the recovered chip for a crash-recovered message', () => {
    const msg = {
      id: 'm', role: 'assistant', content: 'partial', createdAt: 't',
      segments: [{ kind: 'text', text: 'partial' }],
      aborted: true,
      recovered: true,
    } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText(/上次中断已恢复/)).toBeInTheDocument()
  })

  it('recovered + aborted shows ONLY the recovered chip, not the user-abort one', () => {
    const msg = {
      id: 'm', role: 'assistant', content: 'partial', createdAt: 't',
      segments: [{ kind: 'text', text: 'partial' }],
      aborted: true,
      recovered: true,
    } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText(/上次中断已恢复/)).toBeInTheDocument()
    expect(screen.queryByText(/已中止/)).toBeNull()
  })

  it('plain user abort (aborted without recovered) keeps the 已中止 chip', () => {
    const msg = {
      id: 'm', role: 'assistant', content: 'partial', createdAt: 't',
      segments: [{ kind: 'text', text: 'partial' }],
      aborted: true,
    } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText(/已中止/)).toBeInTheDocument()
    expect(screen.queryByText(/上次中断已恢复/)).toBeNull()
  })
})

describe('Message.tsx — Ship 4 chain hoisting (方向 A)', () => {
  it('hoists thinking/toolCall segments into ONE chain block, never inline', () => {
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [
        { kind: 'thinking', text: 'reasoning here' },
        {
          kind: 'toolCall', toolCallId: 'r1', agent: 'orchestrator',
          summary: 'readChapter · 第 12 章', args: null, state: 'done', readonly: true,
        },
        { kind: 'text', text: 'the answer' },
      ],
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    const chains = container.querySelectorAll('.chain')
    expect(chains).toHaveLength(1)
    // The chain renders ABOVE the text flow.
    const chain = chains[0]!
    const textSeg = screen.getByText('the answer').closest('.msg-text-segment')
    expect(textSeg).not.toBeNull()
    expect(
      chain.compareDocumentPosition(textSeg!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    // No legacy inline thinking block; the thinking body lives only in the chain.
    expect(container.querySelector('.thinking-block')).toBeNull()
    expect(container.querySelectorAll('.tl-body')).toHaveLength(1)
  })

  it('renders no chain block at all when the message has only text', () => {
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [{ kind: 'text', text: 'plain answer' }],
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    expect(container.querySelector('.chain')).toBeNull()
    expect(screen.getByText('plain answer')).toBeInTheDocument()
  })

  it('preserves text segment order around hoisted segments', () => {
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [
        { kind: 'text', text: 'part-one' },
        { kind: 'thinking', text: 'mid reasoning' },
        { kind: 'text', text: 'part-two' },
      ],
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    const texts = Array.from(container.querySelectorAll('.msg-text-segment')).map(
      (el) => el.textContent,
    )
    expect(texts).toEqual(['part-one', 'part-two'])
  })

  it('keeps askQuestion segments inline and out of the chain', () => {
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [
        { kind: 'thinking', text: 'reasoning' },
        {
          kind: 'askQuestion', toolCallId: 'aq1', questionId: 'q1',
          question: '走哪条路？', options: [], revision: 0,
          allowFreeform: true, allowSkip: true, allowCancel: true,
          state: 'answered',
        },
      ],
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    const summary = container.querySelector('.msg-ask-summary')
    expect(summary).toBeInTheDocument()
    expect(summary?.closest('.chain')).toBeNull()
  })

  it('legacy message (no segments, content only) renders with no chain', () => {
    const msg = { id: 'm', role: 'assistant', content: 'legacy body', createdAt: 't' } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    expect(screen.getByText('legacy body')).toBeInTheDocument()
    expect(container.querySelector('.chain')).toBeNull()
  })

  it('repairs the unclosed bold of the PENDING last text segment only', () => {
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [
        { kind: 'text', text: 'done part' },
        { kind: 'text', text: '锚点必须**一致' },
      ],
      pending: true,
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    const segs = container.querySelectorAll('.msg-text-segment')
    const tail = segs[segs.length - 1]!
    expect(tail.querySelector('strong')).toBeInTheDocument()
    // The earlier (non-tail) segment renders untouched.
    expect(segs[0]!.textContent).toBe('done part')
  })
})
