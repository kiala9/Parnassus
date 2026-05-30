import { describe, it, expect } from 'vitest'
import { foldEditorAttachments } from '../sessions/fold-attachments'
import type { EditorAttach } from '../../shared/session'

const att = (over: Partial<EditorAttach> = {}): EditorAttach => ({
  kind: 'editor',
  selection: '林远站在崖边',
  context: '相关角色：林远 · protagonist',
  bookId: 'b1',
  chapter: 5,
  ...over,
})

describe('foldEditorAttachments', () => {
  it('returns the text unchanged when there are no attachments', () => {
    expect(foldEditorAttachments('帮我看看', undefined)).toBe('帮我看看')
    expect(foldEditorAttachments('帮我看看', [])).toBe('帮我看看')
  })

  it('appends a reference block with chapter, selection and context', () => {
    const out = foldEditorAttachments('点评一下这段', [att()])
    expect(out).toContain('点评一下这段')
    expect(out).toContain('【来自编辑器 · 第5章选段】')
    expect(out).toContain('林远站在崖边')
    expect(out).toContain('相关角色：林远 · protagonist')
  })

  it('includes the prompt label when present', () => {
    const out = foldEditorAttachments('x', [att({ promptLabel: '诚实评点' })])
    expect(out).toContain('· 诚实评点】')
  })

  it('omits the context section when context is empty', () => {
    const out = foldEditorAttachments('x', [att({ context: '' })])
    expect(out).not.toContain('相关上下文')
    expect(out).toContain('选中内容：')
  })

  it('folds multiple attachments', () => {
    const out = foldEditorAttachments('x', [
      att({ chapter: 1, selection: 'A' }),
      att({ chapter: 2, selection: 'B' }),
    ])
    expect(out).toContain('第1章')
    expect(out).toContain('第2章')
    expect(out).toContain('A')
    expect(out).toContain('B')
  })

  it('keeps the original text as the leading content', () => {
    const out = foldEditorAttachments('我的问题', [att()])
    expect(out.startsWith('我的问题')).toBe(true)
  })
})
