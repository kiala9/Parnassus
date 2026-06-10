import { describe, expect, it } from 'vitest'
import type { EditOpCard } from './boards-view'
import { resolveOpAnchors } from './op-anchors'

function card(partial: Partial<EditOpCard> & Pick<EditOpCard, 'opId'>): EditOpCard {
  return {
    seq: 1,
    attemptId: 'att-2',
    state: 'applied',
    tool: 'replace_range',
    issueIds: [],
    summary: '',
    ...partial,
  }
}

describe('resolveOpAnchors', () => {
  it('excludes finish_revision and non-applied ops', () => {
    const anchors = resolveOpAnchors(
      [
        card({ opId: 'op-1', tool: 'finish_revision' }),
        card({ opId: 'op-2', state: 'failed' }),
        card({ opId: 'op-3', state: 'skipped' }),
        card({
          opId: 'op-4',
          newSnippet: '林秋缩在土坯墙下',
        }),
      ],
      ['雨水从窑顶裂缝滴下来', '林秋缩在土坯墙下，湿衣贴着背'],
    )
    expect(anchors.map((a) => a.card.opId)).toEqual(['op-4'])
  })

  it('locates by newSnippet text in the current lines, beating a stale lineStart', () => {
    const anchors = resolveOpAnchors(
      [
        card({
          opId: 'op-1',
          // stale baseline anchor: edits above shifted everything down
          range: { baselineRevision: 'sha256:a', charStart: 0, charEnd: 4, lineStart: 2, lineEnd: 2 },
          newSnippet: '火把光从窑口晃进来',
        }),
      ],
      ['雨水从窑顶裂缝滴下来', '点卯散后，赵四把他拽到廊下', '林秋缩在土坯墙下', '火把光从窑口晃进来，照到半截塌了的砖沿'],
    )
    expect(anchors[0]!.line).toBe(4)
  })

  it('strips the truncation ellipsis and matches by the first snippet line', () => {
    const anchors = resolveOpAnchors(
      [
        card({
          opId: 'op-1',
          newSnippet: '另一人啐了一口：“废窑里黑\n第二行不参与匹配…',
        }),
      ],
      ['第一行', '另一人啐了一口：“废窑里黑得很，谁先进？”'],
    )
    expect(anchors[0]!.line).toBe(2)
  })

  it('falls back to clamped lineStart when the snippet is absent (delete op)', () => {
    const anchors = resolveOpAnchors(
      [
        card({
          opId: 'op-1',
          tool: 'delete',
          range: { baselineRevision: 'sha256:a', charStart: 0, charEnd: 4, lineStart: 99, lineEnd: 99 },
        }),
      ],
      ['只有', '三行', '正文'],
    )
    expect(anchors[0]!.line).toBe(3)
  })

  it('falls back to lineStart when the snippet no longer matches', () => {
    const anchors = resolveOpAnchors(
      [
        card({
          opId: 'op-1',
          range: { baselineRevision: 'sha256:a', charStart: 0, charEnd: 4, lineStart: 2, lineEnd: 2 },
          newSnippet: '后续工具又改掉了这段文本',
        }),
      ],
      ['第一行', '第二行', '第三行'],
    )
    expect(anchors[0]!.line).toBe(2)
  })

  it('returns null line when there is neither snippet match nor lineStart', () => {
    const anchors = resolveOpAnchors(
      [card({ opId: 'op-1', tool: 'insert', newSnippet: '找不到的文本' })],
      ['第一行'],
    )
    expect(anchors[0]!.line).toBeNull()
  })

  it('handles null lines (snapshot still loading) via raw lineStart', () => {
    const anchors = resolveOpAnchors(
      [
        card({
          opId: 'op-1',
          range: { baselineRevision: 'sha256:a', charStart: 0, charEnd: 4, lineStart: 5, lineEnd: 5 },
          newSnippet: '任意',
        }),
      ],
      null,
    )
    expect(anchors[0]!.line).toBe(5)
  })
})
