// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { BookBibleRunState } from '../../../hooks/use-bookbible-run'
import { ArchitectRunControl } from './ArchitectRunControl'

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

describe('ArchitectRunControl', () => {
  afterEach(() => {
    cleanup()
    delete (globalThis.window as { muses?: unknown }).muses
  })

  it('shows elapsed + quiet countdown in architect stage and aborts with exact runId', async () => {
    const abortMock = vi.fn(() => Promise.resolve())
    ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
    ;(globalThis.window as { muses?: unknown }).muses = {
      pipeline: { abort: abortMock },
    } as any

    render(<ArchitectRunControl state={runningState()} />)

    expect(
      screen.getByText((_, el) => el?.classList.contains('aw-run-elapsed') === true
        && el.textContent === '运行 1:05'),
    ).toBeTruthy()
    expect(
      screen.getByText((_, el) => el?.classList.contains('aw-run-quiet') === true
        && el.textContent === '静默 5:00'),
    ).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '中止' }))
    expect((screen.getByRole('button', { name: '中止中' }) as HTMLButtonElement).disabled).toBe(true)
    await waitFor(() => expect(abortMock).toHaveBeenCalledWith({ runId: 'run-bb-42' }))
  })

  it('hides quiet countdown in reviewer stage but keeps abort', () => {
    const abortMock = vi.fn(() => Promise.resolve())
    ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
    ;(globalThis.window as { muses?: unknown }).muses = {
      pipeline: { abort: abortMock },
    } as any

    render(
      <ArchitectRunControl
        state={runningState({ stage: 'reviewer', quietRemainingMs: 12_000 })}
      />,
    )

    expect(
      screen.getByText((_, el) => el?.classList.contains('aw-run-elapsed') === true
        && el.textContent === '运行 1:05'),
    ).toBeTruthy()
    expect(document.querySelector('.aw-run-quiet')).toBeNull()
    expect(screen.getByRole('button', { name: '中止' })).toBeTruthy()
  })

  it('shows 中止中… while abort is pending and recovers after rejection', async () => {
    let rejectAbort!: (error: Error) => void
    const abortMock = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectAbort = reject
        }),
    )
    ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
    ;(globalThis.window as { muses?: unknown }).muses = {
      pipeline: { abort: abortMock },
    } as any

    render(<ArchitectRunControl state={runningState()} />)
    fireEvent.click(screen.getByRole('button', { name: '中止' }))

    const pending = screen.getByRole('button', { name: '中止中' }) as HTMLButtonElement
    expect(pending.disabled).toBe(true)
    expect(abortMock).toHaveBeenCalledWith({ runId: 'run-bb-42' })

    rejectAbort(new Error('abort failed'))
    await waitFor(() => {
      const restored = screen.getByRole('button', { name: '中止' }) as HTMLButtonElement
      expect(restored.disabled).toBe(false)
    })
  })
})
