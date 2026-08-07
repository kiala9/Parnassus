import { describe, expect, it } from 'vitest'
import {
  DEFAULT_WATCH_CONFIG,
  WatchTimeoutError,
  classifyFailure,
  createRequestWatch,
  hardCapForAgent,
  isAbortError,
  type RequestWatch,
  type WatchConfig,
} from './request-watch.js'

const CFG: WatchConfig = {
  ttfbMs: 90_000,
  hardCapMs: 1_200_000,
  settleMs: 15_000,
  maxTransient: 5,
  maxExpensive: 1,
  backoffBaseMs: 2_000,
  backoffCapMs: 60_000,
}

function makeWatch(startAt = 0): { watch: RequestWatch; tick: (ms: number) => void } {
  let t = startAt
  const watch = createRequestWatch(CFG, () => t)
  return {
    watch,
    tick: (ms: number) => {
      t += ms
    },
  }
}

function transientError(): Error {
  return new Error('connect ECONNREFUSED 1.2.3.4:443')
}

describe('phase transitions', () => {
  it('walks idle → connecting → streaming → settling → done', () => {
    const { watch } = makeWatch()
    expect(watch.snapshot().phase).toBe('idle')
    watch.start()
    expect(watch.snapshot().phase).toBe('connecting')
    watch.firstByte()
    expect(watch.snapshot().phase).toBe('streaming')
    watch.sentinelSeen()
    expect(watch.snapshot().phase).toBe('settling')
    watch.succeed()
    expect(watch.snapshot().phase).toBe('done')
  })

  it('starts at attempt 1', () => {
    const { watch } = makeWatch()
    watch.start()
    expect(watch.snapshot().attempt).toBe(1)
  })

  it('onFailure retry decision moves to retrying; start() re-enters connecting with attempt+1', () => {
    const { watch } = makeWatch()
    watch.start()
    const decision = watch.onFailure(transientError())
    expect(decision).toMatchObject({ kind: 'retry', class: 'transient', attempt: 2 })
    expect(watch.snapshot().phase).toBe('retrying')
    watch.start()
    expect(watch.snapshot()).toEqual({ phase: 'connecting', attempt: 2 })
  })

  it('fail decision moves to failed', () => {
    const { watch } = makeWatch()
    watch.start()
    watch.onFailure(new Error('HTTP 400 bad request'))
    expect(watch.snapshot().phase).toBe('failed')
  })
})

describe('deadlines', () => {
  it('connecting: TTFB deadline relative to start()', () => {
    const { watch, tick } = makeWatch(1_000)
    watch.start()
    expect(watch.nextDeadline()).toEqual({ atMs: 1_000 + 90_000, reason: 'ttfb' })
    tick(5_000)
    // deadline is absolute — does not move with time
    expect(watch.nextDeadline()).toEqual({ atMs: 1_000 + 90_000, reason: 'ttfb' })
  })

  it('streaming: hard-cap deadline anchored to the attempt start', () => {
    const { watch, tick } = makeWatch(0)
    watch.start()
    tick(3_000)
    watch.firstByte()
    expect(watch.nextDeadline()).toEqual({ atMs: 1_200_000, reason: 'hard-cap' })
  })

  it('settling: deadline = sentinelSeen time + settleMs, NOT extended by later events', () => {
    const { watch, tick } = makeWatch(0)
    watch.start()
    watch.firstByte()
    tick(60_000)
    watch.sentinelSeen()
    expect(watch.nextDeadline()).toEqual({ atMs: 75_000, reason: 'settle-cap' })
    tick(5_000)
    watch.event() // trailing thinking frame must not extend the settle deadline
    expect(watch.nextDeadline()).toEqual({ atMs: 75_000, reason: 'settle-cap' })
  })

  it('settleMs 0: settle deadline == sentinel sighting (stop on sighting)', () => {
    let t = 0
    const watch = createRequestWatch({ ...CFG, settleMs: 0 }, () => t)
    watch.start()
    watch.firstByte()
    t = 42_000
    watch.sentinelSeen()
    expect(watch.nextDeadline()).toEqual({ atMs: 42_000, reason: 'settle-cap' })
  })

  it('repeated sentinelSeen stays anchored to the first sighting', () => {
    const { watch, tick } = makeWatch(0)
    watch.start()
    watch.firstByte()
    tick(10_000)
    watch.sentinelSeen()
    tick(5_000)
    watch.sentinelSeen()
    expect(watch.nextDeadline()).toEqual({ atMs: 25_000, reason: 'settle-cap' })
  })

  it('retry re-entry rebuilds a fresh TTFB deadline from the new start time', () => {
    const { watch, tick } = makeWatch(0)
    watch.start()
    tick(90_001)
    watch.onFailure(new WatchTimeoutError('ttfb'))
    tick(2_000)
    watch.start()
    expect(watch.nextDeadline()).toEqual({ atMs: 92_001 + 90_000, reason: 'ttfb' })
  })

  it('no deadline in retrying/done/failed phases', () => {
    const { watch } = makeWatch()
    watch.start()
    watch.onFailure(transientError())
    expect(watch.nextDeadline()).toBeNull()
    watch.start()
    watch.firstByte()
    watch.succeed()
    expect(watch.nextDeadline()).toBeNull()
  })
})

