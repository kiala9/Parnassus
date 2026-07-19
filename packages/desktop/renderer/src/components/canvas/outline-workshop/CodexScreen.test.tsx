// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodexEntry } from '@muses/writing-contracts'
import { CodexScreen } from './CodexScreen.js'

const mockUseCodex = vi.fn()

vi.mock('./hooks/useCodex.js', () => ({
  useCodex: (bookId: string) => mockUseCodex(bookId),
}))

type CharOverrides = Partial<
  Pick<CodexEntry, 'id' | 'revealChapter' | 'status' | 'version' | 'aliases'>
>

function char(name: string, overrides: CharOverrides = {}): CodexEntry {
  return {
    id: `codex:character:${name}`,
    kind: 'character',
    name,
    version: 1,
    aliases: [],
    tags: [],
    status: 'active',
    links: [],
    source: 'manual',
    legacyKeys: [],
    createdAt: 't',
    updatedAt: 't',
    data: { role: 'minor', knownInfo: [], unknownInfo: [], behavioralConstraints: [] },
    ...overrides,
  }
}

function rule(name: string, overrides: CharOverrides = {}): CodexEntry {
  return {
    id: `codex:world_rule:${name}`,
    kind: 'world_rule',
    name,
    version: 1,
    aliases: [],
    tags: [],
    status: 'active',
    links: [],
    source: 'manual',
    legacyKeys: [],
    createdAt: 't',
    updatedAt: 't',
    data: { ruleType: 'general', scope: 'universal', constraints: [] },
    ...overrides,
  }
}

function installMock(entries: CodexEntry[] = []) {
  mockUseCodex.mockReturnValue({
    entries,
    loading: false,
    error: null,
    reload: vi.fn(),
    upsert: vi.fn(),
    remove: vi.fn(),
    seed: vi.fn(),
  })
}

beforeEach(() => {
  installMock()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('CodexScreen', () => {
  it('groups entries by kind and selects on click', async () => {
    installMock([char('沈砚'), rule('气息上限')])
    render(<CodexScreen bookId="b1" bookTitle="观风者" onClose={() => {}} />)

    expect(await screen.findByText('角色')).toBeInTheDocument()
    expect(screen.getByText('世界规则')).toBeInTheDocument()
    fireEvent.click(screen.getByText('沈砚'))
    expect(screen.getByText('沈砚').closest('.codex-entry')).toHaveClass('on')
  })

  it('filters by search query', async () => {
    installMock([char('沈砚'), char('阿萝')])
    render(<CodexScreen bookId="b1" bookTitle="观风者" onClose={() => {}} />)

    await screen.findByText('沈砚')
    fireEvent.change(screen.getByPlaceholderText('搜索词条…'), { target: { value: '阿萝' } })

    await waitFor(() => {
      expect(screen.queryByText('沈砚')).not.toBeInTheDocument()
      expect(screen.getByText('阿萝')).toBeInTheDocument()
    })
  })

  it('shows reveal-lock when revealChapter > 0', async () => {
    installMock([char('老周', { revealChapter: 18, status: 'draft' })])
    render(<CodexScreen bookId="b1" bookTitle="观风者" onClose={() => {}} />)

    await screen.findByText('老周')
    expect(document.querySelector('.reveal-lock')).toBeInTheDocument()
  })

  it('shows empty state when there are no entries', async () => {
    installMock([])
    render(<CodexScreen bookId="b1" bookTitle="观风者" onClose={() => {}} />)

    expect(await screen.findByText('暂无秘典词条')).toBeInTheDocument()
    expect(screen.queryByText('选择左侧词条')).not.toBeInTheDocument()
  })

  it('shows detail when an entry is selected and empty prompt when not', async () => {
    installMock([char('沈砚')])
    render(<CodexScreen bookId="b1" bookTitle="观风者" onClose={() => {}} />)

    expect(await screen.findByText('选择左侧词条')).toBeInTheDocument()
    fireEvent.click(screen.getByText('沈砚'))

    await waitFor(() => {
      expect(screen.getByText('信封字段')).toBeInTheDocument()
      expect(screen.queryByText('选择左侧词条')).not.toBeInTheDocument()
    })
  })

  it('creates a new entry via header + when group is non-empty', async () => {
    const upsert = vi.fn().mockResolvedValue({
      id: 'codex:character:new',
      kind: 'character',
      name: '新词条',
      version: 1,
      aliases: [],
      tags: [],
      status: 'active',
      links: [],
      source: 'manual',
      legacyKeys: [],
      createdAt: 't',
      updatedAt: 't',
      data: { role: 'minor', knownInfo: [], unknownInfo: [], behavioralConstraints: [] },
    })
    mockUseCodex.mockReturnValue({
      entries: [char('沈砚')],
      loading: false,
      error: null,
      reload: vi.fn(),
      upsert,
      remove: vi.fn(),
      seed: vi.fn(),
    })

    render(<CodexScreen bookId="b1" bookTitle="观风者" onClose={() => {}} />)

    await screen.findByText('沈砚')
    fireEvent.click(screen.getByRole('button', { name: '新建角色' }))

    await waitFor(() => {
      expect(upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'character',
          name: '新词条',
        }),
        null,
      )
    })
    expect(upsert.mock.calls[0]?.[0]).not.toHaveProperty('version')
    expect(upsert.mock.calls[0]?.[1]).toBeNull()
  })
})
