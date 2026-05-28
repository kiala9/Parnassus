// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { LogsContext, type LogsContextValue } from '../../contexts/LogsContext'
import { LogsDivision } from './LogsDivision'

const globalsCss = readFileSync(
  path.join(process.cwd(), 'renderer/src/styles/globals.css'),
  'utf-8',
)

afterEach(cleanup)

const empty: LogsContextValue = {
  lines: [],
  clear: () => {},
  exportText: () => '',
  copyToClipboard: async () => 0,
  saveToFile: async () => null,
}

function renderWith(lines: LogsContextValue['lines']) {
  return render(
    <LogsContext.Provider value={{ ...empty, lines }}>
      <LogsDivision />
    </LogsContext.Provider>,
  )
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

  it('renders text rows when provider has buffer', () => {
    renderWith([{ kind: 'text', time: '14:00:00', level: 'info', text: 'hello', src: 'system' }])
    expect(screen.getByText('hello')).toBeInTheDocument()
  })
})

describe('LogsDivision structured rendering (P5-4 T6)', () => {
  it('renders llm-call rows with agent / model / tokens / cost columns', () => {
    const { container } = renderWith([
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
    expect(screen.getByText('writer')).toBeInTheDocument()
    expect(screen.getByText('gpt-5-mini')).toBeInTheDocument()
    // Cell + footer both show $0.0023; ensure the row cell carries it.
    const costCell = container.querySelector('.rs-log-llm-row .rs-log-cost')
    expect(costCell?.textContent).toBe('$0.0023')
    // Token column shows ↑/↓ markers
    expect(screen.getByText(/138↑\/421↓/)).toBeInTheDocument()
  })

  it('renders footer aggregate from llm-call rows only (text rows excluded)', () => {
    const { container } = renderWith([
      {
        kind: 'llm-call',
        time: '14:32:21', agent: 'a', model: 'p::m',
        cost: 0.0023, durationMs: 1, tokens: { prompt: 1, completion: 1 },
      },
      { kind: 'text', time: '14:33:00', level: 'info', text: 'meta' },
      {
        kind: 'llm-call',
        time: '14:34:00', agent: 'b', model: 'p::m',
        cost: 0.0145, durationMs: 1,
      },
    ])
    // 0.0023 + 0.0145 = 0.0168 — footer cell carries the aggregate
    const footerCost = container.querySelector('.rs-log-footer .rs-log-footer-cost')
    expect(footerCost?.textContent).toBe('$0.0168')
    expect(container.querySelector('.rs-log-footer-label')?.textContent).toBe('总计')
  })

  it('cost undefined → em-dash; cost 0 → $0.0000', () => {
    const { container } = renderWith([
      { kind: 'llm-call', time: '14:32:00', agent: 'x', model: 'p::m', durationMs: 1 },
      { kind: 'llm-call', time: '14:33:00', agent: 'y', model: 'p::m', cost: 0, durationMs: 1 },
    ])
    const costCells = Array.from(container.querySelectorAll('.rs-log-llm-row .rs-log-cost'))
    expect(costCells.map((c) => c.textContent)).toEqual(['—', '$0.0000'])
  })

  it('renders degraded and failed llm-call status/reason compactly', () => {
    const { container } = renderWith([
      {
        kind: 'llm-call',
        time: '14:32:00',
        agent: 'writer',
        model: 'p::m',
        status: 'degraded',
        stopReason: 'length',
        durationMs: 1,
      },
      {
        kind: 'llm-call',
        time: '14:33:00',
        agent: 'reviser',
        model: 'p::m',
        status: 'failed',
        errorMessage: 'quota exhausted',
        durationMs: 1,
      },
    ])
    const statusCells = Array.from(container.querySelectorAll('.rs-log-status'))
    expect(statusCells.map((c) => c.textContent)).toEqual([
      'degraded · length',
      'failed · quota exhausted',
    ])
  })

  it('keeps llm-call CSS grid aligned with the status/reason cell', () => {
    const gridBlock = globalsCss.match(/\.rs-log-llm-row\{[\s\S]*?\n\}/)?.[0] ?? ''
    expect(gridBlock).toContain('/* status */')
    expect(gridBlock).toMatch(/grid-template-columns:[\s\S]*\/\* cost \*\/[\s\S]*\/\* status \*\//)
    const statusBlock = globalsCss.match(/\.rs-log-llm-row \.rs-log-status\{[\s\S]*?\}/)?.[0] ?? ''
    expect(statusBlock).toContain('min-width:0')
    expect(statusBlock).toContain('overflow:hidden')
    expect(statusBlock).toContain('text-overflow:ellipsis')
    expect(statusBlock).toContain('white-space:nowrap')
  })

  it('footer hidden when only text rows present (no priced llm-call rows)', () => {
    const { container } = renderWith([
      { kind: 'text', time: '14:00:00', level: 'info', text: 'a' },
      { kind: 'text', time: '14:00:01', level: 'warn', text: 'b' },
    ])
    expect(container.querySelector('.rs-log-footer')).toBeNull()
  })
})
