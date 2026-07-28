// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LiveRun } from '../../../../shared/ipc-contract'
import {
  deriveLiveRunNavStatus,
  LiveRunStatusBadge,
  LIVE_RUN_DONE_ACK_MS,
  LIVE_RUN_FAILED_WINDOW_MS,
  LIVE_RUN_STATUS_ROTATION_MS,
} from './LiveRunStatusBadge'

const NOW = 1_000_000

const run = (
  status: LiveRun['status'],
  overrides: Partial<LiveRun> = {},
): LiveRun => ({
  type: 'chapter-write',
  bookId: 'book-1',
  chapter: 1,
  id: `${status}-run`,
  status,
  startedAt: NOW - 30_000,
  ...overrides,
} as LiveRun)

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('deriveLiveRunNavStatus', () => {
  it('reports sync before the initial registry snapshot arrives', () => {
    expect(deriveLiveRunNavStatus([], true, NOW)).toMatchObject({
      states: [{ key: 'sync', label: 'SYNC' }],
      accessibleLabel: '正在同步智能体状态',
    })
  })

  it('builds an ordered cycle from all actionable collection states', () => {
    const summary = deriveLiveRunNavStatus([
      run('blocked', { id: 'paused' }),
      run('failed', { id: 'failed', endedAt: NOW - 1_000 }),
      run('running', { id: 'live' }),
    ], false, NOW)

    expect(summary.states.map(({ key, count }) => [key, count])).toEqual([
      ['live', 1],
      ['pause', 1],
      ['failed', 1],
    ])
    expect(summary.accessibleLabel).toBe(
      '智能体状态：1 个运行中，1 个暂停，1 个最近失败',
    )
  })

  it('shows a short done acknowledgement, then returns to idle', () => {
    const recentDone = run('done', { endedAt: NOW - LIVE_RUN_DONE_ACK_MS + 1 })
    const oldDone = run('done', { endedAt: NOW - LIVE_RUN_DONE_ACK_MS })

    expect(deriveLiveRunNavStatus([recentDone], false, NOW).states[0]?.key).toBe('done')
    expect(deriveLiveRunNavStatus([oldDone], false, NOW).states[0]?.key).toBe('idle')
  })

  it('keeps recent failures visible for the board result window only', () => {
    const recentFailed = run('failed', {
      endedAt: NOW - LIVE_RUN_FAILED_WINDOW_MS + 1,
    })
    const oldFailed = run('failed', {
      endedAt: NOW - LIVE_RUN_FAILED_WINDOW_MS,
    })

    expect(deriveLiveRunNavStatus([recentFailed], false, NOW).states[0]?.key).toBe('failed')
    expect(deriveLiveRunNavStatus([oldFailed], false, NOW).states[0]?.key).toBe('idle')
  })
})

describe('LiveRunStatusBadge', () => {
  it('rotates between live and pause without changing its accessible summary', () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)

    const { container } = render(
      <LiveRunStatusBadge
        loading={false}
        runs={[
          run('running', { id: 'live' }),
          run('blocked', { id: 'paused' }),
        ]}
      />,
    )

    const badge = container.querySelector('.settings-run-status')
    expect(badge).toHaveAttribute('data-status', 'live')
    expect(badge).toHaveAttribute('aria-label', '智能体状态：1 个运行中，1 个暂停')

    act(() => {
      vi.advanceTimersByTime(LIVE_RUN_STATUS_ROTATION_MS)
    })

    expect(badge).toHaveAttribute('data-status', 'pause')
    expect(badge).toHaveAttribute('aria-label', '智能体状态：1 个运行中，1 个暂停')
  })
})
