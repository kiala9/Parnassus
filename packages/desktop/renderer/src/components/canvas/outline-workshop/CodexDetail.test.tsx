// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodexEntry } from '@muses/writing-contracts'
import { CodexDetail } from './CodexDetail.js'

const mockUseCodex = vi.fn()

vi.mock('./hooks/useCodex.js', () => ({
  useCodex: (bookId: string) => mockUseCodex(bookId),
}))

const characterEntry: CodexEntry = {
  id: 'codex:character:shen-yan',
  kind: 'character',
  name: '沈砚',
  version: 3,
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

beforeEach(() => {
  ;(globalThis as any).window.muses = {
    codex: {
      list: vi.fn(),
      read: vi.fn(),
      upsert: vi.fn(),
      delete: vi.fn(),
      seed: vi.fn(),
      onChange: vi.fn(),
    },
  }
  mockUseCodex.mockReturnValue({
    entries: [characterEntry],
    loading: false,
    error: null,
    reload: vi.fn(),
    upsert: vi.fn().mockResolvedValue(characterEntry),
    remove: vi.fn(),
    seed: vi.fn(),
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('CodexDetail', () => {
  it('renders dhead and dispatches character form stub', () => {
    render(<CodexDetail bookId="b1" entry={characterEntry} />)

    expect(screen.getByLabelText('词条名称')).toHaveValue('沈砚')
    expect(screen.getByText('character')).toBeInTheDocument()
    expect(screen.getByText('信封字段')).toBeInTheDocument()
    expect(document.querySelector('.codex-form-stub')).toBeInTheDocument()
  })

  it('calls upsert with entry input shape on save', async () => {
    const upsert = vi.fn().mockResolvedValue(characterEntry)
    mockUseCodex.mockReturnValue({
      entries: [characterEntry],
      loading: false,
      error: null,
      reload: vi.fn(),
      upsert,
      remove: vi.fn(),
      seed: vi.fn(),
    })

    render(<CodexDetail bookId="b1" entry={characterEntry} />)

    fireEvent.change(screen.getByLabelText('词条名称'), { target: { value: '沈砚·改' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'codex:character:shen-yan',
          kind: 'character',
          name: '沈砚·改',
        }),
      )
    })
  })

  it('hides save when codex IPC is unavailable', () => {
    ;(globalThis as any).window.muses = {}
    render(<CodexDetail bookId="b1" entry={characterEntry} />)

    expect(screen.queryByRole('button', { name: '保存' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '删除' })).toBeInTheDocument()
  })
})
