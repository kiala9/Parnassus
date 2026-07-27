// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  ARCHITECT_OUTPUT_IDLE_MS,
  type BookBibleRunState,
} from '../../../hooks/use-bookbible-run'
import { ArchitectRunControl } from './ArchitectRunControl'

const RING_CIRCUMFERENCE = 2 * Math.PI * 8

const p1Css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../../styles/p1-additions.css'),
  'utf8',
)

function runningState(overrides: Partial<BookBibleRunState> = {}): BookBibleRunState {
  return {
    kind: 'bookbible-bootstrap',
    status: 'running',
    runId: 'run-bb-42',
    startedAt: 1_000_000,
    lastOutputAt: 1_000_000,
    durationMs: 65_000,
    quietRemainingMs: 300_000,
    bookId: 'bk1',
    draftIndex: null,
    stage: 'architect',
    logTail: [],
    error: null,
    ...overrides,
  }
}

function installAbortMock(impl?: () => Promise<void>) {
  const abortMock = vi.fn(impl ?? (() => Promise.resolve()))
  ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  ;(globalThis.window as { muses?: unknown }).muses = {
    pipeline: { abort: abortMock },
  } as any
  return abortMock
}

describe('ArchitectRunControl', () => {
  afterEach(() => {
    cleanup()
    delete (globalThis.window as { muses?: unknown }).muses
  })

  it('renders nothing unless the run is running', () => {
    const { container } = render(
      <ArchitectRunControl state={runningState({ status: 'completed' })} />,
    )
    expect(container.querySelector('.aw-run-control')).toBeNull()
  })

  it('groups the live spinner and elapsed seconds inside one activity capsule', () => {
    const { container } = render(
      <ArchitectRunControl state={runningState({ durationMs: 123_400 })} />,
    )

    const spinner = container.querySelector('.aw-run-spinner')
    expect(spinner).not.toBeNull()
    expect(spinner).toHaveClass('aw-spinner', 'aw-spinner-chip')

    const elapsed = container.querySelector('.aw-run-elapsed')
    expect(elapsed).toHaveTextContent('123s')
    expect(elapsed).toHaveAttribute('aria-label', '已运行 123 秒')
    expect(elapsed?.closest('.aw-run-live')).not.toBeNull()
    expect(elapsed?.closest('.aw-run-live')).toHaveAttribute(
      'aria-label',
      '任务运行中，已运行 123 秒',
    )
  })

  it('renders the quiet countdown as a radial ring synced to quietRemainingMs', () => {
    const { container } = render(
      <ArchitectRunControl state={runningState({ quietRemainingMs: 123_456 })} />,
    )

    const timer = screen.getByRole('timer', {
      name: '静默超时剩余 124 秒，收到输出后重置',
    })
    expect(timer.querySelector('.aw-run-quiet-num')).toHaveTextContent('124')

    const progress = container.querySelector('.aw-run-quiet-progress')
    expect(progress).not.toBeNull()
    const expectedFraction = 123_456 / ARCHITECT_OUTPUT_IDLE_MS
    expect(parseFloat(progress!.getAttribute('stroke-dashoffset') ?? '')).toBeCloseTo(
      RING_CIRCUMFERENCE * (1 - expectedFraction),
      5,
    )
    expect(parseFloat(progress!.getAttribute('stroke-dasharray') ?? '')).toBeCloseTo(
      RING_CIRCUMFERENCE,
      5,
    )
  })

  it('re-syncs the ring as quietRemainingMs counts down', () => {
    const { container, rerender } = render(
      <ArchitectRunControl state={runningState({ quietRemainingMs: 300_000 })} />,
    )
    expect(container.querySelector('.aw-run-quiet-num')).toHaveTextContent('300')

    rerender(<ArchitectRunControl state={runningState({ quietRemainingMs: 60_000 })} />)

    expect(
      screen.getByRole('timer', { name: '静默超时剩余 60 秒，收到输出后重置' }),
    ).toBeInTheDocument()
    expect(container.querySelector('.aw-run-quiet-num')).toHaveTextContent('60')
    const progress = container.querySelector('.aw-run-quiet-progress')!
    expect(parseFloat(progress.getAttribute('stroke-dashoffset') ?? '')).toBeCloseTo(
      RING_CIRCUMFERENCE * (1 - 60_000 / ARCHITECT_OUTPUT_IDLE_MS),
      5,
    )
  })

  it('hides the quiet ring outside the architect stage but keeps spinner + elapsed', () => {
    const { container } = render(
      <ArchitectRunControl
        state={runningState({ stage: 'reviewer', quietRemainingMs: 12_000 })}
      />,
    )

    expect(container.querySelector('.aw-run-quiet')).toBeNull()
    expect(container.querySelector('.aw-run-spinner')).not.toBeNull()
    expect(container.querySelector('.aw-run-elapsed')).toHaveTextContent('65s')
  })

  it('keeps progressive-disclosure abort markup inside the activity capsule', () => {
    installAbortMock()
    const { container } = render(<ArchitectRunControl state={runningState()} />)

    const button = screen.getByRole('button', { name: '取消生成' })
    expect(button.querySelector('svg.aw-run-abort-x')).not.toBeNull()
    expect(button.querySelector('.aw-run-abort-text')).toHaveTextContent('取消')
    expect(button.closest('.aw-run-live')).not.toBeNull()
    expect(container.querySelector('.aw-run-control > .aw-run-elapsed')).toBeNull()
  })

  it('aborts with the exact runId and shows 取消中… while in flight', async () => {
    let resolveAbort!: () => void
    const abortMock = installAbortMock(
      () => new Promise<void>((resolve) => { resolveAbort = resolve }),
    )
    render(<ArchitectRunControl state={runningState()} />)

    fireEvent.click(screen.getByRole('button', { name: '取消生成' }))

    const pending = screen.getByRole('button', { name: '正在取消生成' }) as HTMLButtonElement
    expect(pending.disabled).toBe(true)
    expect(pending).toHaveTextContent('取消中…')
    expect(abortMock).toHaveBeenCalledWith({ runId: 'run-bb-42' })

    resolveAbort()
    await waitFor(() => {
      const restored = screen.getByRole('button', { name: '取消生成' }) as HTMLButtonElement
      expect(restored.disabled).toBe(false)
    })
  })

  it('recovers the abort button after a rejection', async () => {
    let rejectAbort!: (error: Error) => void
    const abortMock = installAbortMock(
      () => new Promise<void>((_resolve, reject) => { rejectAbort = reject }),
    )
    render(<ArchitectRunControl state={runningState()} />)

    fireEvent.click(screen.getByRole('button', { name: '取消生成' }))
    expect(
      (screen.getByRole('button', { name: '正在取消生成' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    expect(abortMock).toHaveBeenCalledWith({ runId: 'run-bb-42' })

    rejectAbort(new Error('abort failed'))
    await waitFor(() => {
      const restored = screen.getByRole('button', { name: '取消生成' }) as HTMLButtonElement
      expect(restored.disabled).toBe(false)
    })
  })

  it('CSS contract: integrated hover/focus reveal, X→取消 swap, touch fallback, and reduced-motion fallbacks', () => {
    // Group hover and keyboard focus both reveal the abort control.
    expect(p1Css).toMatch(/\.aw-run-live:hover\s+\.aw-run-abort/)
    expect(p1Css).toMatch(/\.aw-run-live:focus-within\s+\.aw-run-abort/)
    // Hovering/focusing the X swaps in the 取消 text.
    expect(p1Css).toMatch(/\.aw-run-abort:hover\s+\.aw-run-abort-x/)
    expect(p1Css).toMatch(/\.aw-run-abort:hover\s+\.aw-run-abort-text/)
    // The expanding track has one deterministic width. The label itself is
    // never separately max-clipped, which previously exposed only part of it.
    expect(p1Css).toMatch(/\.aw-run-abort\{[^}]*inline-size:\s*0/)
    expect(p1Css).toMatch(
      /\.aw-run-abort:hover,[\s\S]*?\{[^}]*inline-size:\s*64px/,
    )
    expect(p1Css).not.toMatch(
      /\.aw-run-abort\s+\.aw-run-abort-text\{[^}]*max-inline-size/,
    )
    // The in-flight disabled button stays expanded with its text label.
    expect(p1Css).toMatch(/\.aw-run-live\[data-aborting="true"\]\s+\.aw-run-abort-text/)
    // Coarse pointers do not depend on hover to discover a destructive action.
    expect(p1Css).toMatch(/@media\s*\(hover:none\),\(pointer:coarse\)/)
    // Reduced motion: static spinner, no disclosure transition, no ring tween.
    expect(p1Css).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.aw-run-spinner\s*\{animation:\s*none\}/,
    )
    expect(p1Css).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.aw-run-live,[^}]*\.aw-run-abort[^}]*\{transition:\s*none\}/,
    )
    expect(p1Css).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.aw-run-quiet-progress\s*\{transition:\s*none\}/,
    )
  })
})

