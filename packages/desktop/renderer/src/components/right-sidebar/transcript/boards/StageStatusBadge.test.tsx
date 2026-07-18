// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StageStatusBadge } from './StageStatusBadge'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-07-18T00:00:00.000Z'))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('StageStatusBadge', () => {
  it('maps thinking, waiting, and done to info, warn, and success', () => {
    const { rerender } = render(
      <StageStatusBadge running live activitySignal={1} />,
    )
    expect(screen.getByText('思考中')).toHaveClass('card-badge', 'card-badge--info')

    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(screen.getByText('等待输出…')).toHaveClass('card-badge', 'card-badge--warn')

    rerender(<StageStatusBadge running={false} live={false} activitySignal={1} />)
    expect(screen.getByText('已完成')).toHaveClass('card-badge', 'card-badge--success')
  })
})
