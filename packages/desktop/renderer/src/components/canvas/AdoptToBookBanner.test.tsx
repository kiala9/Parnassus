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

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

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

  it('offers verified restore and confirmed restart actions without exposing a backup path', () => {
    const onRecoverFoundation = vi.fn().mockResolvedValue(undefined)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const recoveryId = 'a'.repeat(64)
    render(
      <AdoptToBookBanner
        session={{
          ...session,
          foundationRecovery: {
            version: 1,
            reason: 'validation_failed',
            quarantinedAt: '2026-08-03T00:00:00.000Z',
            backupStatus: 'verified',
            recoveryId,
          },
          foundationRecoveryError: 'Foundation 状态已隔离',
        }}
        onAdopt={vi.fn()}
        onRecoverFoundation={onRecoverFoundation}
      />,
    )

    expect(screen.getByRole('alert').getAttribute('title')).toBeNull()
    expect(screen.getByText('Foundation 数据待恢复')).toBeTruthy()
    expect(screen.getByText('已保留可验证隔离备份')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '转为新书' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '尝试恢复' }))
    expect(onRecoverFoundation).toHaveBeenCalledWith({ kind: 'restore', recoveryId })

    fireEvent.click(screen.getByRole('button', { name: '以当前材料重新开始' }))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(onRecoverFoundation).toHaveBeenCalledTimes(1)
    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: '以当前材料重新开始' }))
    expect(onRecoverFoundation).toHaveBeenLastCalledWith({
      kind: 'restart',
      confirmed: true,
      expectedRecoveryId: recoveryId,
    })
  })

  it('keeps restart available when no verified backup can be restored', () => {
    render(
      <AdoptToBookBanner
        session={{
          ...session,
          foundationRecovery: {
            version: 1,
            reason: 'validation_failed',
            quarantinedAt: '2026-08-03T00:00:00.000Z',
            backupStatus: 'unavailable',
          },
          foundationRecoveryError: 'Foundation 状态已隔离',
        }}
        onAdopt={vi.fn()}
        onRecoverFoundation={vi.fn().mockResolvedValue(undefined)}
      />,
    )

    expect(screen.queryByRole('button', { name: '尝试恢复' })).toBeNull()
    expect(screen.getByRole('button', { name: '以当前材料重新开始' })).toBeTruthy()
    expect(screen.getByText('隔离备份不可用，可从当前材料重开')).toBeTruthy()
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
