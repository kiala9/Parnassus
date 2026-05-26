// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { LogsContext, type LogsContextValue } from '../../contexts/LogsContext'
import { LogsDivision } from './LogsDivision'

const empty: LogsContextValue = {
  lines: [],
  clear: () => {},
  exportText: () => '',
  copyToClipboard: async () => 0,
  saveToFile: async () => null,
}

describe('LogsDivision (regression under LogsProvider)', () => {
  it('renders empty state when no lines', () => {
    render(
      <LogsContext.Provider value={empty}>
        <LogsDivision />
      </LogsContext.Provider>,
    )
    expect(screen.getByText(/活动开始后/)).toBeInTheDocument()
  })

  it('renders lines when provider has buffer', () => {
    const populated: LogsContextValue = {
      ...empty,
      lines: [{ time: '14:00:00', level: 'info', text: 'hello', src: 'system' }],
    }
    render(
      <LogsContext.Provider value={populated}>
        <LogsDivision />
      </LogsContext.Provider>,
    )
    expect(screen.getByText('hello')).toBeInTheDocument()
  })
})
