// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { LogsContext, type LogsContextValue } from '../../contexts/LogsContext'
import { SettingsLogsPage } from './SettingsLogsPage'

afterEach(() => {
  cleanup()
})

const makeContext = (lines: LogsContextValue['lines'], overrides: Partial<LogsContextValue> = {}): LogsContextValue => ({
  lines,
  clear: vi.fn(),
  exportText: vi.fn(() => ''),
  copyToClipboard: vi.fn(async () => lines.length),
  saveToFile: vi.fn(async () => '/tmp/x.txt'),
  ...overrides,
})

describe('SettingsLogsPage', () => {
  it('renders empty state when no lines', () => {
    render(
      <LogsContext.Provider value={makeContext([])}>
        <SettingsLogsPage />
      </LogsContext.Provider>,
    )
    expect(screen.getByText(/暂无日志/)).toBeInTheDocument()
  })

  it('renders rows with time / level / src / message', () => {
    const ctx = makeContext([
      { kind: 'text', time: '14:32:08', level: 'info', text: 'drafted plan', src: 'architect' },
    ])
    render(
      <LogsContext.Provider value={ctx}>
        <SettingsLogsPage />
      </LogsContext.Provider>,
    )
    expect(screen.getByText('14:32:08')).toBeInTheDocument()
    expect(screen.getByText('info')).toBeInTheDocument()
    expect(screen.getByText('architect')).toBeInTheDocument()
    expect(screen.getByText('drafted plan')).toBeInTheDocument()
  })

  it('filter segment narrows visible rows', () => {
    const ctx = makeContext([
      { kind: 'text', time: '14:32:08', level: 'info', text: 'a', src: 's' },
      { kind: 'text', time: '14:32:09', level: 'warn', text: 'b', src: 's' },
      { kind: 'text', time: '14:32:10', level: 'error', text: 'c', src: 's' },
    ])
    render(
      <LogsContext.Provider value={ctx}>
        <SettingsLogsPage />
      </LogsContext.Provider>,
    )
    fireEvent.click(screen.getByText('警告'))
    expect(screen.queryByText('a')).toBeNull()
    expect(screen.getByText('b')).toBeInTheDocument()
    expect(screen.queryByText('c')).toBeNull()
  })

  it('clear button calls context.clear', () => {
    const ctx = makeContext([
      { kind: 'text', time: '14:32:08', level: 'info', text: 'a', src: 's' },
    ])
    render(
      <LogsContext.Provider value={ctx}>
        <SettingsLogsPage />
      </LogsContext.Provider>,
    )
    fireEvent.click(screen.getByText('清空'))
    expect(ctx.clear).toHaveBeenCalled()
  })

  it('copy button calls context.copyToClipboard', () => {
    const ctx = makeContext([
      { kind: 'text', time: '14:32:08', level: 'info', text: 'a', src: 's' },
    ])
    render(
      <LogsContext.Provider value={ctx}>
        <SettingsLogsPage />
      </LogsContext.Provider>,
    )
    fireEvent.click(screen.getByText('复制'))
    expect(ctx.copyToClipboard).toHaveBeenCalled()
  })

  it('save button calls context.saveToFile', () => {
    const ctx = makeContext([
      { kind: 'text', time: '14:32:08', level: 'info', text: 'a', src: 's' },
    ])
    render(
      <LogsContext.Provider value={ctx}>
        <SettingsLogsPage />
      </LogsContext.Provider>,
    )
    fireEvent.click(screen.getByText('导出文件'))
    expect(ctx.saveToFile).toHaveBeenCalled()
  })

  it('shows filter-empty message when current filter excludes all rows', () => {
    const ctx = makeContext([
      { kind: 'text', time: '14:32:08', level: 'info', text: 'a', src: 's' },
    ])
    render(
      <LogsContext.Provider value={ctx}>
        <SettingsLogsPage />
      </LogsContext.Provider>,
    )
    fireEvent.click(screen.getByText('错误'))
    expect(screen.getByText(/没有匹配的日志/)).toBeInTheDocument()
  })
})
