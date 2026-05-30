import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const handlers: Record<string, (...a: unknown[]) => unknown> = {}
vi.mock('electron', () => ({
  ipcMain: {
    handle: (ch: string, fn: (...a: unknown[]) => unknown) => {
      handlers[ch] = fn
    },
  },
}))

let root = ''
let bookId = 'b1'
const runtime = {
  characters: [{ id: 'c1', name: '林远', role: 'protagonist' }],
  hooks: [],
  summaries: [],
  bookBible: { storyFrame: '修真世界', volumeMap: '', bookRules: '灵气复苏' },
}
vi.mock('../book/book-manager', () => ({
  bookManager: {
    getCurrent: () => ({
      summary: { bookId, path: root },
      pipeline: { runtimeState: () => runtime },
    }),
  },
}))

const fakePrompt = { id: 'p1', body: '改写：{选区}\n角色：{相关角色}\n设定：{世界观}' }
vi.mock('../ipc/prompts-handlers', () => ({
  getPromptStore: () => ({
    get: async (id: string) => (id === 'p1' ? fakePrompt : null),
  }),
}))

import { wireEditorPromptHandlers } from '../ipc/editor-prompt-handlers'

const call = (input: unknown) =>
  (handlers['editor-prompt:assemble'] as (e: unknown, i: unknown) => Promise<{
    system: string
    user: string
    matchedCharacters: Array<{ id: string }>
  }>)(null, input)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ep-'))
  mkdirSync(join(root, '.swarm', 'chapters', '0001'), { recursive: true })
  writeFileSync(
    join(root, '.swarm', 'chapters', '0001', 'text.md'),
    '前情提要。林远站在崖边。这是选中段落。后文继续。',
    'utf-8',
  )
  bookId = 'b1'
  wireEditorPromptHandlers()
})

describe('editor-prompt:assemble handler', () => {
  it('assembles system + user with related characters and worldview', async () => {
    const r = await call({
      bookId: 'b1',
      promptId: 'p1',
      chapter: 1,
      selection: '这是选中段落',
    })
    expect(r.user).toContain('这是选中段落')
    expect(r.user).toContain('林远 · protagonist')
    expect(r.user).toContain('修真世界')
    expect(r.system.length).toBeGreaterThan(0)
    expect(r.matchedCharacters).toEqual([
      { id: 'c1', name: '林远', role: 'protagonist' },
    ])
  })

  it('throws when no active book matches the bookId', async () => {
    await expect(
      call({ bookId: 'other', promptId: 'p1', chapter: 1, selection: 'x' }),
    ).rejects.toThrow()
  })

  it('throws when the prompt is not found', async () => {
    await expect(
      call({ bookId: 'b1', promptId: 'nope', chapter: 1, selection: 'x' }),
    ).rejects.toThrow(/not found/)
  })
})
