// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, renderHook, screen } from '@testing-library/react'
import type { LlmHealthEvent } from '@muses/writing-contracts'
import {
  llmHealthStatusLabel,
  shortLlmHealthReason,
  useLlmHealth,
  useRetryCountdown,
} from './use-llm-health'
import { LlmHealthChip } from '../components/right-sidebar/transcript/boards/LlmHealthChip'

type MusesEventHandler = (event: LlmHealthEvent | { type: string }) => void

function installMusesEventMock() {
  let handler: MusesEventHandler | undefined
  ;(globalThis.window as { muses?: unknown }).muses = {
    events: {
      onMusesEvent: (cb: MusesEventHandler) => {
        handler = cb
        return () => {
          handler = undefined
        }
      },
    },
  }
  return { emit: (event: LlmHealthEvent | { type: string }) => handler?.(event) }
}

function healthEvent(overrides: Partial<LlmHealthEvent> = {}): LlmHealthEvent {
  return {
    type: 'llm.health',
    eventId: 'llmh-1',
    timestamp: '2026-07-03T12:00:00.000Z',
    bookId: 'book-1',
    agent: 'planner',
    stage: 'planning',
    provider: 'ocg',
    model: 'glm-5.2',
    state: 'connecting',
    attempt: 1,
    maxAttempts: 5,
    ...overrides,
  }
}

afterEach(() => {
  delete (globalThis.window as { muses?: unknown }).muses
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useLlmHealth', () => {
  it('folds llm.health events into latest + byAgent for the given book', () => {
    const { emit } = installMusesEventMock()
    const { result } = renderHook(() => useLlmHealth('book-1'))

    act(() => {
      emit(healthEvent({ agent: 'planner', state: 'connecting' }))
      emit(healthEvent({ agent: 'writer', state: 'streaming', eventId: 'llmh-2' }))
    })

    expect(result.current.latest?.agent).toBe('writer')
    expect(result.current.byAgent['planner']?.state).toBe('connecting')
    expect(result.current.byAgent['writer']?.state).toBe('streaming')
  })

  it('drops events for other books (SP-K T8 filter) and non-health events', () => {
    const { emit } = installMusesEventMock()
    const { result } = renderHook(() => useLlmHealth('book-1'))

    act(() => {
      emit(healthEvent({ bookId: 'book-OTHER' }))
      emit({ type: 'llm.call' })
    })

    expect(result.current.latest).toBeNull()
    expect(result.current.byAgent).toEqual({})
  })

  it('resets the fold when bookId changes', () => {
    const { emit } = installMusesEventMock()
    const { result, rerender } = renderHook(
      ({ bookId }: { bookId: string }) => useLlmHealth(bookId),
      { initialProps: { bookId: 'book-1' } },
    )
    act(() => {
      emit(healthEvent())
    })
    expect(result.current.latest).not.toBeNull()

    rerender({ bookId: 'book-2' })
    expect(result.current.latest).toBeNull()
  })
})

describe('useRetryCountdown', () => {
  it('counts down from nextRetryMs anchored at the event timestamp', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-03T12:00:00.000Z'))
    const event = healthEvent({ state: 'retrying', nextRetryMs: 4_000 })
    const { result } = renderHook(() => useRetryCountdown(event))
    expect(result.current).toBe(4)
    act(() => {
      vi.advanceTimersByTime(2_000)
    })
    expect(result.current).toBe(2)
  })

  it('is null for non-retrying events', () => {
    const { result } = renderHook(() =>
      useRetryCountdown(healthEvent({ state: 'streaming' })),
    )
    expect(result.current).toBeNull()
  })
})

describe('copy strings (plan T5 ratified)', () => {
  it('retrying → 重试中 {n}s ({attempt}/{max}) · {reason}', () => {
    const event = healthEvent({
      state: 'retrying',
      attempt: 2,
      maxAttempts: 5,
      classification: 'transient',
      reason: 'HTTP 429 too many requests',
      nextRetryMs: 4_000,
    })
    expect(llmHealthStatusLabel(event, 4)).toBe('重试中 4s (2/5) · 429')
  })

  it('TTFB timeout → 等待响应超时，重试 {attempt}/{max}', () => {
    const event = healthEvent({
      state: 'retrying',
      attempt: 2,
      maxAttempts: 5,
      classification: 'transient',
      reason: 'llm request watch deadline exceeded: ttfb',
      nextRetryMs: 2_000,
    })
    expect(llmHealthStatusLabel(event, 2)).toBe('等待响应超时，重试 2/5')
  })

  it('failed → 请求失败 · {reason}', () => {
    const event = healthEvent({
      state: 'failed',
      classification: 'permanent',
      reason: 'HTTP 400 invalid request',
    })
    expect(llmHealthStatusLabel(event, null)).toBe('请求失败 · 400')
  })

  it('short reasons map timeouts and classifications', () => {
    expect(
      shortLlmHealthReason(
        healthEvent({ reason: 'llm request watch deadline exceeded: hard-cap' }),
      ),
    ).toBe('超时')
    expect(
      shortLlmHealthReason(healthEvent({ classification: 'auth', reason: 'nope' })),
    ).toBe('鉴权失败')
  })
})

describe('LlmHealthChip (console surface)', () => {
  it('renders nothing unless the latest state is retrying (dead-control rule)', () => {
    const { emit } = installMusesEventMock()
    const { container } = render(<LlmHealthChip bookId="book-1" />)
    expect(container.firstChild).toBeNull()

    act(() => {
      emit(healthEvent({ state: 'streaming' }))
    })
    expect(container.firstChild).toBeNull()
  })

  it('shows agent + retry copy while retrying, clears on ok', () => {
    const { emit } = installMusesEventMock()
    const { container } = render(<LlmHealthChip bookId="book-1" />)

    act(() => {
      emit(
        healthEvent({
          state: 'retrying',
          attempt: 2,
          maxAttempts: 5,
          classification: 'transient',
          reason: 'HTTP 429',
          nextRetryMs: 4_000,
        }),
      )
    })
    expect(screen.getByRole('status').textContent).toContain('planner')
    expect(screen.getByRole('status').textContent).toContain('(2/5)')
    expect(screen.getByRole('status').textContent).toContain('429')

    act(() => {
      emit(healthEvent({ state: 'ok', eventId: 'llmh-9' }))
    })
    expect(container.firstChild).toBeNull()
  })
})
