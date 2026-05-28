// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, renderHook, waitFor } from '@testing-library/react'
import { useContext } from 'react'
import { LogsContext, LogsProvider, formatLogsForExport } from './LogsContext'

interface LogHandlers {
  onLog?: ((line: any) => void) | undefined
  onMusesEvent?: ((event: any) => void) | undefined
}

function installMockWindow(): LogHandlers {
  const handlers: LogHandlers = {}
  ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  ;(globalThis.window as { muses?: unknown }).muses = {
    events: {
      onLog: (cb: (p: unknown) => void) => {
        handlers.onLog = cb
        return () => { handlers.onLog = undefined }
      },
      onMusesEvent: (cb: (p: unknown) => void) => {
        handlers.onMusesEvent = cb
        return () => { handlers.onMusesEvent = undefined }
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
      handlers.onLog?.({ kind: 'text', time: '14:00:00', level: 'info', text: 'hi', src: 'system' })
    })
    await waitFor(() => expect(result.current.lines).toHaveLength(1))
    const row = result.current.lines[0]!
    if (row.kind === 'text') expect(row.text).toBe('hi')
  })

  it('clear empties the buffer', async () => {
    const handlers = installMockWindow()
    const { result } = renderHook(() => useContext(LogsContext), {
      wrapper: ({ children }) => <LogsProvider>{children}</LogsProvider>,
    })
    await waitFor(() => expect(typeof handlers.onLog).toBe('function'))
    act(() => {
      handlers.onLog?.({ kind: 'text', time: '14:00:00', level: 'info', text: 'a', src: 's' })
      handlers.onLog?.({ kind: 'text', time: '14:00:01', level: 'info', text: 'b', src: 's' })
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
        handlers.onLog?.({ kind: 'text', time: '14:00:00', level: 'info', text: String(i), src: 's' })
      }
    })
    await waitFor(() => expect(result.current.lines).toHaveLength(200))
    const first = result.current.lines[0]!
    const last = result.current.lines[199]!
    if (first.kind === 'text') expect(first.text).toBe('50')
    if (last.kind === 'text') expect(last.text).toBe('249')
  })

  it('copyToClipboard writes formatted text and returns line count', async () => {
    const handlers = installMockWindow()
    const writeTextSpy = (globalThis.navigator.clipboard as any).writeText
    const { result } = renderHook(() => useContext(LogsContext), {
      wrapper: ({ children }) => <LogsProvider>{children}</LogsProvider>,
    })
    await waitFor(() => expect(typeof handlers.onLog).toBe('function'))
    act(() => {
      handlers.onLog?.({ kind: 'text', time: '14:00:00', level: 'info', text: 'a', src: 's' })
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
      { kind: 'text', time: '14:32:08', level: 'info', text: 'drafted plan', src: 'architect' },
      { kind: 'text', time: '14:31:55', level: 'warn', text: 'deprecated', src: 'pipeline' },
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
      { kind: 'text', time: '14:00:00', level: 'info', text: 'no src' },
    ])
    expect(out).toMatch(/14:00:00 +INFO +.* +no src/)
  })

  it('renders llm-call rows with agent / model / tokens / cost columns (P5-4 T5)', () => {
    const out = formatLogsForExport([
      {
        kind: 'llm-call',
        time: '14:32:21',
        agent: 'writer',
        model: 'openai::gpt-5-mini',
        tokens: { prompt: 138, completion: 421 },
        cost: 0.0023,
        durationMs: 1234,
      },
    ])
    expect(out).toMatch(/14:32:21 +LLM +writer +openai::gpt-5-mini +138↑\/421↓ +\$0\.0023/)
  })

  it('llm-call with missing cost renders em-dash (P5-4 T5)', () => {
    const out = formatLogsForExport([
      {
        kind: 'llm-call',
        time: '14:32:21',
        agent: 'writer',
        model: 'openai::gpt-5-mini',
        durationMs: 1234,
      },
    ])
    expect(out).toMatch(/—/)
  })
})

