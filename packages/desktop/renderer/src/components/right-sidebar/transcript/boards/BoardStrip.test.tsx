// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BoardStrip } from './BoardStrip'

afterEach(cleanup)

function renderStrip(active: 'plan' | 'prose' | 'review' = 'prose') {
  const onUserSwipe = vi.fn()
  render(
    <BoardStrip
      active={active}
      onUserSwipe={onUserSwipe}
      children={{
        plan: <div data-testid="pane-plan">plan</div>,
        prose: <div data-testid="pane-prose">prose</div>,
        review: <div data-testid="pane-review">review</div>,
      }}
    />,
  )
  return { onUserSwipe }
}

describe('BoardStrip', () => {
  it('translates track to the active board index', () => {
    renderStrip('prose')
    const track = document.querySelector('.tx-board-track') as HTMLElement
    expect(track.style.transform).toBe('translateX(-100%)')
  })

  it('clicking 审读 dot calls onUserSwipe with review', () => {
    const { onUserSwipe } = renderStrip('prose')
    fireEvent.click(screen.getByRole('tab', { name: '审读' }))
    expect(onUserSwipe).toHaveBeenCalledWith('review')
  })

  it('ArrowRight from prose moves to review', () => {
    const { onUserSwipe } = renderStrip('prose')
    const track = document.querySelector('.tx-board-track')!
    fireEvent.keyDown(track, { key: 'ArrowRight' })
    expect(onUserSwipe).toHaveBeenCalledWith('review')
  })

  it('ArrowLeft from plan does not call onUserSwipe', () => {
    const { onUserSwipe } = renderStrip('plan')
    const track = document.querySelector('.tx-board-track')!
    fireEvent.keyDown(track, { key: 'ArrowLeft' })
    expect(onUserSwipe).not.toHaveBeenCalled()
  })

  it('horizontal pointer drag beyond threshold fires onUserSwipe once', () => {
    const { onUserSwipe } = renderStrip('prose')
    const track = document.querySelector('.tx-board-track')!
    fireEvent.pointerDown(track, { clientX: 100, clientY: 100, button: 0, pointerId: 1 })
    fireEvent.pointerMove(track, { clientX: 40, clientY: 102, pointerId: 1 })
    fireEvent.pointerUp(track, { pointerId: 1 })
    expect(onUserSwipe).toHaveBeenCalledTimes(1)
    expect(onUserSwipe).toHaveBeenCalledWith('review')
  })

  it('vertical-dominant pointer drag does nothing', () => {
    const { onUserSwipe } = renderStrip('prose')
    const track = document.querySelector('.tx-board-track')!
    fireEvent.pointerDown(track, { clientX: 100, clientY: 100, button: 0, pointerId: 2 })
    fireEvent.pointerMove(track, { clientX: 102, clientY: 20, pointerId: 2 })
    fireEvent.pointerUp(track, { pointerId: 2 })
    expect(onUserSwipe).not.toHaveBeenCalled()
  })

  it('inactive panes have inert attribute', () => {
    renderStrip('prose')
    const panes = document.querySelectorAll('.tx-board-pane')
    expect(panes[0]).toHaveAttribute('inert')
    expect(panes[1]).not.toHaveAttribute('inert')
    expect(panes[2]).toHaveAttribute('inert')
  })

  // boss bug 2026-06-10 三报: capturing on pointerdown retargets pointerup —
  // and the click synthesized from it — to the track, killing every button
  // inside the panes in a real browser (rail switch / locator / card toggle).
  it('does NOT capture the pointer on bare pointerdown (clicks must reach pane buttons)', () => {
    renderStrip('prose')
    const track = document.querySelector('.tx-board-track') as HTMLElement
    const capture = vi.fn()
    track.setPointerCapture = capture
    fireEvent.pointerDown(track, { clientX: 100, clientY: 100, button: 0, pointerId: 5 })
    fireEvent.pointerMove(track, { clientX: 95, clientY: 100, pointerId: 5 })
    fireEvent.pointerUp(track, { pointerId: 5 })
    expect(capture).not.toHaveBeenCalled()
  })

  it('captures the pointer only once the swipe threshold is crossed', () => {
    const { onUserSwipe } = renderStrip('prose')
    const track = document.querySelector('.tx-board-track') as HTMLElement
    const capture = vi.fn()
    track.setPointerCapture = capture
    fireEvent.pointerDown(track, { clientX: 100, clientY: 100, button: 0, pointerId: 6 })
    fireEvent.pointerMove(track, { clientX: 40, clientY: 102, pointerId: 6 })
    expect(capture).toHaveBeenCalledTimes(1)
    expect(onUserSwipe).toHaveBeenCalledWith('review')
  })
})

