// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useProviders } from './use-providers'
import type { ProviderProfile, PresetProvider } from '../../../shared/ipc-contract'

interface Handlers {
  providerChanged?: (() => void) | undefined
}

function installMocks(initial: ProviderProfile[]): {
  handlers: Handlers
  list: ReturnType<typeof vi.fn>
  listPresets: ReturnType<typeof vi.fn>
  add: ReturnType<typeof vi.fn>
  remove: ReturnType<typeof vi.fn>
  setActive: ReturnType<typeof vi.fn>
  test: ReturnType<typeof vi.fn>
} {
  const handlers: Handlers = {}
  const list = vi.fn(() => Promise.resolve(initial))
  const listPresets = vi.fn(() => Promise.resolve([]))
  const add = vi.fn((p) => Promise.resolve(p))
  const remove = vi.fn(() => Promise.resolve())
  const setActive = vi.fn(() => Promise.resolve())
  const test = vi.fn(() => Promise.resolve({ ok: true, latencyMs: 10 }))

  ;(globalThis as Record<string, any>).window = globalThis.window ?? {}
  ;(globalThis.window as { muses?: any }).muses = {
    provider: { list, listPresets, add, remove, setActive, test },
    events: {
      onProviderChanged: (cb: () => void) => {
        handlers.providerChanged = cb
        return () => { handlers.providerChanged = undefined }
      },
    },
  }
  return { handlers, list, listPresets, add, remove, setActive, test }
}


function installMocksExtended(options: {
  current: any[]
  presets: any[]
}): {
  handlers: Handlers
  list: ReturnType<typeof vi.fn>
  listPresets: ReturnType<typeof vi.fn>
  addSpy: ReturnType<typeof vi.fn>
  updateSpy: ReturnType<typeof vi.fn>
  removeSpy: ReturnType<typeof vi.fn>
  setEnabledSpy: ReturnType<typeof vi.fn>
  addModelSpy: ReturnType<typeof vi.fn>
  updateModelSpy: ReturnType<typeof vi.fn>
  removeModelSpy: ReturnType<typeof vi.fn>
  testSpy: ReturnType<typeof vi.fn>
  testDraftSpy: ReturnType<typeof vi.fn>
  testAllSpy: ReturnType<typeof vi.fn>
  testModelSpy: ReturnType<typeof vi.fn>
  fetchModelsSpy: ReturnType<typeof vi.fn>
  // already listed above — but explicitly listed so tests can destructure
} {
  const handlers: Handlers = {}
  const list = vi.fn(() => Promise.resolve(options.current))
  const listPresets = vi.fn(() => Promise.resolve(options.presets))
  const addSpy = vi.fn((p) => Promise.resolve(p))
  const updateSpy = vi.fn((id, patch) => Promise.resolve({ id, ...patch }))
  const removeSpy = vi.fn(() => Promise.resolve())
  const setEnabledSpy = vi.fn(() => Promise.resolve())
  const addModelSpy = vi.fn((providerId, model) => Promise.resolve({ id: providerId, models: [model] }))
  const updateModelSpy = vi.fn((providerId, slug, patch) => Promise.resolve({ id: providerId, models: [{ slug, ...patch }] }))
  const removeModelSpy = vi.fn((providerId, slug) => Promise.resolve({ id: providerId, models: [] }))
  const testSpy = vi.fn(() => Promise.resolve({ ok: true, latencyMs: 10 }))
  const testDraftSpy = vi.fn(() => Promise.resolve({ ok: true, latencyMs: 10 }))
  const testAllSpy = vi.fn(() => Promise.resolve({}))
  const testModelSpy = vi.fn((_providerId: string, _modelSlug: string) => Promise.resolve({ ok: true, latencyMs: 10 }))
  const fetchModelsSpy = vi.fn((_input: any) =>
    Promise.resolve({ ok: true, models: [], latencyMs: 10 }),
  )

  ;(globalThis as Record<string, any>).window = globalThis.window ?? {}
  ;(globalThis.window as { muses?: any }).muses = {
    provider: {
      list,
      listPresets,
      add: addSpy,
      update: updateSpy,
      remove: removeSpy,
      setEnabled: setEnabledSpy,
      addModel: addModelSpy,
      updateModel: updateModelSpy,
      removeModel: removeModelSpy,
      test: testSpy,
      testDraft: testDraftSpy,
      testAll: testAllSpy,
      testModel: (providerId: string, modelSlug: string) => testModelSpy(providerId, modelSlug),
      fetchModels: (input: any) => fetchModelsSpy(input),
    },
    events: {
      onProviderChanged: (cb: () => void) => {
        handlers.providerChanged = cb
        return () => { handlers.providerChanged = undefined }
      },
    },
  }
  return {
    handlers,
    list,
    listPresets,
    addSpy,
    updateSpy,
    removeSpy,
    setEnabledSpy,
    addModelSpy,
    updateModelSpy,
    removeModelSpy,
    testSpy,
    testDraftSpy,
    testAllSpy,
    testModelSpy,
    fetchModelsSpy,
  }
}

