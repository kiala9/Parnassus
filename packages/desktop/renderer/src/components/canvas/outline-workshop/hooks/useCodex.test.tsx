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
        seed: vi.fn().mockResolvedValue({
          ok: true,
          seeded: 2,
          patched: 0,
          markedSeeded: true,
        }),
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

  it('upsert create passes expectedVersion null', async () => {
    const { result } = renderHook(() => useCodex('b'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.upsert({ kind: 'glossary', name: 'x', data: { fields: {} } }, null)
    })
    expect(window.muses?.codex.upsert).toHaveBeenCalledWith(
      'b',
      expect.any(Object),
      null,
    )
  })

  it('upsert update passes the version actually supplied (no lookup)', async () => {
    const { result } = renderHook(() => useCodex('b'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.upsert(
        {
          id: entry.id,
          kind: 'glossary',
          name: '暗影·改',
          data: { fields: { 暗影: '网络' } },
        },
        entry.version,
      )
    })
    expect(window.muses?.codex.upsert).toHaveBeenCalledWith(
      'b',
      expect.objectContaining({ id: entry.id, name: '暗影·改' }),
      1,
    )
  })

  it('is inert when bookId is null', async () => {
    const { result } = renderHook(() => useCodex(null))
    expect(result.current.entries).toEqual([])
    expect(result.current.loading).toBe(false)
  })

  it('seed ok:true returns seeded and reloads', async () => {
    const { result } = renderHook(() => useCodex('b'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    let seeded = -1
    await act(async () => {
      seeded = await result.current.seed()
    })
    expect(seeded).toBe(2)
    expect(window.muses?.codex.seed).toHaveBeenCalledWith('b')
    expect(window.muses?.codex.list).toHaveBeenCalled()
    expect(result.current.error).toBeNull()
  })

  it('seed ok:false sets error and throws — no false success', async () => {
    vi.mocked(window.muses!.codex.seed).mockResolvedValueOnce({
      ok: false,
      seeded: 0,
      patched: 0,
      markedSeeded: false,
      error: 'blocked',
      code: 'seed_blocked',
    })
    const { result } = renderHook(() => useCodex('b'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    const listCallsAfterMount = vi.mocked(window.muses!.codex.list).mock.calls.length
    await act(async () => {
      await expect(result.current.seed()).rejects.toThrow(/blocked/)
    })
    expect(result.current.error).toBe('blocked')
    // Must not reload on failure (would look like success side-effect)
    expect(vi.mocked(window.muses!.codex.list).mock.calls.length).toBe(listCallsAfterMount)
  })

  it('remove passes expectedVersion to IPC (no lookup)', async () => {
    const { result } = renderHook(() => useCodex('b'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.remove(entry.id, entry.version)
    })
    expect(window.muses?.codex.delete).toHaveBeenCalledWith('b', entry.id, 1)
  })

  it('hides status=archived entries from the active list (post-delete reload)', async () => {
    const archived: CodexEntry = { ...entry, id: 'codex:glossary:gone', status: 'archived', version: 2 }
    vi.mocked(window.muses!.codex.list).mockResolvedValue([entry, archived])
    const { result } = renderHook(() => useCodex('b'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.entries).toEqual([entry])
    expect(result.current.entries.every((e) => e.status !== 'archived')).toBe(true)
  })

  it('after delete+reload, archived survivor stays hidden while version was still sent', async () => {
    const { result } = renderHook(() => useCodex('b'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.entries).toHaveLength(1)

    // Main routes delete → OCC archive; subsequent list returns archived row.
    vi.mocked(window.muses!.codex.list).mockResolvedValue([
      { ...entry, status: 'archived', version: entry.version + 1 },
    ])
    await act(async () => {
      await result.current.remove(entry.id, entry.version)
    })
    expect(window.muses?.codex.delete).toHaveBeenCalledWith('b', entry.id, entry.version)
    expect(result.current.entries).toEqual([])
  })
})
