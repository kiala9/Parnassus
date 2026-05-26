import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Skill, SkillListItem, SkillMeta } from '../../../shared/ipc-contract'

export interface SkillsContextValue {
  list: SkillListItem[]
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
  get: (name: string) => Promise<Skill | null>
  update: (
    name: string,
    body: string,
    metaPatch?: Partial<Pick<SkillMeta, 'name' | 'description'>>,
  ) => Promise<Skill>
  addCustom: (input: { name: string; description: string; body: string }) => Promise<Skill>
  deleteCustom: (name: string) => Promise<void>
  setEnabled: (name: string, enabled: boolean) => Promise<Skill>
  revealInFolder: (name: string) => Promise<void>
}

const noProvider = (): never => { throw new Error('SkillsContext: no provider') }

export const SkillsContext = createContext<SkillsContextValue>({
  list: [],
  loading: true,
  error: null,
  refresh: async () => {},
  get: async () => null,
  update: async () => noProvider(),
  addCustom: async () => noProvider(),
  deleteCustom: async () => {},
  setEnabled: async () => noProvider(),
  revealInFolder: async () => {},
})

export function SkillsProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<SkillListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const items = await window.muses?.skills.list()
      if (items) setList(items)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const off = window.muses?.events.onSkillsChanged(() => void refresh())
    return () => { off?.() }
  }, [refresh])

  const get = useCallback<SkillsContextValue['get']>(async (name) => {
    if (!window.muses) return null
    try {
      return await window.muses.skills.get(name)
    } catch {
      return null
    }
  }, [])

  const update = useCallback<SkillsContextValue['update']>(async (name, body, metaPatch) => {
    return window.muses!.skills.update(name, body, metaPatch)
  }, [])

  const addCustom = useCallback<SkillsContextValue['addCustom']>(async (input) => {
    return window.muses!.skills.addCustom(input)
  }, [])

  const deleteCustom = useCallback<SkillsContextValue['deleteCustom']>(async (name) => {
    await window.muses!.skills.deleteCustom(name)
  }, [])

  const setEnabled = useCallback<SkillsContextValue['setEnabled']>(async (name, enabled) => {
    return window.muses!.skills.setEnabled(name, enabled)
  }, [])

  const revealInFolder = useCallback<SkillsContextValue['revealInFolder']>(async (name) => {
    await window.muses!.skills.revealInFolder(name)
  }, [])

  const value: SkillsContextValue = useMemo(() => ({
    list, loading, error, refresh, get, update, addCustom, deleteCustom, setEnabled, revealInFolder,
  }), [list, loading, error, refresh, get, update, addCustom, deleteCustom, setEnabled, revealInFolder])

  return <SkillsContext.Provider value={value}>{children}</SkillsContext.Provider>
}

export function useSkills(): SkillsContextValue {
  return useContext(SkillsContext)
}
