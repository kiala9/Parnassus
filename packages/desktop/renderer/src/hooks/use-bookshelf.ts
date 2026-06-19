import { useCallback, useEffect, useState } from 'react'
import type { BookshelfEntry } from '@muses/writing-contracts'

export type BookshelfSortKey = 'lastOpenedAt' | 'title' | 'createdAt'

export interface UseBookshelfResult {
  entries: BookshelfEntry[]
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
  updateMeta: (
    entryId: string,
    patch: {
      favorite?: boolean
      tags?: string[]
      coverAccent?: string
      customCoverPath?: string
      sortOrder?: number
    },
  ) => Promise<BookshelfEntry | null>
  updateSynopsis: (entryId: string, synopsis: string) => Promise<BookshelfEntry | null>
  remove: (entryId: string) => Promise<void>
  discover: (rootPath: string, maxDepth?: number) => Promise<import('@muses/writing-contracts').BookshelfDiscoveryCandidate[]>
  importPaths: (paths: string[]) => Promise<import('@muses/writing-contracts').BookshelfImportResponse | null>
}

export function useBookshelf(): UseBookshelfResult {
  const [entries, setEntries] = useState<BookshelfEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await window.muses?.bookshelf.list() ?? []
      setEntries(list)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const off = window.muses?.bookshelf.onBookshelfUpdated(() => {
      void refresh()
    })
    return () => off?.()
  }, [refresh])

  const updateMeta = useCallback(
    async (
      entryId: string,
      patch: {
        favorite?: boolean
        tags?: string[]
        coverAccent?: string
        customCoverPath?: string
        sortOrder?: number
      },
    ): Promise<BookshelfEntry | null> => {
      try {
        const updated = await window.muses?.bookshelf.updateMeta({ entryId, patch })
        return updated ?? null
      } catch {
        return null
      }
    },
    [],
  )

  const updateSynopsis = useCallback(
    async (entryId: string, synopsis: string): Promise<BookshelfEntry | null> => {
      try {
        const updated = await window.muses?.bookshelf.updateSynopsis({ entryId, synopsis })
        return updated ?? null
      } catch {
        return null
      }
    },
    [],
  )

  const remove = useCallback(async (entryId: string): Promise<void> => {
    await window.muses?.bookshelf.remove(entryId)
  }, [])

  const discover = useCallback(
    async (
      rootPath: string,
      maxDepth?: number,
    ): Promise<import('@muses/writing-contracts').BookshelfDiscoveryCandidate[]> => {
      const input: { rootPath: string; maxDepth?: number; followSymlinks?: boolean } = { rootPath }
      if (maxDepth !== undefined) input.maxDepth = maxDepth
      return (
        (await window.muses?.bookshelf.discover(input)) ?? []
      )
    },
    [],
  )

  const importPaths = useCallback(
    async (
      paths: string[],
    ): Promise<import('@muses/writing-contracts').BookshelfImportResponse | null> => {
      try {
        return (await window.muses?.bookshelf.import({ paths })) ?? null
      } catch {
        return null
      }
    },
    [],
  )

  return { entries, loading, error, refresh, updateMeta, updateSynopsis, remove, discover, importPaths }
}
