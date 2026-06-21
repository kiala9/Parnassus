import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildChapterPreview,
  resolveChapterTextSource,
} from './chapter-preview.js'

// bela #586 Fix C: the renderer must never construct chapter file paths.
// Main-side resolution handles padded/unpadded chapter dirs and the
// .swarm/drafts fallback. These helpers are pure (path computation +
// string normalization) and exported for direct unit testing.

describe('resolveChapterTextSource', () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'chapter-preview-resolve-'))
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it('returns the padded text.md path when present', async () => {
    const chaptersDir = join(tempDir, '.swarm', 'chapters', '0007')
    await mkdir(chaptersDir, { recursive: true })
    await writeFile(join(chaptersDir, 'text.md'), 'ch7 prose')

    const result = await resolveChapterTextSource(tempDir, 7)

    expect(result).not.toBeNull()
    expect(result?.source).toBe('chapter-text')
    expect(result?.absPath).toBe(join(chaptersDir, 'text.md'))
  })

  it('returns the unpadded text.md path when only that dir exists', async () => {
    const chaptersDir = join(tempDir, '.swarm', 'chapters', '7')
    await mkdir(chaptersDir, { recursive: true })
    await writeFile(join(chaptersDir, 'text.md'), 'ch7 unpadded')

    const result = await resolveChapterTextSource(tempDir, 7)

    expect(result).not.toBeNull()
    expect(result?.source).toBe('chapter-text')
    expect(result?.absPath).toBe(join(chaptersDir, 'text.md'))
  })

  it('prefers the padded text.md over the unpadded one when both exist', async () => {
    const paddedDir = join(tempDir, '.swarm', 'chapters', '0007')
    const unpaddedDir = join(tempDir, '.swarm', 'chapters', '7')
    await mkdir(paddedDir, { recursive: true })
    await mkdir(unpaddedDir, { recursive: true })
    await writeFile(join(paddedDir, 'text.md'), 'padded wins')
    await writeFile(join(unpaddedDir, 'text.md'), 'unpadded loses')

    const result = await resolveChapterTextSource(tempDir, 7)

    expect(result?.absPath).toBe(join(paddedDir, 'text.md'))
    expect(result?.source).toBe('chapter-text')
  })

  it('falls back to .swarm/drafts/NNNN/draft.md when no committed text exists', async () => {
    const draftDir = join(tempDir, '.swarm', 'drafts', '0042')
    await mkdir(draftDir, { recursive: true })
    await writeFile(join(draftDir, 'draft.md'), 'in-progress draft')

    const result = await resolveChapterTextSource(tempDir, 42)

    expect(result).not.toBeNull()
    expect(result?.source).toBe('draft')
    expect(result?.absPath).toBe(join(draftDir, 'draft.md'))
  })

  it('prefers committed text.md over the draft fallback when both exist', async () => {
    const chaptersDir = join(tempDir, '.swarm', 'chapters', '0042')
    const draftDir = join(tempDir, '.swarm', 'drafts', '0042')
    await mkdir(chaptersDir, { recursive: true })
    await mkdir(draftDir, { recursive: true })
    await writeFile(join(chaptersDir, 'text.md'), 'committed wins')
    await writeFile(join(draftDir, 'draft.md'), 'draft loses')

    const result = await resolveChapterTextSource(tempDir, 42)

    expect(result?.source).toBe('chapter-text')
    expect(result?.absPath).toBe(join(chaptersDir, 'text.md'))
  })

  it('returns null when neither committed text nor a draft is present', async () => {
    const result = await resolveChapterTextSource(tempDir, 99)
    expect(result).toBeNull()
  })

  it('returns null when chapter dirs exist but the text/draft files are missing', async () => {
    // Edge: empty dir on disk should still resolve to null, not crash.
    await mkdir(join(tempDir, '.swarm', 'chapters', '0001'), { recursive: true })
    await mkdir(join(tempDir, '.swarm', 'drafts', '0001'), { recursive: true })
    const result = await resolveChapterTextSource(tempDir, 1)
    expect(result).toBeNull()
  })
})

