import { describe, expect, it } from 'vitest'
import { pillOffset } from './RedactionSpan'

/** RX pill positioning (boss 实机 2026-07-07 三度复发): a wrapped trace's
 *  absolute pill anchors at the FIRST fragment's left edge for BOTH left:0
 *  and right:0 (the inline containing block collapses — verified empirically
 *  in Chrome). So side-flipping cannot work for multi-line traces; instead we
 *  compute an exact pixel offset that clamps the pill inside the pane. */
describe('pillOffset', () => {
  it('keeps the pill at its anchor when it already fits', () => {
    // single-line trace mid-pane: anchor 100, pill 120, pane [0, 320]
    expect(pillOffset(100, 120, 0, 320)).toBe(0)
  })

  it('shifts a mid-line anchored pill left so it stays inside the pane (boss screenshot)', () => {
    // wrapped trace starting at ~64% across a 320px pane; pill 260px wide.
    // Anchor 204 + 260 = 464 would clip 152px past the right edge.
    const dx = pillOffset(204, 260, 0, 320)
    expect(204 + dx).toBe(320 - 8 - 260) // pill right edge lands at pane right - pad
    expect(dx).toBe(-152)
  })

  it('replaces the old right-edge flip: near-edge single-line trace shifts left', () => {
    expect(pillOffset(300, 100, 0, 320)).toBe(-88) // 300 -> 212 = 320 - 8 - 100
  })

  it('never shifts past the pane left edge when the pill is wider than the pane', () => {
    // pill wider than pane: left-flush at pane.left + pad, overflow right is
    // the known chips-folding backlog, not this bug
    expect(pillOffset(204, 400, 0, 320)).toBe(8 - 204)
  })

  it('respects a pane that does not start at x=0 (scrolled/offset layouts)', () => {
    expect(pillOffset(500, 200, 400, 720)).toBe(0) // fits: [500, 700] within [408, 712]
    expect(pillOffset(600, 200, 400, 720)).toBe(-88) // clamp to 512 = 720 - 8 - 200
  })
})
