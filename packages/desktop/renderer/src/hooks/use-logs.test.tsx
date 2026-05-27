// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderHook } from '@testing-library/react'
import { LogsContext, type LogsContextValue } from '../contexts/LogsContext'
import { useLogs } from './use-logs'

describe('useLogs', () => {
  it('returns the LogsContext value', () => {
    const fake: LogsContextValue = {
      lines: [{ kind: 'text', time: '14:00:00', level: 'info', text: 'x' }],
      clear: () => {},
      exportText: () => 'mock',
      copyToClipboard: async () => 1,
      saveToFile: async () => '/tmp/x.txt',
    }
    const { result } = renderHook(() => useLogs(), {
      wrapper: ({ children }) => (
        <LogsContext.Provider value={fake}>{children}</LogsContext.Provider>
      ),
    })
    expect(result.current).toBe(fake)
    const first = result.current.lines[0]!
    if (first.kind === 'text') {
      expect(first.text).toBe('x')
    }
  })

  it('returns default empty value when no provider', () => {
    const { result } = renderHook(() => useLogs())
    expect(result.current.lines).toEqual([])
    expect(typeof result.current.clear).toBe('function')
  })
})