// TBO Ship2 B9 — per-board stick-to-bottom follow + 「跟随直播」pill.
describe('BoardStrip follow', () => {
  let rafQueue: FrameRequestCallback[] = []
  beforeEach(() => {
    rafQueue = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb)
      return rafQueue.length
    })
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get() {
        return 1000
      },
    })
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get() {
        return 200
      },
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete (HTMLElement.prototype as unknown as { scrollHeight?: number }).scrollHeight
    delete (HTMLElement.prototype as unknown as { clientHeight?: number }).clientHeight
  })

  const flushRaf = (): void => {
    const q = rafQueue
    rafQueue = []
    q.forEach((cb) => cb(0))
  }

  function renderFollow(signals: { plan: number; prose: number; review: number }, enabled = true) {
    return render(
      <BoardStrip
        active="prose"
        onUserSwipe={vi.fn()}
        followEnabled={enabled}
        followSignals={signals}
        children={{
          plan: <div>plan</div>,
          prose: <div>prose</div>,
          review: <div>review</div>,
        }}
      />,
    )
  }

  const panes = () =>
    Array.from(document.querySelectorAll('.tx-board-pane')) as HTMLElement[]

  it('a prose signal bump scrolls only the prose pane (independence)', () => {
    const { rerender } = renderFollow({ plan: 0, prose: 1, review: 0 })
    act(() => flushRaf())
    const [plan, prose, review] = panes()
    prose!.scrollTop = 0
    rerender(
      <BoardStrip
        active="prose"
        onUserSwipe={vi.fn()}
        followEnabled
        followSignals={{ plan: 0, prose: 2, review: 0 }}
        children={{ plan: <div>plan</div>, prose: <div>prose</div>, review: <div>review</div> }}
      />,
    )
    act(() => flushRaf())
    expect(prose!.scrollTop).toBe(1000)
    expect(plan!.scrollTop).toBe(0)
    expect(review!.scrollTop).toBe(0)
  })

  it('scrolling up shows the pill in that pane only; click re-follows and hides it', () => {
    renderFollow({ plan: 1, prose: 1, review: 1 })
    const [, prose] = panes()
    prose!.scrollTop = 500 // dist 300 > detach
    fireEvent.scroll(prose!)
    const pills = screen.getAllByRole('button', { name: /跟随直播/ })
    expect(pills).toHaveLength(1)
    expect(prose!.contains(pills[0]!)).toBe(true)
    fireEvent.click(pills[0]!)
    expect(prose!.scrollTop).toBe(1000)
    expect(screen.queryByRole('button', { name: /跟随直播/ })).toBeNull()
  })

  it('followEnabled=false (archive view): no pill, no scroll writes', () => {
    const { rerender } = renderFollow({ plan: 0, prose: 1, review: 0 }, false)
    const [, prose] = panes()
    prose!.scrollTop = 500
    fireEvent.scroll(prose!)
    expect(screen.queryByRole('button', { name: /跟随直播/ })).toBeNull()
    rerender(
      <BoardStrip
        active="prose"
        onUserSwipe={vi.fn()}
        followEnabled={false}
        followSignals={{ plan: 0, prose: 2, review: 0 }}
        children={{ plan: <div>plan</div>, prose: <div>prose</div>, review: <div>review</div> }}
      />,
    )
    act(() => flushRaf())
    expect(prose!.scrollTop).toBe(500)
  })

  it('board switch keeps each pane follow state (panes never unmount)', () => {
    const { rerender } = renderFollow({ plan: 1, prose: 1, review: 1 })
    const [, prose] = panes()
    prose!.scrollTop = 500
    fireEvent.scroll(prose!)
    expect(screen.getAllByRole('button', { name: /跟随直播/ })).toHaveLength(1)
    rerender(
      <BoardStrip
        active="review"
        onUserSwipe={vi.fn()}
        followEnabled
        followSignals={{ plan: 1, prose: 1, review: 1 }}
        children={{ plan: <div>plan</div>, prose: <div>prose</div>, review: <div>review</div> }}
      />,
    )
    // prose pane still detached, still the only pill
    const pills = screen.getAllByRole('button', { name: /跟随直播/ })
    expect(pills).toHaveLength(1)
    expect(prose!.contains(pills[0]!)).toBe(true)
  })
})

// RX-E13: revise spotlight owns the prose camera — the pane's tail follow
// (and its 跟随直播 pill) stands down while suspended.
describe('BoardStrip followSuspended', () => {
  it('suspended board renders no tail-follow pill even when detached', () => {
    render(
      <BoardStrip
        active="prose"
        onUserSwipe={() => {}}
        followEnabled
        followSuspended={{ prose: true }}
        children={{ plan: <div />, prose: <div />, review: <div /> }}
      />,
    )
    expect(screen.queryByRole('button', { name: '跟随直播' })).toBeNull()
  })
})
