import { describe, expect, it } from 'vitest'
import { createToolFieldTracker } from './tool-field-tracker.js'

describe('createToolFieldTracker', () => {
  it('settles a scalar once a later key appears in the same object', () => {
    const tracker = createToolFieldTracker()
    expect(tracker.feed({ a: 'hello' })).toEqual([]) // a 还可能在长
    expect(tracker.feed({ a: 'hello', b: '' })).toEqual([
      { path: 'a', value: 'hello' },
    ])
  })

  it('never emits a growing tail string', () => {
    const tracker = createToolFieldTracker()
    tracker.feed({ theme: '知识不是' })
    tracker.feed({ theme: '知识不是权力' })
    expect(tracker.feed({ theme: '知识不是权力的证明' })).toEqual([])
  })

  it('settles array element fields when the next element opens', () => {
    const tracker = createToolFieldTracker()
    // Later key inside the element settles id immediately; title stays open
    // until the next array element proves the prior element is closed.
    expect(
      tracker.feed({ volumes: [{ id: 'V001', title: '起' }] }),
    ).toEqual([{ path: 'volumes[0].id', value: 'V001' }])
    const settled = tracker.feed({
      volumes: [{ id: 'V001', title: '起' }, { id: 'V002' }],
    })
    expect(settled).toEqual([
      { path: 'volumes[0].title', value: '起' },
    ])
  })

  it('emits each path at most once', () => {
    const tracker = createToolFieldTracker()
    tracker.feed({ a: 'x', b: 'y' })
    tracker.feed({ a: 'x', b: 'y', c: 'z' })
    const again = tracker.feed({ a: 'x', b: 'y', c: 'z' })
    expect(again).toEqual([])
  })

  it('flush settles everything still open', () => {
    const tracker = createToolFieldTracker()
    // id settles on feed via later key; only the open tail field waits for flush.
    expect(
      tracker.feed({ volumes: [{ id: 'V005', title: '终' }] }),
    ).toEqual([{ path: 'volumes[0].id', value: 'V005' }])
    expect(tracker.flush()).toEqual([
      { path: 'volumes[0].title', value: '终' },
    ])
  })

  it('settles a field when a later key appears inside the SAME array element', () => {
    // 只在「下一个元素打开」时 settle 会漏掉元素内部推进，
    // 导致 story_frame 逐字段上屏退化成逐卡片上屏。
    const tracker = createToolFieldTracker()
    tracker.feed({ volumes: [{ id: 'V001' }] })
    expect(tracker.feed({ volumes: [{ id: 'V001', title: '起' }] })).toEqual([
      { path: 'volumes[0].id', value: 'V001' },
    ])
  })

  it('settles a field when a later key appears in a nested object', () => {
    const tracker = createToolFieldTracker()
    tracker.feed({ card: { theme: '成长' } })
    expect(tracker.feed({ card: { theme: '成长', tone: '冷' } })).toEqual([
      { path: 'card.theme', value: '成长' },
    ])
  })

  it('ignores a value rewrite on an already settled path', () => {
    const tracker = createToolFieldTracker()
    tracker.feed({ a: 'x', b: 'y' }) // a 落定
    expect(tracker.feed({ a: 'CHANGED', b: 'y', c: 'z' })).toEqual([
      { path: 'b', value: 'y' },
    ]) // a 不许二次上报
  })

  it('tolerates undefined snapshots (provider sent a delta before any parse)', () => {
    const tracker = createToolFieldTracker()
    expect(tracker.feed(undefined)).toEqual([])
  })

  it('ignores a snapshot that shrank (defensive: provider re-sent an earlier state)', () => {
    const tracker = createToolFieldTracker()
    tracker.feed({ a: 'x', b: 'y' })
    expect(tracker.feed({ a: 'x' })).toEqual([])
  })

  it('streams story_frame four-card fields in generation order (Plan C regression)', () => {
    // Real submit_story_frame shape: 4 typed cards, field-by-field growth.
    // Checkpoint order = later-key / next-element / flush; total = all scalar leaves.
    const tracker = createToolFieldTracker()
    const seen: string[] = []

    const card0 = {
      id: 'theme_tone',
      theme: '成长',
      tone: '冷峻',
      emotionalPromise: '破局',
      protagonistDirection: '从逃到直面',
    }
    const card1 = {
      id: 'conflict_stakes',
      coreConflict: '灭门案',
      stakes: '身家',
      protagonistEntryId: 'codex:character:shen',
      opponentEntryIds: ['codex:character:wang', 'codex:character:li'],
    }
    const card2 = {
      id: 'stage_layers',
      frontstage: '江湖',
      backstage: '朝堂',
    }
    const card3 = {
      id: 'ending_objective',
      finalImage: '雪落空庭',
      objective: '真相公开且主角活着',
    }

    const steps: Record<string, unknown>[] = [
      { cards: [{ id: card0.id }] },
      { cards: [{ id: card0.id, theme: card0.theme }] },
      { cards: [{ id: card0.id, theme: card0.theme, tone: card0.tone }] },
      {
        cards: [{
          id: card0.id,
          theme: card0.theme,
          tone: card0.tone,
          emotionalPromise: card0.emotionalPromise,
        }],
      },
      { cards: [{ ...card0 }] },
      // next card opens → settles card0 tail
      { cards: [{ ...card0 }, { id: card1.id }] },
      { cards: [{ ...card0 }, { id: card1.id, coreConflict: card1.coreConflict }] },
      {
        cards: [{
          ...card0,
        }, {
          id: card1.id,
          coreConflict: card1.coreConflict,
          stakes: card1.stakes,
        }],
      },
      {
        cards: [{
          ...card0,
        }, {
          id: card1.id,
          coreConflict: card1.coreConflict,
          stakes: card1.stakes,
          protagonistEntryId: card1.protagonistEntryId,
        }],
      },
      {
        cards: [{
          ...card0,
        }, {
          id: card1.id,
          coreConflict: card1.coreConflict,
          stakes: card1.stakes,
          protagonistEntryId: card1.protagonistEntryId,
          opponentEntryIds: [card1.opponentEntryIds[0]],
        }],
      },
      { cards: [{ ...card0 }, { ...card1 }] },
      { cards: [{ ...card0 }, { ...card1 }, { id: card2.id }] },
      {
        cards: [{ ...card0 }, { ...card1 }, {
          id: card2.id,
          frontstage: card2.frontstage,
        }],
      },
      { cards: [{ ...card0 }, { ...card1 }, { ...card2 }] },
      { cards: [{ ...card0 }, { ...card1 }, { ...card2 }, { id: card3.id }] },
      {
        cards: [{ ...card0 }, { ...card1 }, { ...card2 }, {
          id: card3.id,
          finalImage: card3.finalImage,
        }],
      },
      { cards: [{ ...card0 }, { ...card1 }, { ...card2 }, { ...card3 }] },
    ]

    for (const step of steps) {
      for (const field of tracker.feed(step)) {
        seen.push(field.path)
      }
    }
    for (const field of tracker.flush()) {
      seen.push(field.path)
    }

    // Plan abbreviated "theme → tone → … → objective"; full leaf list includes
    // card `id` scalars and opponentEntryIds[i].
    expect(seen).toEqual([
      'cards[0].id',
      'cards[0].theme',
      'cards[0].tone',
      'cards[0].emotionalPromise',
      'cards[0].protagonistDirection',
      'cards[1].id',
      'cards[1].coreConflict',
      'cards[1].stakes',
      'cards[1].protagonistEntryId',
      'cards[1].opponentEntryIds[0]',
      'cards[1].opponentEntryIds[1]',
      'cards[2].id',
      'cards[2].frontstage',
      'cards[2].backstage',
      'cards[3].id',
      'cards[3].finalImage',
      'cards[3].objective',
    ])
    // 4+4+2+2+2+2+1 array tails? Count: 5 + 4 + 2 array = 11 for first two cards, +3 +3 = 17
    expect(seen).toHaveLength(17)
    expect(seen[0]).toBe('cards[0].id')
    expect(seen[1]).toBe('cards[0].theme')
    expect(seen[2]).toBe('cards[0].tone')
    expect(seen.at(-1)).toBe('cards[3].objective')
  })
})
