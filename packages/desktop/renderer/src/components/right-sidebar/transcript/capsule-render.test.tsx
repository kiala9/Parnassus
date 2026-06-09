// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { RunProseFlow } from './RunProseFlow'
import type { RunView, StageView } from './run-view'

afterEach(() => cleanup())

function stage(over: Partial<StageView> = {}): StageView {
  return {
    stage: 'auditing',
    agent: 'auditor-consistency',
    anchorId: 'stage-auditing-0',
    textLines: [],
    hasThinking: true,
    thinkingTokens: 1200,
    inlineIssues: [],
    meta: {},
    running: true,
    ...over,
  }
}

function view(stages: StageView[]): RunView {
  return {
    runId: 'r1',
    chapter: 21,
    status: 'running',
    recordingComplete: false,
    stages,
    totals: { issues: { block: 0, warn: 0, info: 0 } },
    unplacedIssues: [],
  }
}

describe('transcript capsule streaming feedback', () => {
  it('marks the thinking chip as thinking while a live tail stage streams reasoning with no text', () => {
    const { container } = render(<RunProseFlow view={view([stage()])} live />)
    const chip = container.querySelector('.tx-think-chip')!
    expect(chip).toBeInTheDocument()
    expect(chip.className).toMatch(/is-thinking/)
    expect(screen.queryByText(/输出中/)).not.toBeInTheDocument()
    expect(screen.queryByText(/已完成/)).not.toBeInTheDocument()
  })

  it('appends 输出中 once the live tail stage starts streaming text', () => {
    const { container } = render(
      <RunProseFlow view={view([stage({ textLines: ['正文第一行'] })])} live />,
    )
    expect(container.querySelector('.tx-chip-status')).toBeInTheDocument()
    expect(screen.getByText(/输出中/)).toBeInTheDocument()
  })

  it('shows 已完成 when the auditing stage has settled (audit report landed)', () => {
    const settled = stage({
      audit: { issues: [], overallScore: 95 } as unknown as NonNullable<StageView['audit']>,
    })
    render(<RunProseFlow view={view([settled])} live />)
    expect(screen.getByText(/已完成/)).toBeInTheDocument()
    expect(screen.queryByText(/输出中/)).not.toBeInTheDocument()
  })

  it('shows 已完成 on a live tail reasoning stage once it has exited (continuity returned)', () => {
    // The continuity sidecar stays the last stage at the gate; when its review
    // lands, use-run-events synthesizes a stage-exit → running:false → 已完成.
    const returned = stage({ thinkingTokens: 5325, running: false })
    render(<RunProseFlow view={view([returned])} live />)
    expect(screen.getByText(/已完成/)).toBeInTheDocument()
    expect(screen.queryByText(/输出中/)).not.toBeInTheDocument()
  })

  it('shows 已完成 in replay (not live)', () => {
    render(<RunProseFlow view={view([stage({ textLines: ['正文'] })])} live={false} />)
    expect(screen.getByText(/已完成/)).toBeInTheDocument()
  })

  it('shows 输出中 for a non-thinking content stage streaming text (extractor/reconciler)', () => {
    const ext = stage({
      stage: 'extracting',
      agent: 'extractor',
      anchorId: 'stage-extracting-0',
      hasThinking: false,
      thinkingTokens: 0,
      textLines: ['{ "partial": '],
    })
    render(<RunProseFlow view={view([ext])} live />)
    expect(screen.getByText(/输出中/)).toBeInTheDocument()
    // no 思考 chip text — this stage emitted no reasoning
    expect(screen.queryByText(/思考/)).not.toBeInTheDocument()
  })

  it('shows 已完成 on a finished non-thinking stage once a later stage takes over', () => {
    const ext = stage({
      stage: 'extracting',
      agent: 'extractor',
      anchorId: 'stage-extracting-0',
      hasThinking: false,
      thinkingTokens: 0,
      textLines: ['{ "done": true }'],
    })
    const rec = stage({
      stage: 'reconciling',
      agent: 'reconciler',
      anchorId: 'stage-reconciling-1',
      hasThinking: false,
      thinkingTokens: 0,
      textLines: ['proposal…'],
    })
    render(<RunProseFlow view={view([ext, rec])} live />)
    // extractor (no longer tail) → 已完成; reconciler (tail, streaming) → 输出中
    expect(screen.getByText(/已完成/)).toBeInTheDocument()
    expect(screen.getByText(/输出中/)).toBeInTheDocument()
  })
})
