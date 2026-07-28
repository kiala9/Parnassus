// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Session } from '../../../../shared/session'
import { AdoptToBookBanner } from './AdoptToBookBanner'

const session: Session = {
  id: 'scratch-1',
  title: '草稿',
  bookId: null,
  scope: 'scratch',
  systemPromptKey: 'scratch-brainstorm',
  createdAt: '2026-07-28T00:00:00.000Z',
  updatedAt: '2026-07-28T00:00:00.000Z',
  messages: [
    {
      id: 'message-1',
      role: 'user',
      content: '写一个开头',
      createdAt: '2026-07-28T00:00:00.000Z',
    },
    {
      id: 'message-2',
      role: 'assistant',
      content: '好的',
      createdAt: '2026-07-28T00:00:01.000Z',
    },
  ],
  events: [],
}

describe('AdoptToBookBanner', () => {
  it('renders a quiet scratch status action without emoji', () => {
    const onAdopt = vi.fn()
    const { container } = render(
      <AdoptToBookBanner session={session} onAdopt={onAdopt} />,
    )

    expect(screen.getByText('草稿会话')).toBeTruthy()
    expect(screen.getByText('2 条消息')).toBeTruthy()
    expect(container.textContent).not.toContain('🌱')
    expect(container.querySelector('.adopt-banner-icon svg')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '转为新书' }))
    expect(onAdopt).toHaveBeenCalledTimes(1)
  })
})
