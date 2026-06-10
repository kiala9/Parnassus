// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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
