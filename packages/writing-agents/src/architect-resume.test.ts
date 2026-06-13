import { describe, expect, it } from 'vitest'
import { trimToCleanBoundary, buildResumePrefill } from './architect-resume'

describe('trimToCleanBoundary', () => {
  it('trims to last paragraph break when available past 50%', () => {
    const raw = '第一段内容。\n\n第二段内容。\n\n第三段开头写到一'
    const result = trimToCleanBoundary(raw)
    expect(result).toBe('第一段内容。\n\n第二段内容。')
  })

  it('falls back to Chinese period when no late paragraph break', () => {
    const raw = '这是一个很长的段落。第二句话。第三句写到一半'
    const result = trimToCleanBoundary(raw)
    expect(result).toBe('这是一个很长的段落。第二句话。')
  })

  it('handles exclamation and question marks', () => {
    const raw = '角色大喊道！然后他问了一个问题？接下来的内容被截'
    const result = trimToCleanBoundary(raw)
    expect(result).toBe('角色大喊道！然后他问了一个问题？')
  })

  it('returns raw when no clean boundary found', () => {
    const raw = '短文'
    expect(trimToCleanBoundary(raw)).toBe('短文')
  })

  it('returns empty string for empty input', () => {
    expect(trimToCleanBoundary('')).toBe('')
  })
})

describe('buildResumePrefill', () => {
  it('builds prefill with completed sections + trimmed partial', () => {
    const sections = {
      storyFrame: { status: 'complete' as const, content: 'Frame content' },
      volumeMap: { status: 'complete' as const, content: 'Volume content' },
      roles: { status: 'partial' as const, content: '角色描述。第一段写完了。\n\n第二段写到一半被截' },
      bookRules: { status: 'empty' as const, content: '' },
      pendingHooks: { status: 'empty' as const, content: '' },
    }
    const result = buildResumePrefill(sections)

    expect(result).toContain('=== SECTION: story_frame ===')
    expect(result).toContain('Frame content')
    expect(result).toContain('=== SECTION: volume_map ===')
    expect(result).toContain('Volume content')
    expect(result).toContain('=== SECTION: roles ===')
    expect(result).toContain('角色描述。第一段写完了。')
    expect(result).not.toContain('被截')
    expect(result).not.toContain('book_rules')
    expect(result).not.toContain('pending_hooks')
  })

  it('returns empty string when all sections are empty', () => {
    const sections = {
      storyFrame: { status: 'empty' as const, content: '' },
      volumeMap: { status: 'empty' as const, content: '' },
      roles: { status: 'empty' as const, content: '' },
      bookRules: { status: 'empty' as const, content: '' },
      pendingHooks: { status: 'empty' as const, content: '' },
    }
    expect(buildResumePrefill(sections)).toBe('')
  })
})
