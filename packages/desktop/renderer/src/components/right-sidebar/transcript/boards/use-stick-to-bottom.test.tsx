// @vitest-environment jsdom
// use-stick-to-bottom.test.tsx — TBO Ship 2 B9 per-board streaming follow.
// Geometry stubbed per element (TimelineView.camera-pan pattern); rAF stubbed
// to a manual queue so coalescing is observable.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useStickToBottom, DETACH_AT_PX, REATTACH_AT_PX } from './use-stick-to-bottom'

let rafQueue: FrameRequestCallback[] = []

beforeEach(() => {
  rafQueue = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafQueue.push(cb)
    return rafQueue.length
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function flushRaf(): void {
  const q = rafQueue
  rafQueue = []
  q.forEach((cb) => cb(0))
}

function makePane(over: { scrollHeight?: number; clientHeight?: number } = {}): HTMLElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'scrollHeight', {
    configurable: true,
    get: () => over.scrollHeight ?? 1000,
  })
  Object.defineProperty(el, 'clientHeight', {
    configurable: true,
    get: () => over.clientHeight ?? 200,
  })
  el.scrollTop = 0
  return el
}

function mount(el: HTMLElement, enabled = true) {
  return renderHook(
    ({ en }: { en: boolean }) => useStickToBottom({ current: el }, { enabled: en }),
    { initialProps: { en: enabled } },
  )
}

describe('useStickToBottom', () => {
  it('starts following; content notify drives scrollTop to bottom via rAF', () => {
    const el = makePane()
    const { result } = mount(el)
    expect(result.current.following).toBe(true)
    act(() => {
      result.current.notifyContent()
      flushRaf()
    })
    expect(el.scrollTop).toBe(1000)
  })

  it('coalesces multiple notifies into a single rAF write', () => {
    const el = makePane()
    const { result } = mount(el)
    act(() => {
      result.current.notifyContent()
      result.current.notifyContent()
      result.current.notifyContent()
    })
    expect(rafQueue.length).toBe(1)
  })

  it('user scroll-up beyond the detach threshold breaks following; later notifies do not scroll', () => {
    const el = makePane()
    const { result } = mount(el)
    // user scrolled up: dist = 1000 - 500 - 200 = 300 > DETACH_AT_PX
    el.scrollTop = 500
    act(() => {
      result.current.onScroll()
    })
    expect(result.current.following).toBe(false)
    act(() => {
      result.current.notifyContent()
      flushRaf()
    })
    expect(el.scrollTop).toBe(500) // focus not stolen — B9 acceptance essence
  })

  it('a detach mid-frame cancels the pending write', () => {
    const el = makePane()
    const { result } = mount(el)
    act(() => {
      result.current.notifyContent() // rAF queued while following
      el.scrollTop = 500
      result.current.onScroll() // detach before the frame fires
      flushRaf()
    })
    expect(el.scrollTop).toBe(500)
  })

  it('follow() re-engages and scrolls to bottom immediately', () => {
    const el = makePane()
    const { result } = mount(el)
    el.scrollTop = 500
    act(() => {
      result.current.onScroll()
    })
    expect(result.current.following).toBe(false)
    act(() => {
      result.current.follow()
    })
    expect(result.current.following).toBe(true)
    expect(el.scrollTop).toBe(1000)
  })

  it('manually returning to the bottom re-engages following', () => {
    const el = makePane()
    const { result } = mount(el)
    el.scrollTop = 500
    act(() => {
      result.current.onScroll()
    })
    expect(result.current.following).toBe(false)
    el.scrollTop = 1000 - 200 // dist = 0 < REATTACH_AT_PX
    act(() => {
      result.current.onScroll()
    })
    expect(result.current.following).toBe(true)
  })

  it('small jitter between thresholds keeps the current state', () => {
    const el = makePane()
    const { result } = mount(el)
    // dist = 1000 - 790 - 200 = 10: between REATTACH(4) and DETACH(24)
    el.scrollTop = 790
    act(() => {
      result.current.onScroll()
    })
    expect(result.current.following).toBe(true)
  })

  it('disabled ⇒ inert: no scroll writes, no state flips', () => {
    const el = makePane()
    const { result } = mount(el, false)
    act(() => {
      result.current.notifyContent()
      flushRaf()
    })
    expect(el.scrollTop).toBe(0)
    el.scrollTop = 500
    act(() => {
      result.current.onScroll()
    })
    expect(result.current.following).toBe(true)
  })

  it('sane threshold ordering', () => {
    expect(REATTACH_AT_PX).toBeLessThan(DETACH_AT_PX)
  })
})
