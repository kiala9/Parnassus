// @vitest-environment jsdom
// HeartbeatChip.test.tsx — TBO Ship 2 B5 console-surface heartbeat.
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { HeartbeatChip } from './HeartbeatChip'

afterEach(cleanup)

describe('HeartbeatChip', () => {
  it('renders the waiting fallback copy (B5 acceptance)', () => {
    render(
      <HeartbeatChip activity={{ phase: 'waiting', elapsedSec: 73, counters: {} }} />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('等待模型响应 · 73s')
  })

  it('renders thinking with char counter', () => {
    render(
      <HeartbeatChip
        activity={{ phase: 'thinking', elapsedSec: 42, counters: { thinkingChars: 1234 } }}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('思考中 · 42s · 1.2k 字')
  })

  it('dead-control: nothing rendered without activity', () => {
    render(<HeartbeatChip activity={null} />)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('hides while streaming (visible output is its own feedback)', () => {
    render(
      <HeartbeatChip activity={{ phase: 'streaming', elapsedSec: 5, counters: {} }} />,
    )
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('yields to LlmHealthChip while retrying (retry counters present)', () => {
    render(
      <HeartbeatChip
        activity={{
          phase: 'thinking',
          elapsedSec: 30,
          counters: { retryAttempt: 2, retryMax: 4 },
        }}
      />,
    )
    expect(screen.queryByRole('status')).toBeNull()
  })
})
