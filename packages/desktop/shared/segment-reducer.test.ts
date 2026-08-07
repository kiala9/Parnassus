import { describe, expect, it } from 'vitest'
import type { ChatSegment } from './session'
import {
  appendStreamDelta,
  deriveThinkingTitle,
  dropTrailingThinking,
  withThinkingTitles,
  THINKING_TITLE_MAX_LEN,
} from './segment-reducer'

function toolCallSeg(toolCallId: string): ChatSegment {
  return {
    kind: 'toolCall',
    toolCallId,
    agent: 'orchestrator',
    summary: '读取设定圣经',
    args: {},
    state: 'done',
  }
}

describe('appendStreamDelta', () => {
  it('opens a new segment on the first delta', () => {
    expect(appendStreamDelta([], 'text', 'Hello')).toEqual([{ kind: 'text', text: 'Hello' }])
  })

  it('merges a same-kind delta into the trailing segment', () => {
    const segs = appendStreamDelta([], 'thinking', 'ana')
    expect(appendStreamDelta(segs, 'thinking', 'lyzing')).toEqual([
      { kind: 'thinking', text: 'analyzing' },
    ])
  })

  it('appends a new segment when the kind differs', () => {
    let segs = appendStreamDelta([], 'thinking', 'reason')
    segs = appendStreamDelta(segs, 'text', 'answer')
    expect(segs).toEqual([
      { kind: 'thinking', text: 'reason' },
      { kind: 'text', text: 'answer' },
    ])
  })

  it('treats a trailing toolCall/askQuestion segment as a merge barrier', () => {
    let segs: ChatSegment[] = [{ kind: 'text', text: 'before' }]
    segs = [...segs, toolCallSeg('c1')]
    segs = appendStreamDelta(segs, 'text', 'after')
    expect(segs).toEqual([
      { kind: 'text', text: 'before' },
      toolCallSeg('c1'),
      { kind: 'text', text: 'after' },
    ])
  })

  it('handles a multi-block delta sequence', () => {
    let segs: ChatSegment[] = []
    const deltas: Array<['text' | 'thinking', string]> = [
      ['thinking', '先'],
      ['thinking', '想'],
      ['text', '答'],
      ['thinking', '再想'],
      ['text', '补'],
      ['text', '充'],
    ]
    for (const [kind, delta] of deltas) segs = appendStreamDelta(segs, kind, delta)
    expect(segs).toEqual([
      { kind: 'thinking', text: '先想' },
      { kind: 'text', text: '答' },
      { kind: 'thinking', text: '再想' },
      { kind: 'text', text: '补充' },
    ])
  })

  it('ignores empty deltas (no new segment, no merge)', () => {
    const segs = appendStreamDelta([], 'text', 'x')
    expect(appendStreamDelta(segs, 'text', '')).toEqual([{ kind: 'text', text: 'x' }])
    expect(appendStreamDelta([], 'thinking', '')).toEqual([])
  })

  it('does not mutate the input array or the merged segment', () => {
    const first: ChatSegment[] = [{ kind: 'text', text: 'a' }]
    const next = appendStreamDelta(first, 'text', 'b')
    expect(first).toEqual([{ kind: 'text', text: 'a' }])
    expect(next).not.toBe(first)
    expect(next[0]).not.toBe(first[0])
  })
})

describe('appendStreamDelta parity (main fold vs renderer set-state)', () => {
  it('produces identical segments for an identical delta sequence', () => {
    const deltas: Array<['text' | 'thinking', string]> = [
      ['thinking', '分析'],
      ['thinking', '请求'],
      ['text', '好的'],
      ['thinking', '补充推理'],
      ['text', '结论'],
    ]

    // Main (session-handlers append): folds deltas into one array that is
    // persisted verbatim by finalizePendingAssistant.
    let mainSegs: ChatSegment[] = []
    for (const [kind, delta] of deltas) {
      mainSegs = appendStreamDelta(mainSegs, kind, delta)
    }

    // Renderer (use-session onChatStreaming): each event replaces the
    // per-message buffer entry via the state updater.
    let rendererSegs: ChatSegment[] = []
    for (const [kind, delta] of deltas) {
      const updater = (prev: ChatSegment[]) => appendStreamDelta(prev, kind, delta)
      rendererSegs = updater(rendererSegs)
    }

    expect(rendererSegs).toEqual(mainSegs)
  })
})

