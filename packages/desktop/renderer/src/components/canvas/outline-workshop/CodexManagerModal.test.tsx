// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodexEntry, CodexEntryInput } from '@muses/writing-contracts'
import { CodexManagerModal } from './CodexManagerModal.js'
import { clearWorkshopDirtyGuardForTesting } from './workshop-dirty-registry.js'

const existingEntry: CodexEntry = {
  id: 'codex:character:lin-qiu',
  kind: 'character',
  name: '林秋',
  version: 1,
  aliases: [],
  tags: [],
  status: 'active',
  links: [],
  source: 'manual',
  legacyKeys: [],
  createdAt: 't',
  updatedAt: 't',
  data: { role: 'protagonist', knownInfo: [], unknownInfo: [] },
}

function installCodexMock(entries: CodexEntry[] = [existingEntry]) {
  const list = vi.fn().mockResolvedValue(entries)
  const upsert = vi.fn().mockImplementation((_bookId: string, entry: CodexEntryInput) =>
    Promise.resolve({
      id: 'codex:character:new',
      version: 1,
      aliases: [],
      tags: [],
      status: 'active',
      links: [],
      source: 'manual',
      legacyKeys: [],
      createdAt: 't',
      updatedAt: 't',
      ...entry,
    }),
  )
  const remove = vi.fn().mockResolvedValue({ deleted: true })
  ;(globalThis as any).window.muses = {
    codex: {
      list,
      read: vi.fn(),
      upsert,
      delete: remove,
      seed: vi.fn().mockResolvedValue({ seeded: 0 }),
      onChange: vi.fn().mockReturnValue(() => {}),
    },
  }
  return { list, upsert, remove }
}

beforeEach(() => {
  installCodexMock()
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

afterEach(() => {
  clearWorkshopDirtyGuardForTesting()
  cleanup()
  vi.restoreAllMocks()
})

describe('CodexManagerModal', () => {
  it('lists entries and deletes an entry', async () => {
    const { remove } = installCodexMock()
    render(<CodexManagerModal bookId="book-1" bookTitle="测试书" onClose={vi.fn()} />)

    expect(await screen.findByText('林秋')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '删除 林秋' }))

    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith('book-1', 'codex:character:lin-qiu')
    })
  })

  it('creates a new entry through the entry modal', async () => {
    const { upsert } = installCodexMock([])
    render(<CodexManagerModal bookId="book-1" bookTitle="测试书" onClose={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: '新建词条' }))
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '新角色' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(upsert).toHaveBeenCalledWith(
        'book-1',
        expect.objectContaining({
          kind: 'character',
          name: '新角色',
        }),
      )
    })
    expect((upsert.mock.calls[0]?.[1] as CodexEntryInput & { id?: string }).id).toBeUndefined()
  })
})
