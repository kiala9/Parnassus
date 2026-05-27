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

  it('renders blinking cursor on last text segment when pending', () => {
    const msg = {
      id: 'm', role: 'assistant', content: 'streaming', createdAt: 't',
      segments: [{ kind: 'text', text: 'streaming' }],
      pending: true,
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    expect(container.querySelector('.msg-cursor')).toBeInTheDocument()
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
})