describe('buildChapterPreview', () => {
  it('returns trimmed text without ellipsis when under maxChars', () => {
    const result = buildChapterPreview('  short prose  ', 140)
    expect(result.text).toBe('short prose')
    expect(result.truncated).toBe(false)
  })

  it('preserves paragraph structure (blank-line boundaries) while collapsing in-paragraph whitespace', () => {
    const result = buildChapterPreview('first\n\n  second   third\n\nfourth', 140)
    // \n\n separates paragraphs; interior whitespace runs collapse to
    // a single space within each paragraph.
    expect(result.text).toBe('first\n\nsecond third\n\nfourth')
    expect(result.truncated).toBe(false)
  })

  it('drops empty paragraphs and preserves non-empty ones', () => {
    const result = buildChapterPreview('\n\nfirst\n\n\n   \n\nsecond\n\n', 140)
    expect(result.text).toBe('first\n\nsecond')
    expect(result.truncated).toBe(false)
  })

  it('collapses to a single paragraph when no blank-line break exists', () => {
    const result = buildChapterPreview('first\nsecond\nthird', 140)
    expect(result.text).toBe('first second third')
    expect(result.truncated).toBe(false)
  })

  it('appends ellipsis after the truncation cut which may land mid-paragraph', () => {
    // Two paragraphs, maxChars cuts inside the second one.
    const result = buildChapterPreview('第一段。\n\n第二段长文本', 8)
    expect(result.truncated).toBe(true)
    // codePoints: 第(1)一(2)段(3)。(4)\n(5)\n(6)第(7)二(8) → slice 8 + '…'
    expect(result.text).toBe('第一段。\n\n第二…')
  })

  it('slices by Unicode code point and appends ellipsis when truncated', () => {
    // 主角抵达山门 = 6 CJK code points. maxChars=3 → take first 3 + ellipsis.
    const result = buildChapterPreview('主角抵达山门', 3)
    expect(result.text).toBe('主角抵…')
    expect(result.truncated).toBe(true)
  })

  it('does not append ellipsis when the code-point count exactly matches maxChars', () => {
    const result = buildChapterPreview('abcde', 5)
    expect(result.text).toBe('abcde')
    expect(result.truncated).toBe(false)
  })

  it('counts CJK characters as one code point each (not bytes)', () => {
    // 5 CJK chars, maxChars=5 → exactly fits, no ellipsis.
    const result = buildChapterPreview('主角抵达山', 5)
    expect(result.text).toBe('主角抵达山')
    expect(result.truncated).toBe(false)
  })

  it('handles supplementary plane code points (CJK Ext B, emoji) as single units', () => {
    // U+20000 is a single code point but takes 2 UTF-16 units. for...of /
    // Array.from iterate by code point.
    const text = '\u{20000}\u{20001}\u{20002}\u{20003}\u{20004}'
    const result = buildChapterPreview(text, 3)
    expect(Array.from(result.text.replace('…', '')).length).toBe(3)
    expect(result.truncated).toBe(true)
  })

  it('returns empty text + truncated=false when the input is all whitespace', () => {
    const result = buildChapterPreview('   \n\t\n  ', 140)
    expect(result.text).toBe('')
    expect(result.truncated).toBe(false)
  })

  it('uses the supplied maxChars (no hidden default)', () => {
    const result = buildChapterPreview('abcdefghij', 4)
    expect(result.text).toBe('abcd…')
    expect(result.truncated).toBe(true)
  })

  // P8-1 Kanban full-text: the Kanban card shows the whole chapter body
  // in a scroll region, not a 140-char preview summary. The renderer
  // requests unlimited mode with maxChars = 0; buildChapterPreview must
  // return the full normalized text and never append an ellipsis.
  it('returns the full text without ellipsis when maxChars is 0 (unlimited mode)', () => {
    const long = '段落一。'.repeat(200) // 1000 code points, far over any cap
    const result = buildChapterPreview(long, 0)
    expect(result.truncated).toBe(false)
    expect(result.text).toBe(long)
    expect(result.text.endsWith('…')).toBe(false)
  })

  it('treats negative maxChars as unlimited too (defensive sentinel)', () => {
    const result = buildChapterPreview('主角抵达山门', -1)
    expect(result.truncated).toBe(false)
    expect(result.text).toBe('主角抵达山门')
  })

  it('still returns empty text when unlimited mode gets all-whitespace input', () => {
    const result = buildChapterPreview('   \n\t\n  ', 0)
    expect(result.text).toBe('')
    expect(result.truncated).toBe(false)
  })
})
