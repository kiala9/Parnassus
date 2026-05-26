// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, renderHook, waitFor } from '@testing-library/react'
import { useContext } from 'react'
import { LogsContext, LogsProvider, formatLogsForExport } from './LogsContext'

interface LogHandlers { onLog?: ((line: any) => void) | undefined }

function installMockWindow(): LogHandlers {
  const handlers: LogHandlers = {}
  ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  ;(globalThis.window as { muses?: unknown }).muses = {
    events: {
      onLog: (cb: (p: unknown) => void) => {
        handlers.onLog = cb
        return () => { handlers.onLog = undefined }
      },
    },
    dialog: {
      saveTextFile: vi.fn(async () => ({ path: '/tmp/logs.txt' })),
    },
  }
  // Stub clipboard
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(async () => undefined) },
  })
  return handlers
}

afterEach(() => {
  delete (globalThis.window as { muses?: unknown }).muses
})

describe('LogsProvider + useContext(LogsContext)', () => {
  it('subscribes to onLog once and exposes lines via context', async () => {
    const handlers = installMockWindow()
    const { result } = renderHook(() => useContext(LogsContext), {
      wrapper: ({ children }) => <LogsProvider>{children}</LogsProvider>,
    })
    await waitFor(() => expect(typeof handlers.onLog).toBe('function'))
    act(() => {
      handlers.onLog?.({ time: '14:00:00', level: 'info', text: 'hi', src: 'system' })
    })
    await waitFor(() => expect(result.current.lines).toHaveLength(1))
    expect(result.current.lines[0]!.text).toBe('hi')
  })

  it('clear empties the buffer', async () => {
    const handlers = installMockWindow()
    const { result } = renderHook(() => useContext(LogsContext), {
      wrapper: ({ children }) => <LogsProvider>{children}</LogsProvider>,
    })
    await waitFor(() => expect(typeof handlers.onLog).toBe('function'))
    act(() => {
      handlers.onLog?.({ time: '14:00:00', level: 'info', text: 'a', src: 's' })
      handlers.onLog?.({ time: '14:00:01', level: 'info', text: 'b', src: 's' })
    })
    await waitFor(() => expect(result.current.lines).toHaveLength(2))
    act(() => { result.current.clear() })
    expect(result.current.lines).toHaveLength(0)
  })

  it('FIFO caps at 200 lines', async () => {
    const handlers = installMockWindow()
    const { result } = renderHook(() => useContext(LogsContext), {
      wrapper: ({ children }) => <LogsProvider>{children}</LogsProvider>,
    })
    await waitFor(() => expect(typeof handlers.onLog).toBe('function'))
    act(() => {
      for (let i = 0; i < 250; i++) {
        handlers.onLog?.({ time: '14:00:00', level: 'info', text: String(i), src: 's' })
      }
    })
    await waitFor(() => expect(result.current.lines).toHaveLength(200))
    expect(result.current.lines[0]!.text).toBe('50')
    expect(result.current.lines[199]!.text).toBe('249')
  })

  it('copyToClipboard writes formatted text and returns line count', async () => {
    const handlers = installMockWindow()
    const writeTextSpy = (globalThis.navigator.clipboard as any).writeText
    const { result } = renderHook(() => useContext(LogsContext), {
      wrapper: ({ children }) => <LogsProvider>{children}</LogsProvider>,
    })
    await waitFor(() => expect(typeof handlers.onLog).toBe('function'))
    act(() => {
      handlers.onLog?.({ time: '14:00:00', level: 'info', text: 'a', src: 's' })
    })
    await waitFor(() => expect(result.current.lines).toHaveLength(1))
    const count = await result.current.copyToClipboard()
    expect(count).toBe(1)
    expect(writeTextSpy).toHaveBeenCalled()
    expect(writeTextSpy.mock.calls[0][0]).toContain('14:00:00')
  })

  it('saveToFile invokes IPC with default name pattern and returns path', async () => {
    const handlers = installMockWindow()
    const saveSpy = (window.muses as any).dialog.saveTextFile
    const { result } = renderHook(() => useContext(LogsContext), {
      wrapper: ({ children }) => <LogsProvider>{children}</LogsProvider>,
    })
    await waitFor(() => expect(typeof handlers.onLog).toBe('function'))
    const path = await result.current.saveToFile()
    expect(path).toBe('/tmp/logs.txt')
    expect(saveSpy).toHaveBeenCalled()
    expect(saveSpy.mock.calls[0][0].defaultName).toMatch(/^muses-logs-\d{4}-\d{2}-\d{2}/)
  })
})

describe('formatLogsForExport', () => {
  it('produces header + body with column alignment', () => {
    const out = formatLogsForExport([
      { time: '14:32:08', level: 'info', text: 'drafted plan', src: 'architect' },
      { time: '14:31:55', level: 'warn', text: 'deprecated', src: 'pipeline' },
    ])
    expect(out).toMatch(/^# Muses logs — exported /)
    expect(out).toContain('# 2 lines total')
    expect(out).toMatch(/14:32:08 +INFO +architect +drafted plan/)
    expect(out).toMatch(/14:31:55 +WARN +pipeline +deprecated/)
  })

  it('handles 0 lines with header-only output', () => {
    const out = formatLogsForExport([])
    expect(out).toContain('# 0 lines total')
    expect(out.split('\n').filter((l) => l && !l.startsWith('#'))).toEqual([])
  })

  it('handles missing src as empty column', () => {
    const out = formatLogsForExport([
      { time: '14:00:00', level: 'info', text: 'no src' },
    ])
    expect(out).toMatch(/14:00:00 +INFO +.* +no src/)
  })
})
