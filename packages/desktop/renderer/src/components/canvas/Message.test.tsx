// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../../../../shared/session'
import { Message } from './Message'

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

  it('thinking block stays expanded while message is pending even after a text segment follows', () => {
    // Spec: thinking block stays expanded while the assistant message is still
    // pending (the whole message is mid-stream). Earlier wiring tied "streaming"
    // to "this is the last segment" — when text started arriving the prior
    // thinking segment auto-collapsed mid-response. This test guards the fix.
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [
        { kind: 'thinking', text: 'analyzing the request' },
        { kind: 'text', text: 'partial answer so far' },
      ],
      pending: true,
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    // Thinking body content visible (would be hidden if auto-collapsed mid-stream)
    expect(screen.getByText(/analyzing the request/)).toBeInTheDocument()
    // Chip label reflects streaming state (not "已推理")
    expect(container.textContent).toContain('思考中')
    expect(container.textContent).not.toContain('已推理')
  })
})