describe('ArchitectRunControl cluster layout', () => {
  it('lays out one compact cluster: activity capsule, then quiet countdown ring', () => {
    const { container } = render(
      <ArchitectRunControl state={runningState()} />,
    )
    const cluster = container.querySelector('.aw-run-control')
    expect(cluster).not.toBeNull()
    expect(Array.from(cluster!.children).map((el) => (el as HTMLElement).className)).toEqual([
      expect.stringContaining('aw-run-live'),
      expect.stringContaining('aw-run-quiet'),
    ])
  })

  it('CSS contract: activity capsule matches the viewer status pill', () => {
    expect(p1Css).toMatch(/\.aw-run-control\{[^}]*display:\s*inline-flex[^}]*gap:\s*10px/)
    expect(p1Css).toMatch(
      /\.aw-run-live\{[^}]*gap:\s*5px[^}]*padding:\s*3px 7px[^}]*border:\s*1px solid var\(--border-default\)[^}]*border-radius:\s*var\(--r-pill\)[^}]*background:\s*var\(--surface-hover\)[^}]*font:\s*600 8px\/1 var\(--font-mono\)/,
    )
    expect(p1Css).toMatch(
      /\.aw-viewer-status-chip\{[^}]*gap:\s*5px[^}]*padding:\s*3px 7px[^}]*border:\s*1px solid[^}]*border-radius:\s*var\(--r-pill\)[^}]*font:\s*600 8px\/1 var\(--font-mono\)/,
    )
    expect(p1Css).toMatch(/\.aw-run-elapsed\{[^}]*font-variant-numeric:\s*tabular-nums/)
    expect(p1Css).toMatch(/\.aw-run-quiet\{[^}]*width:\s*28px[^}]*height:\s*28px/)
  })
})
