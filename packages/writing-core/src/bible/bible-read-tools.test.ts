import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import {
  createBibleReadTools,
  DEFAULT_PAGE_CHARS,
  MAX_PAGE_CHARS,
  MIN_PAGE_CHARS,
} from './bible-read-tools'
import type { BibleContent } from './bible-types'

const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

afterEach(() => {
  warnSpy.mockClear()
})

afterAll(() => {
  warnSpy.mockRestore()
})

function bible(overrides: Partial<BibleContent> = {}): BibleContent {
  return {
    storyFrame: '世界设定',
    volumeMap: '卷纲',
    roles: '角色',
    bookRules: '规则',
    pendingHooks: '伏笔',
    ...overrides,
  }
}

describe('read_section tool', () => {
  it('returns full content for short sections', () => {
    const { execute } = createBibleReadTools(bible())

    const result = execute('read_section', { field: 'storyFrame' })

    expect(result.meta.complete).toBe(true)
    expect(result.meta.nextCursor).toBeUndefined()
    expect(result.content).toContain('世界设定')
    expect(result.meta.returnedChars).toBe(4)
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('read_section field=storyFrame cursor=0-4 firstRead=true'),
    )
  })

  it('paginates long sections with boundary snapping', () => {
    const longRoles = Array.from(
      { length: 20 },
      (_, i) => `### 角色${i + 1}\n\n这个角色的详细描述。${'细节'.repeat(100)}\n\n`,
    ).join('')
    const { execute } = createBibleReadTools(bible({ roles: longRoles }))

    const page1 = execute('read_section', { field: 'roles' })
    expect(page1.meta.complete).toBe(false)
    expect(page1.meta.nextCursor).toBeDefined()
    expect(page1.meta.returnedChars).toBeLessThanOrEqual(DEFAULT_PAGE_CHARS + 200)
    expect(page1.content).not.toMatch(/[^\n]$/)

    const page2 = execute('read_section', { field: 'roles', cursor: page1.meta.nextCursor })
    expect(page2.meta.cursorStart).toBe(page1.meta.nextCursor)
    expect(page2.content).toContain('complete=true')
  })

  it('snaps boundaries by paragraph before line before sentence punctuation', () => {
    const paragraphText = `${'段'.repeat(DEFAULT_PAGE_CHARS)}\n\n下一段`
    const lineText = `${'行'.repeat(DEFAULT_PAGE_CHARS)}\n下一行`
    const sentenceText = `${'句'.repeat(DEFAULT_PAGE_CHARS)}。下一句`

    const paragraph = createBibleReadTools(bible({ storyFrame: paragraphText })).execute(
      'read_section',
      { field: 'storyFrame' },
    )
    const line = createBibleReadTools(bible({ storyFrame: lineText })).execute('read_section', {
      field: 'storyFrame',
    })
    const sentence = createBibleReadTools(bible({ storyFrame: sentenceText })).execute(
      'read_section',
      { field: 'storyFrame' },
    )

    expect(paragraph.meta.cursorEnd).toBe(DEFAULT_PAGE_CHARS + 2)
    expect(line.meta.cursorEnd).toBe(DEFAULT_PAGE_CHARS + 1)
    expect(sentence.meta.cursorEnd).toBe(DEFAULT_PAGE_CHARS + 1)
  })

  it('rejects unknown field with error', () => {
    const { execute } = createBibleReadTools(bible())

    const result = execute('read_section', { field: 'nonexistent' })

    expect(result.content).toContain('ERROR')
    expect(result.meta.returnedChars).toBe(0)
  })

  it('rejects invalid cursor', () => {
    const { execute } = createBibleReadTools(bible())

    const negative = execute('read_section', { field: 'storyFrame', cursor: -1 })
    const overflow = execute('read_section', { field: 'storyFrame', cursor: 99 })

    expect(negative.content).toContain('ERROR')
    expect(overflow.content).toContain('ERROR')
  })

  it('clamps maxChars to bounds', () => {
    const longText = '字'.repeat(20_000)
    const { execute } = createBibleReadTools(bible({ storyFrame: longText }))

    const maxResult = execute('read_section', { field: 'storyFrame', maxChars: 100_000 })
    const minResult = execute('read_section', { field: 'storyFrame', maxChars: 1 })

    expect(maxResult.meta.returnedChars).toBeLessThanOrEqual(MAX_PAGE_CHARS + 200)
    expect(minResult.meta.returnedChars).toBeGreaterThanOrEqual(MIN_PAGE_CHARS)
  })

  it('renders meta header into content string', () => {
    const { execute } = createBibleReadTools(bible({ storyFrame: '测试内容' }))

    const result = execute('read_section', { field: 'storyFrame' })

    expect(result.content).toMatch(/\[read_section field=storyFrame/)
    expect(result.content).toContain('complete=true')
  })

  it('rejects unknown tools with an error result instead of crashing', () => {
    const { execute } = createBibleReadTools(bible())

    const result = execute('read_role', { field: 'roles' })

    expect(result.content).toContain('ERROR')
    expect(result.meta.complete).toBe(false)
  })

  it('RED: paginates an early-newline + long no-boundary section without zero-progress livelock', () => {
    // Bug pin (deepreviewer-tori review 2026-06-15, PD Phase 1).
    // snapToNaturalBoundary(text, targetEnd) does not receive cursorStart, and
    // its backward-snap branch can return cursorEnd <= cursorStart, yielding an
    // empty page whose nextCursor == cursor -> pagination livelock until the
    // surrounding tool-loop fail-closes on maxRounds. Trigger: a header line
    // then a long run with no newline/sentence boundary, model requests
    // maxChars=100 (MIN_PAGE_CHARS=100 < BOUNDARY_SCAN_CHARS=200, so minBackward
    // reaches before cursorStart and snaps onto the early '\n'). This is a
    // common Chinese web-novel shape ("标题\n" + a long paragraph). Turns GREEN
    // once read_section guarantees strictly-forward progress (cursorEnd >
    // cursorStart, falling back to a hard cut at requestedEnd).
    const section = `标题\n${'字'.repeat(5000)}`
    const { execute } = createBibleReadTools(bible({ storyFrame: section }))

    let cursor = 0
    let pages = 0
    let reachedComplete = false
    while (pages < 500) {
      const result = execute('read_section', { field: 'storyFrame', cursor, maxChars: 100 })
      expect(result.content).not.toContain('ERROR')
      // every page must make strictly-forward progress (no empty / zero-progress page)
      expect(result.meta.cursorEnd).toBeGreaterThan(cursor)
      expect(result.meta.returnedChars).toBeGreaterThan(0)
      pages += 1
      if (result.meta.complete) {
        reachedComplete = true
        break
      }
      expect(result.meta.nextCursor).toBeDefined()
      cursor = result.meta.nextCursor!
    }

    // Must terminate by reading to the end, not livelock until the 500-page cap.
    expect(reachedComplete).toBe(true)
  })
})
