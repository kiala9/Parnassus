import { describe, expect, it } from 'vitest'
import { escapeCurrencyDollars, repairStreamingMarkdown } from './streaming-markdown'

describe('repairStreamingMarkdown', () => {
  it('closes an unclosed bold marker at the streaming tail', () => {
    expect(repairStreamingMarkdown('结论：**一致')).toBe('结论：**一致**')
  })

  it('closes an unclosed inline code span', () => {
    expect(repairStreamingMarkdown('调用 `readChapter')).toBe('调用 `readChapter`')
  })

  it('closes an unclosed code fence', () => {
    expect(repairStreamingMarkdown('```ts\nconst a = 1\n')).toBe('```ts\nconst a = 1\n\n```')
  })

  it('closes an unclosed tilde fence with the matching marker', () => {
    expect(repairStreamingMarkdown('~~~\ncode')).toBe('~~~\ncode\n~~~')
  })

  it('closes an odd inline-math dollar', () => {
    expect(repairStreamingMarkdown('公式 $x^2')).toBe('公式 $x^2$')
  })

  it('does NOT treat a currency dollar as an open math delimiter', () => {
    expect(repairStreamingMarkdown('价格 $12.5 元')).toBe('价格 $12.5 元')
  })

  it('ignores escaped dollars when counting math delimiters', () => {
    expect(repairStreamingMarkdown('价格是 \\$5')).toBe('价格是 \\$5')
  })

  it('leaves well-formed text byte-identical', () => {
    const wellFormed = '已完成 **加粗** `代码` $x^2$\n\n```\nblock\n```\n结束'
    expect(repairStreamingMarkdown(wellFormed)).toBe(wellFormed)
  })

  it('leaves plain prose without any markers untouched', () => {
    expect(repairStreamingMarkdown('普通文本，没有任何标记。')).toBe('普通文本，没有任何标记。')
  })

  it('only closes the fence when the tail is inside one (no inline repairs inside code)', () => {
    // The unclosed `**` sits inside the open fence → literal code, do not repair.
    expect(repairStreamingMarkdown('```\n**x')).toBe('```\n**x\n```')
  })

  it('ignores markers inside a closed fence when counting inline delimiters', () => {
    const text = '前文\n```\n**not bold**\n```\n后文'
    expect(repairStreamingMarkdown(text)).toBe(text)
  })

  it('returns empty input unchanged', () => {
    expect(repairStreamingMarkdown('')).toBe('')
  })
})

describe('escapeCurrencyDollars', () => {
  it('escapes a dollar immediately followed by a digit', () => {
    expect(escapeCurrencyDollars('价格 $12.5 元')).toBe('价格 \\$12.5 元')
  })

  it('escapes every currency dollar in one line', () => {
    expect(escapeCurrencyDollars('$100 和 $200')).toBe('\\$100 和 \\$200')
  })

  it('leaves math dollars (not followed by a digit) alone', () => {
    expect(escapeCurrencyDollars('公式 $x^2$ 与 $y$')).toBe('公式 $x^2$ 与 $y$')
  })

  it('leaves already-escaped dollars alone', () => {
    expect(escapeCurrencyDollars('已转义 \\$5')).toBe('已转义 \\$5')
  })

  it('does not escape inside inline code spans', () => {
    expect(escapeCurrencyDollars('`$5` 是代码')).toBe('`$5` 是代码')
  })

  it('does not escape inside fenced code blocks', () => {
    const text = '```\nprice = $5\n```\n外面 $6'
    expect(escapeCurrencyDollars(text)).toBe('```\nprice = $5\n```\n外面 \\$6')
  })

  it('leaves text without dollars untouched', () => {
    expect(escapeCurrencyDollars('没有美元符号')).toBe('没有美元符号')
  })
})
