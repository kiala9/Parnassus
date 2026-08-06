import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Prompt, PromptMeta, PromptSurface, RoleBindings } from '../../../shared/ipc-contract'

export interface PromptsContextValue {
  prompts: Prompt[]
  roleBindings: RoleBindings
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
  update: (id: string, body: string, metaPatch?: Partial<Pick<PromptMeta, 'label' | 'desc' | 'group' | 'surface' | 'dispatch' | 'applyMode'>>) => Promise<Prompt>
  addCustom: (input: {
    kind: 'role' | 'editor-preset'
    label: string
    body: string
    role?: 'system' | 'plan' | 'sideChat'
    desc?: string
    group?: string
    surface?: PromptSurface
    dispatch?: 'rewrite' | 'compose'
    applyMode?: 'replace-selection' | 'insert-after-selection'
  }) => Promise<Prompt>
  deleteCustom: (id: string) => Promise<void>
  reset: (id: string) => Promise<Prompt>
  setRoleBinding: (role: 'system' | 'plan' | 'sideChat', promptId: string) => Promise<RoleBindings>
  revealInFolder: (id: string) => Promise<void>
}

const DEFAULT_BINDINGS: RoleBindings = {
  system: 'system-default',
  plan: 'plan-mode',
  sideChat: 'side-chat',
}

export const PromptsContext = createContext<PromptsContextValue>({
  prompts: [],
  roleBindings: DEFAULT_BINDINGS,
  loading: true,
  error: null,
  refresh: async () => {},
  update: async () => { throw new Error('PromptsContext: no provider') },
  addCustom: async () => { throw new Error('PromptsContext: no provider') },
  deleteCustom: async () => {},
  reset: async () => { throw new Error('PromptsContext: no provider') },
  setRoleBinding: async () => DEFAULT_BINDINGS,
  revealInFolder: async () => {},
})

export function PromptsProvider({ children }: { children: ReactNode }) {
  const [prompts, setPrompts] = useState<Prompt[]>([])
  const [roleBindings, setRoleBindings] = useState<RoleBindings>(DEFAULT_BINDINGS)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const r = await window.muses?.prompts.list()
      if (r) {
        setPrompts(r.prompts)
        setRoleBindings(r.roleBindings)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const off = window.muses?.events.onPromptsChanged(() => void refresh())
    return () => { off?.() }
  }, [refresh])

  const update = useCallback<PromptsContextValue['update']>(async (id, body, metaPatch) => {
    return window.muses!.prompts.update(id, body, metaPatch)
  }, [])

  const addCustom = useCallback<PromptsContextValue['addCustom']>(async (input) => {
    return window.muses!.prompts.addCustom(input)
  }, [])

  const deleteCustom = useCallback<PromptsContextValue['deleteCustom']>(async (id) => {
    await window.muses!.prompts.deleteCustom(id)
  }, [])

  const reset = useCallback<PromptsContextValue['reset']>(async (id) => {
    return window.muses!.prompts.reset(id)
  }, [])

  const setRoleBindingCb = useCallback<PromptsContextValue['setRoleBinding']>(async (role, promptId) => {
    return window.muses!.prompts.setRoleBinding(role, promptId)
  }, [])

  const revealInFolder = useCallback<PromptsContextValue['revealInFolder']>(async (id) => {
    await window.muses!.prompts.revealInFolder(id)
  }, [])

  const value: PromptsContextValue = useMemo(() => ({
    prompts,
    roleBindings,
    loading,
    error,
    refresh,
    update,
    addCustom,
    deleteCustom,
    reset,
    setRoleBinding: setRoleBindingCb,
    revealInFolder,
  }), [prompts, roleBindings, loading, error, refresh, update, addCustom, deleteCustom, reset, setRoleBindingCb, revealInFolder])

  return <PromptsContext.Provider value={value}>{children}</PromptsContext.Provider>
}

export function usePrompts(): PromptsContextValue {
  return useContext(PromptsContext)
}

export function useRolePrompts(): Prompt[] {
  const { prompts } = usePrompts()
  return useMemo(() => prompts.filter((p) => !p.surface && p.kind !== 'editor-preset' && (p.kind === 'bundled' || Boolean(p.role))), [prompts])
}

export function useEditorPresets(surface: PromptSurface = 'chapter'): Prompt[] {
  const { prompts } = usePrompts()
  return useMemo(
    () => prompts.filter((p) => {
      const effectiveSurface = p.surface
        ?? (p.kind === 'editor-preset' || (p.kind === 'custom' && !p.role) ? 'chapter' : undefined)
      return effectiveSurface === surface && !p.role
    }),
    [prompts, surface],
  )
}

export function useRoleBindings(): RoleBindings {
  return usePrompts().roleBindings
}
