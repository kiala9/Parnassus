// @vitest-environment jsdom
// AttemptActivityBar.test.tsx — TBO Ship 2 B5 board-surface activity bar.
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { AttemptActivityBar } from './AttemptActivityBar'

afterEach(cleanup)

describe('AttemptActivityBar', () => {
  it('renders the detailed editing copy with live counter', () => {
    render(
      <AttemptActivityBar
        activity={{ phase: 'editing', elapsedSec: 12, counters: { editsApplied: 3 } }}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('修订中 · 已应用 3 处编辑 · 12s')
  })

  it('renders the self-repair rewrite copy', () => {
    render(
      <AttemptActivityBar
        activity={{ phase: 'repairing', elapsedSec: 18, counters: { rewriteAttempt: 2 } }}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('字数不足自修 · 第 2 次重写中 · 18s')
  })

  it('renders the waiting fallback (B5 acceptance)', () => {
    render(
      <AttemptActivityBar activity={{ phase: 'waiting', elapsedSec: 73, counters: {} }} />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('等待模型响应 · 73s')
  })

  it('dead-control: hidden without activity and while streaming', () => {
    const { rerender } = render(<AttemptActivityBar activity={null} />)
    expect(screen.queryByRole('status')).toBeNull()
    rerender(
      <AttemptActivityBar activity={{ phase: 'streaming', elapsedSec: 3, counters: {} }} />,
    )
    expect(screen.queryByRole('status')).toBeNull()
  })
})