describe('deriveThinkingTitle', () => {
  it('uses the first non-empty line', () => {
    expect(deriveThinkingTitle('分析章节结构\n再检查伏笔')).toBe('分析章节结构')
  })

  it('skips leading empty / whitespace-only lines', () => {
    expect(deriveThinkingTitle('\n  \n真正的首行')).toBe('真正的首行')
  })

  it('returns undefined for empty or whitespace-only text', () => {
    expect(deriveThinkingTitle('')).toBeUndefined()
    expect(deriveThinkingTitle('   \n\t\n ')).toBeUndefined()
  })

  it('returns a short line verbatim (no ellipsis)', () => {
    const line = '短标题'
    expect(deriveThinkingTitle(line)).toBe(line)
    const exact = 'x'.repeat(THINKING_TITLE_MAX_LEN)
    expect(deriveThinkingTitle(exact)).toBe(exact)
  })

  it('cuts a long line at the first sentence/clause boundary', () => {
    expect(deriveThinkingTitle('先检查已有伏笔，再决定新伏笔的埋设位置和时机')).toBe('先检查已有伏笔')
  })

  it('hard-truncates a long line without a boundary, with an ellipsis', () => {
    const line = '这是一段没有任何标点符号分隔的超长思考内容需要被截断'
    const title = deriveThinkingTitle(line)
    expect(title).toBe(line.slice(0, THINKING_TITLE_MAX_LEN) + '…')
  })

  it('truncates when the first boundary lies beyond the limit', () => {
    const line = `${'很'.repeat(THINKING_TITLE_MAX_LEN + 5)}，后半句`
    const title = deriveThinkingTitle(line)
    expect(title).toBe('很'.repeat(THINKING_TITLE_MAX_LEN) + '…')
  })
})

describe('withThinkingTitles', () => {
  it('derives titles for untitled thinking segments at finalize', () => {
    const segs: ChatSegment[] = [
      { kind: 'thinking', text: '先理清需求\n再动手' },
      { kind: 'text', text: '回答' },
      { kind: 'thinking', text: '复查一遍' },
    ]
    expect(withThinkingTitles(segs)).toEqual([
      { kind: 'thinking', text: '先理清需求\n再动手', title: '先理清需求' },
      { kind: 'text', text: '回答' },
      { kind: 'thinking', text: '复查一遍', title: '复查一遍' },
    ])
  })

  it('preserves an existing title and never touches non-thinking segments', () => {
    const segs: ChatSegment[] = [
      { kind: 'thinking', text: '新内容', title: '既有标题' },
      toolCallSeg('c1'),
      { kind: 'text', text: 't' },
    ]
    expect(withThinkingTitles(segs)).toEqual(segs)
  })

  it('leaves an underivable (empty) thinking segment untitled', () => {
    const segs: ChatSegment[] = [{ kind: 'thinking', text: '  \n ' }]
    expect(withThinkingTitles(segs)).toEqual(segs)
  })
})

describe('dropTrailingThinking (Ship 5 rollback)', () => {
  it('drops a trailing run of thinking segments', () => {
    const segs: ChatSegment[] = [
      { kind: 'text', text: '答' },
      { kind: 'thinking', text: 't1' },
      { kind: 'thinking', text: 't2' },
    ]
    expect(dropTrailingThinking(segs)).toEqual([{ kind: 'text', text: '答' }])
  })

  it('leaves a trailing text segment untouched', () => {
    const segs: ChatSegment[] = [
      { kind: 'thinking', text: '想' },
      { kind: 'text', text: '答' },
    ]
    expect(dropTrailingThinking(segs)).toEqual(segs)
  })

  it('a trailing toolCall segment acts as a barrier (mixed tail untouched)', () => {
    const segs: ChatSegment[] = [
      { kind: 'thinking', text: '想' },
      toolCallSeg('c1'),
    ]
    expect(dropTrailingThinking(segs)).toEqual(segs)
  })

  it('drops only the trailing run — earlier thinking survives behind a text barrier', () => {
    const segs: ChatSegment[] = [
      { kind: 'thinking', text: '保留' },
      { kind: 'text', text: '答' },
      { kind: 'thinking', text: '丢弃' },
    ]
    expect(dropTrailingThinking(segs)).toEqual([
      { kind: 'thinking', text: '保留' },
      { kind: 'text', text: '答' },
    ])
  })

  it('handles empty and all-thinking inputs', () => {
    expect(dropTrailingThinking([])).toEqual([])
    expect(
      dropTrailingThinking([
        { kind: 'thinking', text: 'a' },
        { kind: 'thinking', text: 'b' },
      ]),
    ).toEqual([])
  })

  it('does not mutate the input array', () => {
    const segs: ChatSegment[] = [
      { kind: 'text', text: '答' },
      { kind: 'thinking', text: '想' },
    ]
    const next = dropTrailingThinking(segs)
    expect(segs).toHaveLength(2)
    expect(next).not.toBe(segs)
  })
})
