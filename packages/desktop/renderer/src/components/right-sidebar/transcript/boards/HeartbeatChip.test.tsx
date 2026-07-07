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

  // LCD A2: char tally moved to the hover face — the chip copy stays short.
  it('renders thinking without the char tail', () => {
    render(
      <HeartbeatChip
        activity={{ phase: 'thinking', elapsedSec: 42, counters: { thinkingChars: 1234 } }}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('思考中 · 42s')
    expect(screen.getByRole('status')).not.toHaveTextContent('字')
  })

  it('dead-control: nothing rendered without activity', () => {
    render(<HeartbeatChip activity={null} />)
    expect(screen.queryByRole('status')).toBeNull()
  })

  // LCD A2: streaming is a visible 输出中 state on the strip host.
  it('shows 输出中 with streamed chars while streaming', () => {
    render(
      <HeartbeatChip
        activity={{ phase: 'streaming', elapsedSec: 42, counters: { streamedChars: 1200 } }}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('输出中 · 42s · 1.2k 字')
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