describe('LogsContext llm-call subscription (P5-4 T5)', () => {
  it('materializes llm.call MusesEvents as kind: llm-call rows', async () => {
    const handlers = installMockWindow()
    const { result } = renderHook(() => useContext(LogsContext), {
      wrapper: ({ children }) => <LogsProvider>{children}</LogsProvider>,
    })
    await waitFor(() => expect(typeof handlers.onMusesEvent).toBe('function'))
    act(() => {
      handlers.onMusesEvent?.({
        type: 'llm.call',
        eventId: 'evt-1',
        timestamp: '2026-05-28T14:32:21.000Z',
        bookId: 'book-1',
        agent: 'writer',
        stage: 'writing',
        route: { matched: true, matchedIndex: 0, provider: 'openai', model: 'gpt-5-mini', temperature: 0.7 },
        promptHash: 'h',
        tokens: { prompt: 138, completion: 421 },
        cost: 0.0023,
        durationMs: 1234,
        status: 'success',
      })
    })
    await waitFor(() => expect(result.current.lines).toHaveLength(1))
    const row = result.current.lines[0]!
    expect(row.kind).toBe('llm-call')
    if (row.kind === 'llm-call') {
      expect(row.agent).toBe('writer')
      expect(row.model).toBe('openai::gpt-5-mini')
      expect(row.cost).toBe(0.0023)
      expect(row.tokens).toEqual({ prompt: 138, completion: 421 })
    }
  })

  it('materializes llm.call status, stopReason, and errorMessage onto rows', async () => {
    const handlers = installMockWindow()
    const { result } = renderHook(() => useContext(LogsContext), {
      wrapper: ({ children }) => <LogsProvider>{children}</LogsProvider>,
    })
    await waitFor(() => expect(typeof handlers.onMusesEvent).toBe('function'))
    act(() => {
      handlers.onMusesEvent?.({
        type: 'llm.call',
        eventId: 'evt-degraded',
        timestamp: '2026-05-28T14:32:21.000Z',
        bookId: 'book-1',
        agent: 'writer',
        stage: 'writing',
        route: { matched: true, matchedIndex: 0, provider: 'openai', model: 'gpt-5-mini', temperature: 0.7 },
        promptHash: 'h',
        durationMs: 1234,
        status: 'failed',
        stopReason: 'length',
        errorMessage: 'context limit reached',
      })
    })
    await waitFor(() => expect(result.current.lines).toHaveLength(1))
    const row = result.current.lines[0]!
    expect(row).toMatchObject({
      kind: 'llm-call',
      status: 'failed',
      stopReason: 'length',
      errorMessage: 'context limit reached',
    })
  })

  it('materializes degradation MusesEvents as warn text rows with source and reason', async () => {
    const handlers = installMockWindow()
    const { result } = renderHook(() => useContext(LogsContext), {
      wrapper: ({ children }) => <LogsProvider>{children}</LogsProvider>,
    })
    await waitFor(() => expect(typeof handlers.onMusesEvent).toBe('function'))
    act(() => {
      handlers.onMusesEvent?.({
        type: 'degradation',
        eventId: 'deg-1',
        timestamp: '2026-05-28T14:32:21.000Z',
        bookId: 'book-1',
        source: 'pi-runner.missingFinishReasonRecovery',
        reason: 'Stream ended without finish_reason',
        attemptedAction: 'stream',
        fallbackAction: 'use accumulated text',
      })
    })
    await waitFor(() => expect(result.current.lines).toHaveLength(1))
    const row = result.current.lines[0]!
    expect(row).toMatchObject({
      kind: 'text',
      level: 'warn',
      src: 'pi-runner.missingFinishReasonRecovery',
    })
    if (row.kind === 'text') {
      expect(row.text).toContain('pi-runner.missingFinishReasonRecovery')
      expect(row.text).toContain('Stream ended without finish_reason')
    }
  })

  it('ignores non-llm.call MusesEvents (e.g. pipeline.transition)', async () => {
    const handlers = installMockWindow()
    const { result } = renderHook(() => useContext(LogsContext), {
      wrapper: ({ children }) => <LogsProvider>{children}</LogsProvider>,
    })
    await waitFor(() => expect(typeof handlers.onMusesEvent).toBe('function'))
    act(() => {
      handlers.onMusesEvent?.({
        type: 'pipeline.transition',
        eventId: 'pt-1',
        timestamp: '2026-05-28T14:32:00.000Z',
        bookId: 'book-1',
        from: 'idle',
        to: 'awaiting_plan',
        trigger: 'user-invoke',
      })
    })
    // Settle microtasks
    await new Promise((r) => setTimeout(r, 10))
    expect(result.current.lines).toHaveLength(0)
  })
})
