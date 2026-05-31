// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import { RunTheatre } from './RunTheatre.js'
import type { RunView } from './run-view.js'

afterEach(cleanup)

const view: RunView = {
  runId: 'r1',
  chapter: 12,
  status: 'running',
  recordingComplete: true,
  stages: [
    {
      stage: 'planning',
      agent: 'planner',
      anchorId: 'stage-planning-0',
      textLines: ['纲要'],
      hasThinking: true,
      thinkingTokens: 100,
      inlineIssues: [],
      meta: {},
      running: false,
    },
    {
      stage: 'writing',
      agent: 'writer',
      anchorId: 'stage-writing-1',
      textLines: ['L1', 'L2'],
      hasThinking: false,
      thinkingTokens: 0,
      inlineIssues: [
        { issue: { id: 'i', severity: 'block', dimension: 'X', description: '冲突' }, line: 2 },
      ],
      meta: { model: 'm' },
      running: true,
    },
  ],
  totals: {
    model: 'm',
    tokens: { prompt: 1, completion: 2 },
    cost: 0.01,
    issues: { block: 1, warn: 0, info: 0 },
  },
  unplacedIssues: [],
}

describe('RunTheatre', () => {
  it('renders stages, prose lines, thinking chip, inline audit card', () => {
    render(<RunTheatre view={view} live />)
    expect(screen.getByText(/planner · planning/)).toBeInTheDocument()
    expect(screen.getByText('L1')).toBeInTheDocument()
    expect(screen.getByText('冲突')).toBeInTheDocument()
    expect(screen.getByText(/思考/)).toBeInTheDocument()
  })

  it('stage nav click scrolls to the stage anchor without rendering a right rail', () => {
    const scrollSpy = vi.fn()
    Element.prototype.scrollIntoView = scrollSpy
    render(<RunTheatre view={view} live />)
    expect(document.querySelector('.tx-rail')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /writer writing/ }))
    expect(scrollSpy).toHaveBeenCalled()
  })

  it('shows run metadata in a compact summary', () => {
    render(<RunTheatre view={view} live />)
    expect(screen.getByText('m')).toBeInTheDocument()
    expect(screen.getByText(/\$0\.01/)).toBeInTheDocument()
  })
})
