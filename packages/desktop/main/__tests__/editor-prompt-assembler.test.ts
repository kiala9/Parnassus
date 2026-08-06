import { describe, it, expect } from 'vitest'
import {
  matchCharacters,
  renderCharacter,
  type MatchableCharacter,
} from '../prompts/character-matcher'
import {
  assembleEditorPrompt,
  DEFAULT_EDITOR_SYSTEM,
  DEFAULT_SYNOPSIS_SYSTEM,
  type AssembleDeps,
  type AssembleRuntime,
} from '../prompts/assembler'

const chars: MatchableCharacter[] = [
  { id: 'c1', name: '林远', role: 'protagonist', currentState: '受伤', currentLocation: '崖边', knownInfo: ['会御风', '欠债'] },
  { id: 'c2', name: '苏明', role: 'antagonist', currentState: '蛰伏' },
  { id: 'c3', name: '阿四', role: 'minor' },
]

describe('matchCharacters', () => {
  it('hits on name substring and sorts by role priority', () => {
    const out = matchCharacters('阿四看着林远，林远没说话', chars)
    expect(out.map((c) => c.id)).toEqual(['c1', 'c3']) // protagonist before minor
  })
  it('returns empty on zero hits', () => {
    expect(matchCharacters('无人出场', chars)).toEqual([])
  })
  it('respects topK', () => {
    const out = matchCharacters('林远 苏明 阿四', chars, { topK: 2 })
    expect(out.map((c) => c.id)).toEqual(['c1', 'c2'])
  })
  it('truncates to tokenBudget', () => {
    const out = matchCharacters('林远 苏明 阿四', chars, { tokenBudget: 1 })
    expect(out.length).toBe(1)
  })
})

describe('renderCharacter', () => {
  it('renders a compact single line with knownInfo', () => {
    expect(renderCharacter(chars[0]!)).toBe('林远 · protagonist · 受伤 · 崖边（会御风；欠债）')
  })
})

const runtime: AssembleRuntime = {
  characters: chars,
  hooks: [
    { status: 'planted', description: '神秘玉佩' },
    { status: 'paid_off', description: '旧账已清' },
  ],
  summaries: [{ chapter: 1, summary: '林远登场' }],
  // Author documents stay on bookBible; rules arrive pre-rendered from Codex.
  bookBible: { storyFrame: '修真世界', volumeMap: '第一卷：崛起' },
  worldRules: '灵气复苏',
}

function deps(body: string, over: Partial<AssembleDeps> = {}): AssembleDeps {
  return {
    loadPrompt: () => ({ body }),
    runtimeState: runtime,
    readChapterText: () => '前情提要。林远站在崖边。这是选中段落。后续内容继续。',
    ...over,
  }
}

describe('assembleEditorPrompt', () => {
  const base = { promptId: 'p', bookId: 'b', chapter: 1, selection: '这是选中段落' }

  it('fills selection, instruction, related chars/hooks and worldview', () => {
    const r = assembleEditorPrompt(
      { ...base, instruction: '更紧凑' },
      deps('改写：{选区}\n指令：{指令}\n角色：{相关角色}\n钩子：{相关钩子}\n设定：{世界观}'),
    )
    expect(r.user).toContain('这是选中段落')
    expect(r.user).toContain('更紧凑')
    expect(r.user).toContain('林远 · protagonist')
    expect(r.user).toContain('神秘玉佩')
    expect(r.user).not.toContain('旧账已清') // paid_off filtered out
    expect(r.user).toContain('修真世界')
    expect(r.user).toContain('灵气复苏')
    expect(r.matchedCharacters).toEqual([{ id: 'c1', name: '林远', role: 'protagonist' }])
  })

  it('resolves worldview subblocks', () => {
    const r = assembleEditorPrompt(base, deps('框架：{世界观.框架}｜规则：{世界观.规则}'))
    expect(r.user).toBe('框架：修真世界｜规则：灵气复苏')
  })

  it('fills 前文/后文 around the selection', () => {
    const r = assembleEditorPrompt(base, deps('前：{前文}=后：{后文}'))
    expect(r.user).toContain('前情提要。林远站在崖边。')
    expect(r.user).toContain('后续内容继续。')
  })

  it('assembles Synopsis context from the supplied document instead of a chapter file', () => {
    const documentText = '简介前文。这是简介选区。简介后文。'
    const r = assembleEditorPrompt({
      promptId: 'p',
      bookId: 'b',
      documentText,
      surface: 'synopsis',
      selection: '这是简介选区',
      range: {
        from: documentText.indexOf('这是简介选区'),
        to: documentText.indexOf('这是简介选区') + '这是简介选区'.length,
      },
    }, deps('前：{前文}=选：{选区}=后：{后文}'))

    expect(r.user).toContain('简介前文。')
    expect(r.user).toContain('选：这是简介选区')
    expect(r.user).toContain('简介后文。')
    expect(r.system).toBe(DEFAULT_SYNOPSIS_SYSTEM)
  })

  it('lets Attach independently remove optional context while keeping the working Synopsis', () => {
    const documentText = '当前简介全文'
    const r = assembleEditorPrompt({
      bookId: 'b', surface: 'synopsis', documentText,
      selection: '简介', attach: ['hooks'],
    }, deps('全文：{简介全文}\n角色：{相关角色}\n钩子：{相关钩子}\n设定：{世界观}'))
    expect(r.user).toContain('全文：当前简介全文')
    expect(r.user).toContain('钩子：神秘玉佩')
    expect(r.user).toContain('角色：\n')
    expect(r.user).toContain('设定：')
    expect(r.user).not.toContain('修真世界')
  })

  it('preserves unknown placeholders verbatim', () => {
    const r = assembleEditorPrompt(base, deps('保留 {未知占位} 原样'))
    expect(r.user).toBe('保留 {未知占位} 原样')
  })

  it('injects the default system when the prompt has none', () => {
    const r = assembleEditorPrompt(base, deps('{选区}'))
    expect(r.system).toBe(DEFAULT_EDITOR_SYSTEM)
  })

  it('uses a prompt-provided system when present', () => {
    const r = assembleEditorPrompt(base, { ...deps('{选区}'), loadPrompt: () => ({ body: '{选区}', system: '自定义系统' }) })
    expect(r.system).toBe('自定义系统')
  })

  it('degrades gracefully with a null runtime state', () => {
    const r = assembleEditorPrompt(base, { ...deps('角色[{相关角色}]世界[{世界观}]'), runtimeState: null })
    expect(r.user).toBe('角色[]世界[]')
    expect(r.matchedCharacters).toEqual([])
  })
})
