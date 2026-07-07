import { describe, expect, it } from 'vitest'
import type { EditOpCard } from './boards-view'
import { rxAdvance, rxTickChars, rxToggleView, rxTraceFrom } from './redaction-lifecycle'

function card(overrides: Partial<EditOpCard> = {}): EditOpCard {
  return {
    opId: 'op-1',
    seq: 1,
    attemptId: 'a1',
    state: 'applied',
    tool: 'replace_range',
    issueIds: ['a3'],
    summary: '改火把段',
    oldSnippet: '那道伤看着有些年头了。',
    newSnippet: '"你右臂的伤，不是猎户能留下的。"',
    ...overrides,
  }
}

describe('rxTraceFrom — which ops produce a trace', () => {
  it('an applied replace op in a live board starts covering', () => {
    const t = rxTraceFrom(card(), { live: true, reducedMotion: false })
    expect(t).toMatchObject({ opId: 'op-1', phase: 'covering', view: 'new', kind: 'replace', revealedChars: 0 })
  })

  it('failed / skipped / finish_revision ops never produce a trace', () => {
    expect(rxTraceFrom(card({ state: 'failed' }), { live: true, reducedMotion: false })).toBeNull()
    expect(rxTraceFrom(card({ state: 'skipped' }), { live: true, reducedMotion: false })).toBeNull()
    expect(rxTraceFrom(card({ tool: 'finish_revision' }), { live: true, reducedMotion: false })).toBeNull()
  })

  it('proposed / running ops do not settle a trace yet either', () => {
    expect(rxTraceFrom(card({ state: 'proposed' }), { live: true, reducedMotion: false })).toBeNull()
    expect(rxTraceFrom(card({ state: 'running' }), { live: true, reducedMotion: false })).toBeNull()
  })

  it('archive replay (live:false) lands directly on settled — no animation phases', () => {
    const t = rxTraceFrom(card(), { live: false, reducedMotion: false })
    expect(t?.phase).toBe('settled')
  })

  it('reduced motion lands directly on settled even when live', () => {
    const t = rxTraceFrom(card(), { live: true, reducedMotion: true })
    expect(t?.phase).toBe('settled')
  })

  it('kind maps from card.tool, not from snippet presence', () => {
    // a delete op whose oldSnippet got truncated to '' must still be a delete
    expect(rxTraceFrom(card({ tool: 'delete', oldSnippet: '', newSnippet: undefined as never }), { live: false, reducedMotion: false })?.kind).toBe('delete')
    expect(rxTraceFrom(card({ tool: 'insert', oldSnippet: undefined as never }), { live: false, reducedMotion: false })?.kind).toBe('insert')
    expect(rxTraceFrom(card(), { live: false, reducedMotion: false })?.kind).toBe('replace')
  })
})

describe('rxAdvance — revealing progress', () => {
  it('covering advances into revealing, accumulates chars, and settles when the new text is fully out', () => {
    let t = rxTraceFrom(card({ newSnippet: '十二个字的新文本内容啊' }), { live: true, reducedMotion: false })!
    t = rxAdvance(t, 4)
    expect(t).toMatchObject({ phase: 'revealing', revealedChars: 4 })
    t = rxAdvance(t, 4)
    expect(t).toMatchObject({ phase: 'revealing', revealedChars: 8 })
    t = rxAdvance(t, 100)
    expect(t.phase).toBe('settled')
  })

  it('a delete op (no new text) settles on the first advance', () => {
    const t0 = rxTraceFrom(card({ tool: 'delete', newSnippet: undefined as never }), { live: true, reducedMotion: false })!
    expect(rxAdvance(t0, 1).phase).toBe('settled')
  })

  it('advancing a settled trace is a no-op', () => {
    const t = rxTraceFrom(card(), { live: false, reducedMotion: false })!
    expect(rxAdvance(t, 5)).toEqual(t)
  })
})

describe('rxToggleView — 原文↔改文, pure view state', () => {
  it('round-trips new → old → new', () => {
    const t = rxTraceFrom(card(), { live: false, reducedMotion: false })!
    const oldView = rxToggleView(t)
    expect(oldView.view).toBe('old')
    expect(rxToggleView(oldView).view).toBe('new')
  })

  it('only settled traces toggle — a revealing trace stays on new', () => {
    const t = rxTraceFrom(card(), { live: true, reducedMotion: false })!
    expect(t.phase).toBe('covering')
    expect(rxToggleView(t).view).toBe('new')
  })
})

// RX-E14: batch backpressure — a burst of write-tool ops must not let the
// reveal queue fall unboundedly behind reality.
describe('rxTickChars', () => {
  it('shallow backlog keeps the base typing pace', () => {
    expect(rxTickChars(40)).toBe(2)
    expect(rxTickChars(0)).toBe(2)
  })

  it('deep backlog accelerates so the whole queue drains within the lag budget', () => {
    // 2000 chars over ~133 ticks (6s at 45ms) ⇒ ~16 chars per tick
    expect(rxTickChars(2000)).toBeGreaterThanOrEqual(15)
    // monotonic: deeper backlog never ticks slower
    expect(rxTickChars(4000)).toBeGreaterThanOrEqual(rxTickChars(2000))
  })
})
