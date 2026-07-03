import { useEffect, useMemo, useState } from 'react'
import type { LlmHealthEvent } from '@muses/writing-contracts'

/**
 * LLM hardening T5: fold llm.health MusesEvents (RequestWatch transitions,
 * emitted by pi-runner) into per-agent latest state for one book.
 *
 * Rides the existing event:muses feed — no new IPC channel. Events carry
 * bookId, so the SP-K T8 rule applies here too: everything not for the
 * given book is dropped (no cross-book bleed).
 *
 * NOTE: the plan sketched keying by runId; llm.health events don't carry a
 * runId today (pi-runner has no run context), so the fold keys by agent —
 * the per-book granularity every consumer below actually needs.
 */
export interface LlmHealthFold {
  /** Most recent transition for the book, any agent. */
  readonly latest: LlmHealthEvent | null
  /** Latest transition per agent (e.g. `byAgent['planner']`). */
  readonly byAgent: Readonly<Record<string, LlmHealthEvent>>
}

const EMPTY_FOLD: LlmHealthFold = { latest: null, byAgent: {} }

export function useLlmHealth(bookId: string | null | undefined): LlmHealthFold {
  const [fold, setFold] = useState<LlmHealthFold>(EMPTY_FOLD)

  useEffect(() => {
    setFold(EMPTY_FOLD)
    if (!bookId) return
    const off = window.muses?.events?.onMusesEvent?.((event) => {
      if (event.type !== 'llm.health') return
      if (event.bookId !== bookId) return
      setFold((prev) => ({
        latest: event,
        byAgent: { ...prev.byAgent, [event.agent]: event },
      }))
    })
    return () => {
      off?.()
    }
  }, [bookId])

  return fold
}

/**
 * Seconds remaining until the announced retry fires, ticking once per
 * second; null when the event is not a retrying transition.
 */
export function useRetryCountdown(event: LlmHealthEvent | null): number | null {
  const retryAt = useMemo(() => {
    if (!event || event.state !== 'retrying' || event.nextRetryMs === undefined) {
      return null
    }
    return new Date(event.timestamp).getTime() + event.nextRetryMs
  }, [event])
  const [seconds, setSeconds] = useState<number | null>(null)

  useEffect(() => {
    if (retryAt === null) {
      setSeconds(null)
      return
    }
    const update = (): void => {
      setSeconds(Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)))
    }
    update()
    const timer = setInterval(update, 1_000)
    return () => clearInterval(timer)
  }, [retryAt])

  return seconds
}

/**
 * Compress a raw failure reason (usually a provider error message) into the
 * short tail used by the ratified copy strings, e.g. `429` or `等待响应超时`.
 */
export function shortLlmHealthReason(event: LlmHealthEvent): string {
  const reason = event.reason ?? ''
  if (/deadline exceeded: ttfb/i.test(reason)) return '等待响应超时'
  if (/deadline exceeded: (hard-cap|settle-cap)/i.test(reason)) return '超时'
  const statusCode = /\b(4\d\d|5\d\d)\b/.exec(reason)
  if (statusCode) return statusCode[1]!
  switch (event.classification) {
    case 'transient':
      return '网络错误'
    case 'auth':
      return '鉴权失败'
    case 'expensive-timeout':
      return '超时'
    case 'permanent':
      return '请求错误'
    default:
      return ''
  }
}

/**
 * Ratified copy strings (plan T5):
 * - retrying → `重试中 {n}s ({attempt}/{max}) · {reason}`
 *   (TTFB timeouts read `等待响应超时，重试 {attempt}/{max}`)
 * - failed → `请求失败 · {reason}`
 * Other states return '' — surfaces show their own idle/busy copy.
 */
export function llmHealthStatusLabel(
  event: LlmHealthEvent | null,
  countdownSeconds: number | null,
): string {
  if (!event) return ''
  if (event.state === 'retrying') {
    const reason = shortLlmHealthReason(event)
    if (reason === '等待响应超时') {
      return `等待响应超时，重试 ${event.attempt}/${event.maxAttempts}`
    }
    const seconds =
      countdownSeconds
      ?? (event.nextRetryMs !== undefined
        ? Math.ceil(event.nextRetryMs / 1000)
        : 0)
    const tail = reason ? ` · ${reason}` : ''
    return `重试中 ${seconds}s (${event.attempt}/${event.maxAttempts})${tail}`
  }
  if (event.state === 'failed') {
    const reason = shortLlmHealthReason(event)
    return reason ? `请求失败 · ${reason}` : '请求失败'
  }
  return ''
}
