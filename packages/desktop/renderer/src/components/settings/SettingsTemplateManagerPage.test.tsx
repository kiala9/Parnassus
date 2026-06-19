// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { PromptTemplate, RoleBindings } from '../../../../shared/ipc-contract'
import type { BookshelfEntry } from '@muses/writing-contracts'
import type { BindingRow } from '../../hooks/use-template-manager'

const tpl = (id: string, label: string, kind: 'bundled' | 'editor-preset' | 'custom' = 'bundled', revision = 1): PromptTemplate => ({
  id,
  label,
  kind,
  filePath: `bundled/${id}.md`,
  body: '',
  revision,
  variables: [],
  updatedAt: '2026-06-01T00:00:00Z',
})

const roleBindings: RoleBindings = { system: 'system-default', plan: 'plan-mode', sideChat: 'side-chat' }

const book = (entryId: string, title: string): BookshelfEntry => ({
  entryId, bookId: `b-${entryId}`, path: `/tmp/${entryId}`, title,
  genre: '玄幻', platform: '起点', targetChapters: 300, chapterWordCount: 2000,
  createdAt: '2026-01-01T00:00:00Z', favorite: false, tags: [],
  lastOpenedAt: '2026-06-01T00:00:00Z', lastModifiedAt: '2026-06-01T00:00:00Z',
  totalChapters: 10, totalWords: 20000, hasBookBible: false, hasCodex: false,
  currentChapter: 10, status: 'available',
})

const bind: BindingRow = { entryId: 'e1', bookId: 'b1', enabledPromptIds: ['system-default'], updatedAt: '2026-06-01T00:00:00Z' }

const mockResult = {
  templates: [tpl('system-default', '系统默认'), tpl('plan-mode', '规划模式', 'editor-preset')],
  roleBindings,
  loading: false as boolean,
  error: null as string | null,
  refresh: vi.fn(),
  books: [book('e1', '书甲')],
  bindings: [bind],
  readRevisions: vi.fn().mockResolvedValue([]),
  restoreRevision: vi.fn().mockResolvedValue(undefined),
  updateVariables: vi.fn().mockResolvedValue(undefined),
  setBinding: vi.fn(),
  removeBinding: vi.fn(),
}

vi.mock('../../hooks/use-template-manager', () => ({
  useTemplateManager: () => mockResult,
}))

import { SettingsTemplateManagerPage } from './SettingsTemplateManagerPage'

afterEach(() => { cleanup() })

describe('SettingsTemplateManagerPage', () => {
  it('renders prompt list with labels', () => {
    render(<SettingsTemplateManagerPage />)
    // Both labels appear in the list items; detail header also shows the
    // active one, so use getAllByText and check >=1 match.
    expect(screen.getAllByText('系统默认').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('规划模式').length).toBeGreaterThanOrEqual(1)
  })

  it('filters list by search query', () => {
    render(<SettingsTemplateManagerPage />)
    fireEvent.change(screen.getByPlaceholderText(/搜索/), { target: { value: '规划' } })
    // '规划模式' still visible; '系统默认' filtered out of the list.
    // After filtering, the active selection may still show in the detail
    // header, so check the list body specifically.
    expect(screen.getAllByText('规划模式').length).toBeGreaterThanOrEqual(1)
    // The list item for 系统默认 is gone (only detail header might show it
    // if it was the active selection — but search filtered it out of the
    // list). Check the list doesn't contain it as a tm-item.
    const listItems = document.querySelectorAll('.tm-item-label')
    const labels = Array.from(listItems).map((el) => el.textContent)
    expect(labels).not.toContain('系统默认')
  })

  it('shows detail header with label + revision when a prompt is selected', async () => {
    render(<SettingsTemplateManagerPage />)
    // Default selection: system-default (roleBindings.system match).
    // Detail header shows the title + revision badge.
    await waitFor(() => expect(screen.getByText('v1 · 2026-06-01T00:00:00Z')).toBeTruthy())
  })

  it('shows 3 tab buttons', () => {
    render(<SettingsTemplateManagerPage />)
    expect(screen.getByText(/版本历史/)).toBeTruthy()
    expect(screen.getByText(/变量/)).toBeTruthy()
    expect(screen.getByText(/书绑定/)).toBeTruthy()
  })

  it('defaults to revisions tab', () => {
    render(<SettingsTemplateManagerPage />)
    // RevisionHistoryTab is rendered (wired in T3); check via its list class
    expect(document.querySelector('.tm-rev-list, .tm-rev-empty, .tm-rev-loading, .tm-rev-error')).toBeTruthy()
  })

  it('switches to variables tab on click', () => {
    render(<SettingsTemplateManagerPage />)
    fireEvent.click(screen.getByText(/变量/))
    // VariablesEditorTab is rendered (wired in T4)
    expect(document.querySelector('.tm-var-root, .tm-var-empty')).toBeTruthy()
  })

  it('switches to binding tab on click', () => {
    render(<SettingsTemplateManagerPage />)
    fireEvent.click(screen.getByText(/书绑定/))
    // BookBindingTab is rendered (wired in T5)
    expect(document.querySelector('.tm-bind-root, .tm-bind-empty')).toBeTruthy()
  })

  it('shows loading state', () => {
    vi.doMock('../../hooks/use-template-manager', () => ({
      useTemplateManager: () => ({ ...mockResult, loading: true }),
    }))
    // Since vi.mock is hoisted, we test via a re-render with overridden result
    const original = mockResult.loading
    mockResult.loading = true
    const { unmount } = render(<SettingsTemplateManagerPage />)
    expect(screen.getByText(/加载中/)).toBeTruthy()
    mockResult.loading = original
    unmount()
  })

  it('shows error state', () => {
    const original = mockResult.error
    mockResult.error = '加载失败'
    const { unmount } = render(<SettingsTemplateManagerPage />)
    expect(screen.getByText('加载失败')).toBeTruthy()
    mockResult.error = original
    unmount()
  })
})