describe('classification', () => {
  it('connection errors / 429 / 5xx are transient', () => {
    expect(classifyFailure(new Error('connect ECONNREFUSED 1.2.3.4:443'))).toBe('transient')
    expect(classifyFailure(new Error('socket hang up ECONNRESET'))).toBe('transient')
    expect(classifyFailure(new Error('fetch failed'))).toBe('transient')
    expect(classifyFailure(new Error('HTTP 429 too many requests'))).toBe('transient')
    expect(classifyFailure(new Error('502 Bad Gateway'))).toBe('transient')
    expect(classifyFailure(new Error('Internal Server Error (500)'))).toBe('transient')
    expect(classifyFailure(new Error(
      'Codex error: {"type":"error","error":{"type":"server_error","code":"server_error"}}',
    ))).toBe('transient')
  })

  it('TTFB watch timeout is transient; hard-cap, settle-cap, and output-idle are expensive-timeout', () => {
    expect(classifyFailure(new WatchTimeoutError('ttfb'))).toBe('transient')
    expect(classifyFailure(new WatchTimeoutError('hard-cap'))).toBe('expensive-timeout')
    expect(classifyFailure(new WatchTimeoutError('settle-cap'))).toBe('expensive-timeout')
    expect(classifyFailure(new WatchTimeoutError('output-idle'))).toBe('expensive-timeout')
  })

  it('401 / unauthorized / invalid_token are auth', () => {
    expect(classifyFailure(new Error('HTTP 401 Unauthorized'))).toBe('auth')
    expect(classifyFailure(new Error('invalid_token'))).toBe('auth')
    expect(classifyFailure(new Error('token expired'))).toBe('auth')
    expect(classifyFailure(new Error(
      'Your authentication token has been invalidated. Please try signing in again.',
    ))).toBe('auth')
  })

  it('other 4xx and unknown errors are permanent (fail fast, manual retry)', () => {
    expect(classifyFailure(new Error('HTTP 400 invalid params'))).toBe('permanent')
    expect(classifyFailure(new Error('404 model not found'))).toBe('permanent')
    expect(classifyFailure(new Error('something inexplicable'))).toBe('permanent')
  })

  it('AbortError is recognized and classified permanent (never retried)', () => {
    const abort = new Error('aborted')
    abort.name = 'AbortError'
    expect(isAbortError(abort)).toBe(true)
    expect(classifyFailure(abort)).toBe('permanent')
    const { watch } = makeWatch()
    watch.start()
    expect(watch.onFailure(abort).kind).toBe('fail')
  })

  // Ship4 B1 (E16①): provider content-moderation rejections get their own
  // class — the dispatch layer reroutes once, the watch never retries them.
  it('provider moderation rejections are content-filter', () => {
    expect(classifyFailure(new Error('DataInspectionFailed: input data may contain inappropriate content'))).toBe('content-filter')
    expect(classifyFailure(new Error('HTTP 400 {"error":{"code":"content_filter"}}'))).toBe('content-filter')
    expect(classifyFailure(new Error('finish_reason content-filter'))).toBe('content-filter')
    expect(classifyFailure(new Error('ContentPolicyViolationError: flagged'))).toBe('content-filter')
    expect(classifyFailure(new Error('output blocked by content filtering policy'))).toBe('content-filter')
  })

  it('content-filter does not swallow neighbouring 4xx/429 classes (误伤防御)', () => {
    expect(classifyFailure(new Error('HTTP 400 invalid params'))).toBe('permanent')
    expect(classifyFailure(new Error('HTTP 429 too many requests'))).toBe('transient')
    expect(classifyFailure(new Error('HTTP 401 Unauthorized'))).toBe('auth')
  })

  it('content-filter fails immediately in the watch (zero watch-level retries)', () => {
    const { watch } = makeWatch()
    watch.start()
    const decision = watch.onFailure(new Error('DataInspectionFailed'))
    expect(decision).toEqual({
      kind: 'fail',
      class: 'content-filter',
      reason: 'DataInspectionFailed',
    })
  })

  // Ship 5 layer-1: a confirmed mid-body SSE termination (Undici aborts a cut
  // response-body read with `TypeError: terminated`) is transient — pi-ai only
  // retries the connect phase, so the watch must own the mid-stream retry.
  it('confirmed body termination (Undici `terminated`) is transient', () => {
    expect(classifyFailure(new TypeError('terminated'))).toBe('transient')
    expect(classifyFailure(new Error('terminated'))).toBe('transient')
    // As wrapped by pi-runner's typed provider error.
    expect(classifyFailure(new Error('PiAiProviderError: terminated'))).toBe('transient')
  })

  it('prose merely containing "terminated" is NOT the body-termination signature (fail-closed)', () => {
    expect(classifyFailure(new Error('The request was terminated by policy'))).toBe('permanent')
    expect(classifyFailure(new Error('account terminated'))).toBe('permanent')
    expect(classifyFailure(new Error('terminated early due to content'))).toBe('permanent')
  })
})

