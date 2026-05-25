// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useLogs } from './use-logs'
import type { LogLine } from '../../../shared/ipc-contract'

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
  delete (window as unknown as { muses?: unknown }).muses
})

describe('useLogs', () => {
  it('starts with empty lines (no mock seed)', () => {
    const { result } = renderHook(() => useLogs())
    expect(result.current.lines).toEqual([])
  })

  it('appends incoming event:log lines', () => {
    const { result } = renderHook(() => useLogs())
    act(() => {
      for (const s of subs) {
        s({ time: '00:00:01', level: 'info', text: 'hello' })
      }
    })
    expect(result.current.lines).toEqual([
      { time: '00:00:01', level: 'info', text: 'hello' },
    ])
  })

  it('caps at MAX_LINES (200) — drops oldest', () => {
    const { result } = renderHook(() => useLogs())
    act(() => {
      for (let i = 0; i < 205; i++) {
        for (const s of subs) {
          s({ time: '0', level: 'info', text: `line${i}` })
        }
      }
    })
    expect(result.current.lines).toHaveLength(200)
    expect(result.current.lines[0]!.text).toBe('line5')
    expect(result.current.lines[199]!.text).toBe('line204')
  })
})
