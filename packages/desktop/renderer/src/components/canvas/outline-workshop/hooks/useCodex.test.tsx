// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import type { CodexEntry } from '@muses/writing-contracts'
import { useCodex } from './useCodex.js'

const entry: CodexEntry = {
  id: 'codex:glossary:g',
  kind: 'glossary',
  name: '暗影',
  version: 1,
  aliases: [],
  tags: [],
  status: 'active',
  links: [],
  source: 'manual',
  legacyKeys: [],
  createdAt: 't',
  updatedAt: 't',
  data: { fields: { 暗影: '网络' } },
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(window, 'muses', {
    value: {
      codex: {
        list: vi.fn().mockResolvedValue([entry]),
        upsert: vi.fn().mockResolvedValue(entry),
        delete: vi.fn().mockResolvedValue({ deleted: true, report: { internalDangling: [] } }),
        seed: vi.fn().mockResolvedValue({ seeded: 2 }),
        onChange: vi.fn().mockReturnValue(() => {}),
      },
    },
    writable: true,
    configurable: true,
  })
})

describe('useCodex', () => {
  it('loads entries on mount', async () => {
    const { result } = renderHook(() => useCodex('b'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.entries).toHaveLength(1)
  })

  it('upsert calls IPC', async () => {
    const { result } = renderHook(() => useCodex('b'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.upsert({ kind: 'glossary', name: 'x', data: { fields: {} } })
    })
    expect(window.muses?.codex.upsert).toHaveBeenCalledWith('b', expect.any(Object))
  })

  it('is inert when bookId is null', async () => {
    const { result } = renderHook(() => useCodex(null))
    expect(result.current.entries).toEqual([])
    expect(result.current.loading).toBe(false)
  })
})