describe('backoff series', () => {
  it('transient delays follow 2s, 4s, 8s, 16s then budget exhausts at attempt 5', () => {
    const { watch } = makeWatch()
    const delays: number[] = []
    watch.start()
    for (;;) {
      const d = watch.onFailure(transientError())
      if (d.kind === 'fail') break
      delays.push(d.delayMs)
      watch.start()
    }
    expect(delays).toEqual([2_000, 4_000, 8_000, 16_000])
    expect(watch.snapshot().phase).toBe('failed')
  })

  it('backoff is capped at backoffCapMs', () => {
    const cfg: WatchConfig = { ...CFG, maxTransient: 10 }
    let t = 0
    const watch = createRequestWatch(cfg, () => t)
    watch.start()
    const delays: number[] = []
    for (let i = 0; i < 7; i++) {
      const d = watch.onFailure(transientError())
      if (d.kind !== 'retry') throw new Error('expected retry')
      delays.push(d.delayMs)
      watch.start()
    }
    expect(delays).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000])
  })

  it('429 Retry-After overrides the backoff delay', () => {
    const { watch } = makeWatch()
    watch.start()
    const err = Object.assign(new Error('HTTP 429 rate limited'), {
      headers: { 'retry-after': '7' },
    })
    const d = watch.onFailure(err)
    expect(d).toMatchObject({ kind: 'retry', class: 'transient', delayMs: 7_000 })
  })

  it('Retry-After also honored via retryAfterMs property and message text', () => {
    const { watch } = makeWatch()
    watch.start()
    const viaProp = Object.assign(new Error('HTTP 429'), { retryAfterMs: 3_500 })
    expect(watch.onFailure(viaProp)).toMatchObject({ kind: 'retry', delayMs: 3_500 })
    watch.start()
    const viaMessage = new Error('429 too many requests, retry after 12 seconds')
    expect(watch.onFailure(viaMessage)).toMatchObject({ kind: 'retry', delayMs: 12_000 })
  })
})

