// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useTemplateManager, type BindingRow } from './use-template-manager'
import type { PromptTemplate, RoleBindings } from '../../../shared/ipc-contract'
import type { PromptRevision, PromptVariable, BookshelfEntry } from '@muses/writing-contracts'

const tpl = (id: string, label: string, revision = 1): PromptTemplate => ({
  id,
  label,
  kind: 'bundled',
  filePath: `bundled/${id}.md`,
  body: '',
  revision,
  variables: [],
  updatedAt: '2026-06-01T00:00:00Z',
})

const book = (entryId: string, bookId: string, title: string): BookshelfEntry => ({
  entryId,
  bookId,
  path: `/tmp/${bookId}`,
  title,
  genre: '玄幻',
  platform: '起点',
  targetChapters: 300,
  chapterWordCount: 2000,
  createdAt: '2026-01-01T00:00:00Z',
  favorite: false,
  tags: [],
  lastOpenedAt: '2026-06-01T00:00:00Z',
  lastModifiedAt: '2026-06-01T00:00:00Z',
  totalChapters: 10,
  totalWords: 20000,
  hasBookBible: false,
  hasCodex: false,
  currentChapter: 10,
  status: 'available',
})

const bind: BindingRow = { entryId: 'e1', bookId: 'b1', enabledPromptIds: ['p1'], updatedAt: '2026-06-01T00:00:00Z' }

const rev: PromptRevision = { revision: 1, body: 'body', changedAt: '2026-06-01T00:00:00Z', trigger: 'manual' }

const roleBindings: RoleBindings = { system: 'system-default', plan: 'plan-mode', sideChat: 'side-chat' }

let promptsChangedCb: (() => void) | null = null

function installMocks(opts: {
  templates?: PromptTemplate[]
  books?: BookshelfEntry[]
  bindings?: BindingRow[]
  rejectListTemplates?: boolean
}) {
  const listTemplates = vi.fn().mockResolvedValue(
    opts.rejectListTemplates
      ? Promise.reject(new Error('list failed'))
      : { prompts: opts.templates ?? [tpl('p1', '系统默认'), tpl('p2', '规划模式')], roleBindings },
  )
  const listBooks = vi.fn().mockResolvedValue(opts.books ?? [book('e1', 'b1', '甲')])
  const listBindings = vi.fn().mockResolvedValue(opts.bindings ?? [bind])
  const readRevisions = vi.fn().mockResolvedValue([rev])
  const restoreRevision = vi.fn().mockResolvedValue(undefined)
  const updateTemplateVariables = vi.fn().mockResolvedValue(undefined)
  const promptBindingSet = vi.fn().mockResolvedValue(undefined)
  const promptBindingRemove = vi.fn().mockResolvedValue(undefined)

  Object.defineProperty(window, 'muses', {
    value: {
      prompts: { listTemplates, readRevisions, restoreRevision, updateTemplateVariables },
      bookshelf: { list: listBooks },
      promptBinding: { list: listBindings, set: promptBindingSet, remove: promptBindingRemove },
      events: {
        onPromptsChanged: (cb: () => void) => {
          promptsChangedCb = cb
          return () => { promptsChangedCb = null }
        },
      },
    },
    writable: true,
    configurable: true,
  })

  return { listTemplates, listBooks, listBindings, readRevisions, restoreRevision, updateTemplateVariables, promptBindingSet, promptBindingRemove }
}

afterEach(() => {
  delete (window as unknown as { muses?: unknown }).muses
  promptsChangedCb = null
})

describe('useTemplateManager', () => {
  it('loads templates, books, and bindings on mount', async () => {
    installMocks({
      templates: [tpl('p1', '甲'), tpl('p2', '乙')],
      books: [book('e1', 'b1', '书甲')],
      bindings: [bind],
    })
    const { result } = renderHook(() => useTemplateManager())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.templates.map((t) => t.id)).toEqual(['p1', 'p2'])
    expect(result.current.books).toHaveLength(1)
    expect(result.current.bindings).toHaveLength(1)
    expect(result.current.roleBindings.system).toBe('system-default')
  })

  it('readRevisions calls IPC and returns revisions', async () => {
    const mocks = installMocks({})
    const { result } = renderHook(() => useTemplateManager())
    await waitFor(() => expect(result.current.loading).toBe(false))
    const revs = await result.current.readRevisions('p1')
    expect(mocks.readRevisions).toHaveBeenCalledWith('p1')
    expect(revs).toHaveLength(1)
  })

  it('restoreRevision calls IPC then refreshes', async () => {
    const mocks = installMocks({})
    const { result } = renderHook(() => useTemplateManager())
    await waitFor(() => expect(result.current.loading).toBe(false))
    mocks.listTemplates.mockClear()
    await act(async () => {
      await result.current.restoreRevision('p1', 2)
    })
    expect(mocks.restoreRevision).toHaveBeenCalledWith('p1', 2)
    expect(mocks.listTemplates).toHaveBeenCalled()
  })

  it('updateVariables calls IPC then refreshes', async () => {
    const mocks = installMocks({})
    const { result } = renderHook(() => useTemplateManager())
    await waitFor(() => expect(result.current.loading).toBe(false))
    mocks.listTemplates.mockClear()
    const variables: PromptVariable[] = [{ name: '选区', required: true }]
    await act(async () => {
      await result.current.updateVariables('p1', variables)
    })
    expect(mocks.updateTemplateVariables).toHaveBeenCalledWith('p1', variables)
    expect(mocks.listTemplates).toHaveBeenCalled()
  })

  it('setBinding calls promptBinding.set', async () => {
    const mocks = installMocks({})
    const { result } = renderHook(() => useTemplateManager())
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.setBinding('e1', 'b1', ['p1', 'p2'])
    })
    expect(mocks.promptBindingSet).toHaveBeenCalledWith({ entryId: 'e1', bookId: 'b1', enabledPromptIds: ['p1', 'p2'] })
  })

  it('removeBinding calls promptBinding.remove', async () => {
    const mocks = installMocks({})
    const { result } = renderHook(() => useTemplateManager())
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.removeBinding('e1')
    })
    expect(mocks.promptBindingRemove).toHaveBeenCalledWith('e1')
  })

  it('sets error when listTemplates rejects', async () => {
    installMocks({ rejectListTemplates: true })
    const { result } = renderHook(() => useTemplateManager())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.error).toBeTruthy()
  })

  it('refreshes when onPromptsChanged fires', async () => {
    const mocks = installMocks({ templates: [tpl('p1', '甲')] })
    const { result } = renderHook(() => useTemplateManager())
    await waitFor(() => expect(result.current.loading).toBe(false))
    mocks.listTemplates.mockResolvedValue({ prompts: [tpl('p1', '甲'), tpl('p2', '乙')], roleBindings })
    act(() => { promptsChangedCb?.() })
    await waitFor(() => expect(result.current.templates).toHaveLength(2))
  })
})
