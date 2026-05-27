import { useCallback, useEffect, useState } from 'react'
import type { IpcRequest, IpcResponse, ProviderProfile, ModelEntry, PresetProvider, ProviderTestResult } from '../../../shared/ipc-contract'

export function useProviders() {
  const [profiles, setProfiles] = useState<ProviderProfile[]>([])
  const [presets, setPresets] = useState<PresetProvider[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [list, pres] = await Promise.all([
        window.muses?.provider.list() ?? Promise.resolve([] as ProviderProfile[]),
        window.muses?.provider.listPresets() ?? Promise.resolve([] as PresetProvider[]),
      ])
      setProfiles(list ?? [])
      setPresets(pres ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const off = window.muses?.events.onProviderChanged(() => void refresh())
    return () => { off?.() }
  }, [refresh])

  const add = useCallback(async (p: ProviderProfile) => {
    const out = await window.muses!.provider.add(p)
    await refresh()
    return out
  }, [refresh])

  const update = useCallback(async (id: string, patch: Partial<ProviderProfile>) => {
    const out = await window.muses!.provider.update(id, patch)
    await refresh()
    return out
  }, [refresh])

  const remove = useCallback(async (id: string) => {
    await window.muses!.provider.remove(id)
    await refresh()
  }, [refresh])

  const setEnabled = useCallback(async (id: string, enabled: boolean) => {
    await window.muses!.provider.setEnabled(id, enabled)
    await refresh()
  }, [refresh])

  const addModel = useCallback(async (providerId: string, model: ModelEntry) => {
    const out = await window.muses!.provider.addModel(providerId, model)
    await refresh()
    return out
  }, [refresh])

  const updateModel = useCallback(async (providerId: string, slug: string, patch: Partial<ModelEntry>) => {
    const out = await window.muses!.provider.updateModel(providerId, slug, patch)
    await refresh()
    return out
  }, [refresh])

  const removeModel = useCallback(async (providerId: string, slug: string) => {
    const out = await window.muses!.provider.removeModel(providerId, slug)
    await refresh()
    return out
  }, [refresh])

  const test = useCallback(async (providerId: string): Promise<ProviderTestResult> => {
    return window.muses!.provider.test(providerId)
  }, [])

  const testDraft = useCallback(async (profile: ProviderProfile): Promise<ProviderTestResult> => {
    return window.muses!.provider.testDraft(profile)
  }, [])

  const testAll = useCallback(async (): Promise<Record<string, ProviderTestResult>> => {
    const out = await window.muses!.provider.testAll()
    await refresh()
    return out
  }, [refresh])

  const testModel = useCallback(async (providerId: string, modelSlug: string): Promise<ProviderTestResult> => {
    return window.muses!.provider.testModel(providerId, modelSlug)
  }, [])

  const fetchModels = useCallback(async (input: IpcRequest['provider:fetch-models']): Promise<IpcResponse['provider:fetch-models']> => {
    return window.muses!.provider.fetchModels(input)
  }, [])

  // Convenience for legacy callers: hasActive = at least one enabled provider with at least one enabled model
  const hasActive = profiles.some(
    (p) => p.isEnabled && p.models.some((m) => m.enabled),
  )

  return {
    profiles, presets, loading, error, hasActive,
    refresh, add, update, remove, setEnabled,
    addModel, updateModel, removeModel,
    test, testDraft, testAll, testModel, fetchModels,
  }
}

