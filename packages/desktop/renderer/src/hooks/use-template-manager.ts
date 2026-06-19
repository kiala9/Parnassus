import { useCallback, useEffect, useState } from 'react'
import type { PromptRevision, PromptVariable, BookshelfEntry } from '@muses/writing-contracts'
import type { PromptTemplate, RoleBindings } from '../../../shared/ipc-contract'

export type BindingRow = { entryId: string; bookId: string; enabledPromptIds: string[]; updatedAt: string }

export interface UseTemplateManagerResult {
  templates: PromptTemplate[]
  roleBindings: RoleBindings
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
  books: BookshelfEntry[]
  bindings: BindingRow[]
  readRevisions: (promptId: string) => Promise<PromptRevision[]>
  restoreRevision: (promptId: string, revision: number) => Promise<void>
  updateVariables: (promptId: string, variables: PromptVariable[]) => Promise<void>
  setBinding: (entryId: string, bookId: string, enabledPromptIds: string[]) => Promise<void>
  removeBinding: (entryId: string) => Promise<void>
}

export function useTemplateManager(): UseTemplateManagerResult {
  const [templates, setTemplates] = useState<PromptTemplate[]>([])
  const [roleBindings, setRoleBindings] = useState<RoleBindings>({ system: 'system-default', plan: 'plan-mode', sideChat: 'side-chat' })
  const [books, setBooks] = useState<BookshelfEntry[]>([])
  const [bindings, setBindings] = useState<BindingRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [tpls, bk, bnd] = await Promise.all([
        window.muses?.prompts.listTemplates() ?? null,
        window.muses?.bookshelf.list() ?? [],
        window.muses?.promptBinding.list() ?? [],
      ])
      if (tpls) {
        setTemplates(tpls.prompts)
        setRoleBindings(tpls.roleBindings)
      }
      setBooks(bk)
      setBindings(bnd)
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

  const readRevisions = useCallback(async (promptId: string) => {
    return (await window.muses?.prompts.readRevisions(promptId)) ?? []
  }, [])
  const restoreRevision = useCallback(async (promptId: string, revision: number) => {
    await window.muses?.prompts.restoreRevision(promptId, revision)
    await refresh()
  }, [refresh])
  const updateVariables = useCallback(async (promptId: string, variables: PromptVariable[]) => {
    await window.muses?.prompts.updateTemplateVariables(promptId, variables)
    await refresh()
  }, [refresh])
  const setBinding = useCallback(async (entryId: string, bookId: string, enabledPromptIds: string[]) => {
    await window.muses?.promptBinding.set({ entryId, bookId, enabledPromptIds })
    await refresh()
  }, [refresh])
  const removeBinding = useCallback(async (entryId: string) => {
    await window.muses?.promptBinding.remove(entryId)
    await refresh()
  }, [refresh])

  return { templates, roleBindings, loading, error, refresh, books, bindings, readRevisions, restoreRevision, updateVariables, setBinding, removeBinding }
}
