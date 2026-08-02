// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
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

afterEach(cleanup)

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

  it('surfaces a stale confirmed Brief, preserves a review entrance, and blocks Adopt', () => {
    const onAdopt = vi.fn()
    const onReview = vi.fn()
    const staleSession = {
      ...session,
      foundationInterview: {
        status: 'confirmed',
        briefLifecycle: {
          operation: { kind: 'idle' },
          view: {
            freshness: 'stale',
            phase: 'confirmed',
            candidateState: 'stale',
            adoptable: false,
            commentGate: { kind: 'clear', commentIds: [] },
            staleChanges: [{ component: 'messages' }],
          },
        },
      },
    } as unknown as Session

    render(
      <AdoptToBookBanner session={staleSession} onAdopt={onAdopt} onReview={onReview} />,
    )

    expect(screen.getByText('Foundation Brief 待复核')).toBeTruthy()
    expect(screen.getByText('已保留旧稿')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '转为新书' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '复核 Brief' }))
    expect(onReview).toHaveBeenCalledTimes(1)
  })

  it('blocks Adopt when invalid Foundation data was isolated for recovery', () => {
    render(
      <AdoptToBookBanner
        session={{
          ...session,
          foundationRecoveryError: 'Foundation 状态已隔离备份到 recovery.json',
        }}
        onAdopt={vi.fn()}
      />,
    )

    expect(screen.getByRole('alert').getAttribute('title'))
      .toBe('Foundation 状态已隔离备份到 recovery.json')
    expect(screen.getByText('Foundation 数据待恢复')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '转为新书' })).toBeNull()
  })

  it('blocks Adopt while a newer ready Brief candidate awaits confirmation', () => {
    const candidateSession = {
      ...session,
      foundationInterview: {
        briefLifecycle: {
          operation: { kind: 'idle' },
          view: {
            freshness: 'fresh',
            phase: 'candidate',
            candidateState: 'ready',
            adoptable: false,
            commentGate: { kind: 'clear', commentIds: [] },
            staleChanges: [],
          },
        },
      },
    } as unknown as Session

    render(<AdoptToBookBanner session={candidateSession} onAdopt={vi.fn()} />)

    expect(screen.getByText('新版 Foundation Brief 待确认')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '转为新书' })).toBeNull()
  })
})