describe('budgets', () => {
  it('expensive-timeout gets exactly 1 retry', () => {
    const { watch } = makeWatch()
    watch.start()
    const first = watch.onFailure(new WatchTimeoutError('hard-cap'))
    expect(first).toMatchObject({ kind: 'retry', class: 'expensive-timeout', attempt: 2 })
    watch.start()
    const second = watch.onFailure(new WatchTimeoutError('hard-cap'))
    expect(second).toMatchObject({ kind: 'fail', class: 'expensive-timeout' })
  })

  it('permanent fails immediately with zero retries', () => {
    const { watch } = makeWatch()
    watch.start()
    const d = watch.onFailure(new Error('HTTP 400 bad request'))
    expect(d).toMatchObject({ kind: 'fail', class: 'permanent' })
    expect(watch.snapshot().attempt).toBe(1)
  })

  it('auth retries once (signalling refresh) then fails on the second auth error', () => {
    const { watch } = makeWatch()
    watch.start()
    const first = watch.onFailure(new Error('HTTP 401 Unauthorized'))
    expect(first).toMatchObject({ kind: 'retry', class: 'auth', delayMs: 0 })
    watch.start()
    const second = watch.onFailure(new Error('HTTP 401 Unauthorized'))
    expect(second).toMatchObject({ kind: 'fail', class: 'auth' })
  })

  it('budgets are tracked per class: transient retries survive an interleaved expensive retry', () => {
    const { watch } = makeWatch()
    watch.start()
    expect(watch.onFailure(transientError()).kind).toBe('retry')
    watch.start()
    expect(watch.onFailure(new WatchTimeoutError('hard-cap')).kind).toBe('retry')
    watch.start()
    // transient budget unaffected by the expensive failure
    expect(watch.onFailure(transientError()).kind).toBe('retry')
  })
})

describe('hardCapForAgent constants table', () => {
  it('writer/planner 20min, auditor/reviser/extractor/reconciler 10min, default 5min', () => {
    expect(hardCapForAgent('writer')).toBe(1_200_000)
    expect(hardCapForAgent('planner')).toBe(1_200_000)
    expect(hardCapForAgent('auditor')).toBe(600_000)
    expect(hardCapForAgent('reviser')).toBe(600_000)
    expect(hardCapForAgent('extractor')).toBe(600_000)
    expect(hardCapForAgent('reconciler')).toBe(600_000)
    expect(hardCapForAgent('router')).toBe(300_000)
    expect(hardCapForAgent('anything-else')).toBe(300_000)
  })
})

describe('defaults', () => {
  it('DEFAULT_WATCH_CONFIG matches the ratified constants table', () => {
    expect(DEFAULT_WATCH_CONFIG).toMatchObject({
      ttfbMs: 90_000,
      settleMs: 15_000,
      maxTransient: 5,
      maxExpensive: 1,
      backoffBaseMs: 2_000,
      backoffCapMs: 60_000,
    })
  })
})

