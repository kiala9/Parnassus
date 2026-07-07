// @vitest-environment jsdom
// LiveTicker.test.tsx — LCD A4 cell-swap interaction (spec 2026-07-07).
// The LED screen has no floating overlays in the live state: it swaps
// messages. follow broken → the status cell itself becomes the 回到直播
// button; hovering the window flips the heartbeat face to the char tally.
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { LiveTicker } from './LiveTicker'

afterEach(cleanup)

const base = {
  label: '运行中',
  running: true,
  chapterLabel: '第 0021 章',
  activity: null,
  showBackToLive: false,
  onBackToLive: () => {},
}

describe('LiveTicker — cell swap (LCD A4)', () => {
  it('follow broken: the status cell becomes the 回到直播 button', () => {
    const onBackToLive = vi.fn()
    render(<LiveTicker {...base} showBackToLive onBackToLive={onBackToLive} />)
    const btn = screen.getByRole('button', { name: '回到直播' })
    fireEvent.click(btn)
    expect(onBackToLive).toHaveBeenCalledTimes(1)
    // the cell swapped — the plain status copy is gone
    expect(screen.queryByText('运行中')).toBeNull()
  })

  it('following: plain status cell, no button (dead-control)', () => {
    render(<LiveTicker {...base} />)
    expect(screen.queryByRole('button', { name: '回到直播' })).toBeNull()
    expect(screen.getByText('运行中')).toBeInTheDocument()
  })

  it('no overlay layer in the live state (tkr-ov retired)', () => {
    const { container } = render(<LiveTicker {...base} showBackToLive />)
    expect(container.querySelector('.tkr-ov')).toBeNull()
  })
})

describe('LiveTicker — hover face (LCD A4)', () => {
  it('thinking with chars: flip structure carries the 思考 tally face', () => {
    const { container } = render(
      <LiveTicker
        {...base}
        activity={{ phase: 'thinking', elapsedSec: 42, counters: { thinkingChars: 3200 } }}
      />,
    )
    const flip = container.querySelector('.tx-lcd-flip')
    expect(flip).not.toBeNull()
    expect(flip!.textContent).toContain('思考 3.2k 字')
  })

  it('thinking without chars (reasoning not exposed): no flip structure', () => {
    const { container } = render(
      <LiveTicker
        {...base}
        activity={{ phase: 'thinking', elapsedSec: 42, counters: {} }}
      />,
    )
    expect(container.querySelector('.tx-lcd-flip')).toBeNull()
    expect(container.textContent).toContain('思考中 · 42s')
  })

  it('streaming with chars: flip carries the 输出 tally face', () => {
    const { container } = render(
      <LiveTicker
        {...base}
        activity={{ phase: 'streaming', elapsedSec: 10, counters: { streamedChars: 5800 } }}
      />,
    )
    expect(container.querySelector('.tx-lcd-flip')!.textContent).toContain('输出 5.8k 字')
  })
})