describe('useProviders', () => {
  afterEach(() => {
    delete (globalThis.window as any).muses
  })

  // Pre-existing features (adapted to new return shapes)
  it('loads profiles on mount', async () => {
    const initialProfiles = [
      { id: 'p1', label: 'P1', kind: 'custom', baseURL: 'u', apiKeySource: 'manual', apiKey: '***', models: [], temperature: 0.7, isEnabled: false } as any
    ]
    installMocks(initialProfiles)
    const { result } = renderHook(() => useProviders())
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    // Note: the overhauled hook returns profiles, not providers
    expect(result.current.profiles).toEqual(initialProfiles)
  })

  it('add calls window.muses.provider.add and refreshes', async () => {
    const { list, add } = installMocks([])
    const { result } = renderHook(() => useProviders())
    await waitFor(() => expect(result.current.loading).toBe(false))
    
    const newProfile = { id: 'p2', label: 'P2' } as any
    await act(async () => {
      await result.current.add(newProfile)
    })
    expect(add).toHaveBeenCalledWith(newProfile)
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('remove calls window.muses.provider.remove and refreshes', async () => {
    const { list, remove } = installMocks([])
    const { result } = renderHook(() => useProviders())
    await waitFor(() => expect(result.current.loading).toBe(false))
    
    await act(async () => {
      await result.current.remove('p1')
    })
    expect(remove).toHaveBeenCalledWith('p1')
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('test calls window.muses.provider.test without refreshing', async () => {
    const { list, test } = installMocks([])
    const { result } = renderHook(() => useProviders())
    await waitFor(() => expect(result.current.loading).toBe(false))
    
    let testRes
    await act(async () => {
      testRes = await result.current.test('p1')
    })
    expect(test).toHaveBeenCalledWith('p1')
    expect(testRes).toEqual({ ok: true, latencyMs: 10 })
    expect(list).toHaveBeenCalledTimes(1)
  })

  // 4 new tests specified by plan Step 4.2
  it('exposes presets via list-presets IPC on mount', async () => {
    const { listPresets } = installMocksExtended({
      current: [],
      presets: [{ id: 'openai', label: 'OpenAI' }]
    })
    const { result } = renderHook(() => useProviders())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(listPresets).toHaveBeenCalled()
    expect(result.current.presets[0]?.id).toBe('openai')
  })

  it('refreshes when event:provider-changed fires', async () => {
    const { handlers, list } = installMocksExtended({ current: [], presets: [] })
    const { result } = renderHook(() => useProviders())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(list).toHaveBeenCalledTimes(1)
    act(() => { handlers.providerChanged?.() })
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
  })

  it('setEnabled calls window.muses.provider.setEnabled', async () => {
    const { setEnabledSpy } = installMocksExtended({
      current: [{ id: 'p1', label: 'P1', isEnabled: false }],
      presets: []
    })
    const { result } = renderHook(() => useProviders())
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => { await result.current.setEnabled('p1', true) })
    expect(setEnabledSpy).toHaveBeenCalledWith('p1', true)
  })

  it('addModel calls window.muses.provider.addModel', async () => {
    const { addModelSpy } = installMocksExtended({
      current: [{ id: 'p1', label: 'P1', models: [] }],
      presets: []
    })
    const { result } = renderHook(() => useProviders())
    await waitFor(() => expect(result.current.loading).toBe(false))
    const m = { slug: 'x', name: 'x', enabled: true }
    await act(async () => { await result.current.addModel('p1', m as any) })
    expect(addModelSpy).toHaveBeenCalledWith('p1', m)
  })

  it('testModel calls IPC bridge with providerId and modelSlug', async () => {
    const { testModelSpy } = installMocksExtended({ current: [], presets: [] })
    const { result } = renderHook(() => useProviders())
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => { await result.current.testModel('p1', 'gpt-5') })
    expect(testModelSpy).toHaveBeenCalledWith('p1', 'gpt-5')
  })

  it('fetchModels calls IPC bridge and returns result', async () => {
    const { fetchModelsSpy } = installMocksExtended({ current: [], presets: [] })
    const { result } = renderHook(() => useProviders())
    await waitFor(() => expect(result.current.loading).toBe(false))
    let out: any
    await act(async () => { out = await result.current.fetchModels({ kind: 'persisted', providerId: 'p1' }) })
    expect(fetchModelsSpy).toHaveBeenCalledWith({ kind: 'persisted', providerId: 'p1' })
    expect(out.ok).toBe(true)
  })
})
