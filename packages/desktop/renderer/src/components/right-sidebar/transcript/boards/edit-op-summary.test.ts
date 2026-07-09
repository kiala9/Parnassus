import { describe, expect, it } from 'vitest'
import type { EditOpCard } from './boards-view'
import { TRIM_PUNCT, summarizeOp } from './edit-op-summary'

const base = (over: Partial<EditOpCard> = {}): EditOpCard => ({
  opId: 'op-1',
  seq: 1,
  attemptId: 'attempt-1',
  state: 'applied',
  tool: 'replace_range',
  issueIds: ['issue-ps-001'],
  summary: 'test',
  ...over,
})

describe('TRIM_PUNCT', () => {
  it('includes CJK book quotes and common punctuation', () => {
    for (const ch of ['「', '」', '『', '』', '。', '，', '…', '—', '·']) {
      expect(TRIM_PUNCT.includes(ch), `missing ${ch}`).toBe(true)
    }
  })
})

describe('summarizeOp · replace_range (spec §5.1 table)', () => {
  it('1: 不是人声 — del mid, ins pure punct suppressed', () => {
    const s = summarizeOp(
      base({
        oldSnippet:
          '墙内传来一声短促的空响。\n\n不是人声。像多年封住的坛腹被风擦过。',
        newSnippet: '墙内传来一声短促的空响，像多年封住的坛腹被风擦过。',
      }),
    )
    expect(s.expandable).toBe(true)
    expect(s.pills).toEqual([
      {
        kind: 'del',
        text: '不是人声',
        full: '不是人声',
        truncated: false,
      },
    ])
  })

  it('2: 夜坛 — no trailing periods on either pill', () => {
    const s = summarizeOp(
      base({
        oldSnippet: '中间缺了一大片。\n\n夜坛。',
        newSnippet: '中间缺了一大片。那是夜坛的残纹。',
      }),
    )
    expect(s.expandable).toBe(true)
    expect(s.pills.map((p) => ({ kind: p.kind, text: p.text }))).toEqual([
      { kind: 'del', text: '夜坛' },
      { kind: 'ins', text: '那是夜坛的残纹' },
    ])
  })

  it('3: 坛 → 夜坛', () => {
    const s = summarizeOp(
      base({
        oldSnippet: '坛。',
        newSnippet: '夜坛。',
      }),
    )
    expect(s.pills.map((p) => ({ kind: p.kind, text: p.text }))).toEqual([
      { kind: 'del', text: '坛' },
      { kind: 'ins', text: '夜坛' },
    ])
  })

  it('4: suffix cap — 他 → 他他 yields +他 (not empty pills)', () => {
    const s = summarizeOp(
      base({
        oldSnippet: '他',
        newSnippet: '他他',
      }),
    )
    expect(s.pills).toEqual([
      { kind: 'ins', text: '他', full: '他', truncated: false },
    ])
  })

  it('5: 「夜坛」→ 夜坛 — both mids empty after TRIM_PUNCT', () => {
    const s = summarizeOp(
      base({
        oldSnippet: '「夜坛」',
        newSnippet: '夜坛',
      }),
    )
    expect(s.pills).toEqual([])
    expect(s.expandable).toBe(true)
  })

  it('replace expandable is always true even when mid is long/truncated', () => {
    const long = '甲'.repeat(40)
    const s = summarizeOp(
      base({
        oldSnippet: long,
        newSnippet: '乙'.repeat(40),
      }),
    )
    expect(s.expandable).toBe(true)
    expect(s.pills.length).toBe(2)
    expect(s.pills[0]!.truncated).toBe(true)
    expect(s.pills[0]!.text.endsWith('…')).toBe(true)
    expect(s.pills[0]!.full).toBe(long)
  })
})

describe('summarizeOp · delete / insert', () => {
  it('delete ≤24 without error → not expandable, pill is full text', () => {
    const full = '风从坛口灌进来。'
    const { newSnippet: _n, ...del } = {
      ...base({ tool: 'delete' }),
      oldSnippet: full,
    }
    const s = summarizeOp(del)
    expect(s.expandable).toBe(false)
    expect(s.pills).toEqual([
      { kind: 'del', text: full, full, truncated: false },
    ])
  })

  it('delete ≤24 with error → expandable so error is reachable', () => {
    const full = '脚步声远了。'
    const { newSnippet: _n, ...del } = {
      ...base({
        tool: 'delete',
        state: 'failed',
        error: { code: 'old_text_mismatch', message: 'x' },
      }),
      oldSnippet: full,
    }
    const s = summarizeOp(del)
    expect(s.expandable).toBe(true)
    expect(s.pills[0]!.truncated).toBe(false)
  })

  it('insert >24 → truncated text, full preserved, expandable', () => {
    const full =
      '苏晴抬眼看了看药摊，又把目光落回自己的鞋尖，像什么也没发生。'
    expect([...full].length).toBeGreaterThan(24)
    const { oldSnippet: _o, ...ins } = {
      ...base({ tool: 'insert' }),
      newSnippet: full,
    }
    const s = summarizeOp(ins)
    expect(s.expandable).toBe(true)
    expect(s.pills).toHaveLength(1)
    expect(s.pills[0]!.kind).toBe('ins')
    expect(s.pills[0]!.truncated).toBe(true)
    expect(s.pills[0]!.full).toBe(full)
    expect(s.pills[0]!.text).toBe([...full].slice(0, 24).join('') + '…')
  })

  it('counts code points (emoji not split)', () => {
    // 23 chars + one emoji (1 code point) + 1 = 25 code points → truncate
    const full = '甲'.repeat(23) + '😀' + '乙'
    expect([...full].length).toBe(25)
    const { oldSnippet: _o, ...ins } = {
      ...base({ tool: 'insert' }),
      newSnippet: full,
    }
    const s = summarizeOp(ins)
    expect(s.pills[0]!.truncated).toBe(true)
    expect(s.pills[0]!.text).toBe([...full].slice(0, 24).join('') + '…')
    // slice is by code point: kept head has exactly 24 cps (emoji intact)
    const head = s.pills[0]!.text.replace(/…$/, '')
    expect([...head].length).toBe(24)
    expect([...head].includes('😀')).toBe(true)
  })
})

describe('summarizeOp · finish_revision', () => {
  it('returns empty pills and not expandable (caller routes elsewhere)', () => {
    const s = summarizeOp(base({ tool: 'finish_revision', issueIds: ['a', 'b'] }))
    expect(s.pills).toEqual([])
    expect(s.expandable).toBe(false)
  })
})
