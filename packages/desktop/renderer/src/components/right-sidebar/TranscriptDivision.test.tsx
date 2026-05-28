// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TranscriptDivision } from './TranscriptDivision'

afterEach(cleanup)

// Mock useSession to return controlled fixtures
vi.mock('../../hooks/use-session', () => ({
  useSession: vi.fn(),
}))
import { useSession } from '../../hooks/use-session'

function fakeSession(input: {
  messages?: any[]
  events?: any[]
}) {
  return {
    session: {
      id: 's', title: 't', bookId: null, scope: 'scratch',
      systemPromptKey: 'scratch-brainstorm',
      createdAt: '', updatedAt: '',
      messages: input.messages ?? [],
      events: input.events ?? [],
    },
  }
}

describe('TranscriptDivision cost render (P5-4 T7)', () => {
  it('chat view: shows cost chip next to time for assistant messages with cost', () => {
    ;(useSession as any).mockReturnValue(
      fakeSession({
        messages: [
          {
            id: 'm', role: 'assistant', content: 'hi',
            createdAt: '2026-05-28T14:32:21.000Z',
            cost: 0.0023,
          },
        ],
      }),
    )
    const { container } = render(<TranscriptDivision activeSessionId="s" />)
    const cost = container.querySelector('.rs-chat-cost')
    expect(cost?.textContent).toBe('$0.0023')
  })

  it('chat view: omits cost chip when undefined', () => {
    ;(useSession as any).mockReturnValue(
      fakeSession({
        messages: [
          {
            id: 'm', role: 'assistant', content: 'hi',
            createdAt: '2026-05-28T14:32:21.000Z',
          },
        ],
      }),
    )
    const { container } = render(<TranscriptDivision activeSessionId="s" />)
    expect(container.querySelector('.rs-chat-cost')).toBeNull()
  })

  it('chat view: does NOT render cost chip on user messages (even with cost set)', () => {
    ;(useSession as any).mockReturnValue(
      fakeSession({
        messages: [
          { id: 'u', role: 'user', content: 'hi', createdAt: '2026-05-28T14:32:00.000Z', cost: 0.001 },
        ],
      }),
    )
    const { container } = render(<TranscriptDivision activeSessionId="s" />)
    expect(container.querySelector('.rs-chat-cost')).toBeNull()
  })

  it('timeline view: shows cost in llm-call event detail', () => {
    ;(useSession as any).mockReturnValue(
      fakeSession({
        events: [
          {
            id: 'evt', type: 'llm-call', at: '2026-05-28T14:32:21.000Z',
            detail: {
              model: 'openai::gpt-5-mini',
              latencyMs: 1234,
              tokens: { prompt: 138, completion: 421 },
              cost: 0.0023,
            },
          },
        ],
      }),
    )
    render(<TranscriptDivision activeSessionId="s" />)
    // Switch to timeline tab
    fireEvent.click(screen.getByText('时间线'))
    // Detail string contains cost
    expect(screen.getByText(/\$0\.0023/)).toBeInTheDocument()
  })

  it('timeline view: omits cost when undefined in event detail', () => {
    ;(useSession as any).mockReturnValue(
      fakeSession({
        events: [
          {
            id: 'evt', type: 'llm-call', at: '2026-05-28T14:32:21.000Z',
            detail: {
              model: 'openai::gpt-5-mini',
              tokens: { prompt: 5, completion: 1 },
              // no cost
            },
          },
        ],
      }),
    )
    render(<TranscriptDivision activeSessionId="s" />)
    fireEvent.click(screen.getByText('时间线'))
    // No "$" sign anywhere in the detail
    const details = document.querySelectorAll('.tx-detail')
    for (const d of Array.from(details)) {
      expect(d.textContent).not.toMatch(/\$/)
    }
  })
})

describe('TranscriptDivision model-slug byline (P5 wrap-up)', () => {
  it('chat view: shows model slug (decoded from respondedModel) for assistant messages', () => {
    ;(useSession as any).mockReturnValue(
      fakeSession({
        messages: [
          {
            id: 'm', role: 'assistant', content: 'hi',
            createdAt: '2026-05-28T14:32:21.000Z',
            cost: 0.0023,
            metadata: { respondedModel: 'openai::gpt-5.4' },
          },
        ],
      }),
    )
    const { container } = render(<TranscriptDivision activeSessionId="s" />)
    const model = container.querySelector('.rs-chat-model')
    expect(model?.textContent).toBe('gpt-5.4')
  })

  it('chat view: omits model slug when respondedModel is absent', () => {
    ;(useSession as any).mockReturnValue(
      fakeSession({
        messages: [
          {
            id: 'm', role: 'assistant', content: 'hi',
            createdAt: '2026-05-28T14:32:21.000Z',
            cost: 0.0023,
          },
        ],
      }),
    )
    const { container } = render(<TranscriptDivision activeSessionId="s" />)
    expect(container.querySelector('.rs-chat-model')).toBeNull()
  })

  it('chat view: does NOT render model slug on user messages (even if respondedModel set)', () => {
    ;(useSession as any).mockReturnValue(
      fakeSession({
        messages: [
          {
            id: 'u', role: 'user', content: 'hi',
            createdAt: '2026-05-28T14:32:00.000Z',
            metadata: { respondedModel: 'openai::gpt-5.4' },
          },
        ],
      }),
    )
    const { container } = render(<TranscriptDivision activeSessionId="s" />)
    expect(container.querySelector('.rs-chat-model')).toBeNull()
  })
})
