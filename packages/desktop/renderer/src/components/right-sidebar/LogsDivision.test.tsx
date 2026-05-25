// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, cleanup } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { LogsDivision } from './LogsDivision'
import type { LogLine } from '../../../../shared/ipc-contract'

let subs: Array<(line: LogLine) => void>

beforeEach(() => {
  subs = []
  ;(window as unknown as {
    muses: { events: { onLog: (cb: (l: LogLine) => void) => () => void } }
  }).muses = {
    events: {
      onLog: (cb) => {
        subs.push(cb)
        return () => {
          subs = subs.filter((s) => s !== cb)
        }
      },
    },
  }
})

afterEach(() => {
  cleanup()
  delete (window as unknown as { muses?: unknown }).muses
})

describe('LogsDivision', () => {
  it('shows empty hint when no lines', () => {
    render(<LogsDivision />)
    expect(
      screen.getByText(/活动开始后日志会在这里出现/),
    ).toBeInTheDocument()
  })

  it('appends event:log lines and hides hint', () => {
    render(<LogsDivision />)
    act(() => {
      for (const s of subs) {
        s({ time: '00:00:01', level: 'info', text: 'hello' })
      }
    })
    expect(screen.getByText('hello')).toBeInTheDocument()
    expect(
      screen.queryByText(/活动开始后日志会在这里出现/),
    ).not.toBeInTheDocument()
  })
})