describe('architect hard-cap contract wiring', () => {
  it('uses 20min hard cap; stream events do not expire at the old 5min default', () => {
    const DEFAULT_5_MIN = 300_000
    expect(hardCapForAgent('architect')).toBe(1_200_000)
    expect(hardCapForAgent('architect')).toBeGreaterThan(DEFAULT_5_MIN)

    let t = 0
    const watch = createRequestWatch(
      { ...DEFAULT_WATCH_CONFIG, hardCapMs: hardCapForAgent('architect') },
      () => t,
    )
    watch.start()
    watch.firstByte()
    // Past the former default 5min wall, with content still flowing.
    t = DEFAULT_5_MIN + 1
    watch.event()
    watch.event()
    const deadline = watch.nextDeadline()
    expect(deadline).toEqual({ atMs: 1_200_000, reason: 'hard-cap' })
    expect(deadline!.atMs).toBeGreaterThan(t)
    // TTFB is no longer active after firstByte; idle/TTFB defaults unchanged.
    expect(deadline!.reason).not.toBe('ttfb')
  })
})

describe('architect output-idle deadline', () => {
  const ARCHITECT_CFG: WatchConfig = {
    ...DEFAULT_WATCH_CONFIG,
    hardCapMs: 1_200_000,
    outputIdleMs: 300_000,
  }

  it('streaming nextDeadline is the earlier of hard-cap and output-idle', () => {
    let t = 0
    const watch = createRequestWatch(ARCHITECT_CFG, () => t)
    watch.start()
    watch.firstByte()
    expect(watch.nextDeadline()).toEqual({ atMs: 300_000, reason: 'output-idle' })
  })

  it('thinking outputActivity at 4:59 refreshes a fresh 5min output-idle window', () => {
    let t = 0
    const watch = createRequestWatch(ARCHITECT_CFG, () => t)
    watch.start()
    watch.firstByte()
    t = 299_000 // 4:59
    watch.outputActivity()
    expect(watch.nextDeadline()).toEqual({
      atMs: 299_000 + 300_000,
      reason: 'output-idle',
    })
  })

  it('without outputActivity, output-idle expires while hard-cap is still open', () => {
    let t = 0
    const watch = createRequestWatch(ARCHITECT_CFG, () => t)
    watch.start()
    watch.firstByte()
    t = 300_000
    const deadline = watch.nextDeadline()
    expect(deadline).toEqual({ atMs: 300_000, reason: 'output-idle' })
    expect(deadline!.atMs).toBeLessThan(1_200_000)
  })

  it('event() and settle-phase tokens do not refresh output-idle; settle uses settle-cap only', () => {
    let t = 0
    const watch = createRequestWatch(
      { ...ARCHITECT_CFG, settleMs: 15_000 },
      () => t,
    )
    watch.start()
    watch.firstByte()
    t = 100_000
    watch.event() // must not refresh
    expect(watch.nextDeadline()).toEqual({ atMs: 300_000, reason: 'output-idle' })

    watch.sentinelSeen()
    t = 100_000
    expect(watch.nextDeadline()).toEqual({ atMs: 115_000, reason: 'settle-cap' })
    t = 110_000
    watch.outputActivity() // settle phase — must not extend settle-cap
    watch.event()
    expect(watch.nextDeadline()).toEqual({ atMs: 115_000, reason: 'settle-cap' })
  })

  it('config without outputIdleMs never surfaces an output-idle deadline (Writer path)', () => {
    let t = 0
    const watch = createRequestWatch(
      { ...DEFAULT_WATCH_CONFIG, hardCapMs: 1_200_000 },
      () => t,
    )
    watch.start()
    watch.firstByte()
    t = 300_001
    watch.outputActivity()
    expect(watch.nextDeadline()).toEqual({ atMs: 1_200_000, reason: 'hard-cap' })
  })
})

describe('WatchTimeoutError', () => {
  it('carries the deadline reason for typed rejection into dispatch catch', () => {
    const err = new WatchTimeoutError('settle-cap')
    expect(err).toBeInstanceOf(Error)
    expect(err.reason).toBe('settle-cap')
    expect(err.name).toBe('WatchTimeoutError')
  })
})
