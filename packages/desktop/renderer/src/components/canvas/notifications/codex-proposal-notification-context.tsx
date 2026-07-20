/**
 * Single source for codex-proposal-review notification items.
 * Owns list + onChange subscription so feed consumers do not each IPC-subscribe.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { CodexChangeProposal } from '@muses/writing-contracts'

const REVIEWABLE = new Set(['pending', 'conflict'])

export interface CodexProposalNotificationValue {
  readonly bookId: string | null
  readonly reviewableProposals: readonly CodexChangeProposal[]
  readonly reload: () => Promise<void>
}

const CodexProposalNotificationContext =
  createContext<CodexProposalNotificationValue | null>(null)

export interface CodexProposalNotificationProviderProps {
  readonly bookId: string | null
  readonly children: ReactNode
}

export function CodexProposalNotificationProvider({
  bookId,
  children,
}: CodexProposalNotificationProviderProps) {
  const [held, setHeld] = useState<{
    bookId: string | null
    proposals: CodexChangeProposal[]
  }>({ bookId: null, proposals: [] })
  const requestIdRef = useRef(0)
  const bookIdRef = useRef(bookId)
  bookIdRef.current = bookId

  const proposals =
    held.bookId === bookId ? held.proposals : []

  const reload = useCallback(async () => {
    const id = bookIdRef.current
    const requestId = ++requestIdRef.current
    if (!id || !window.muses?.codexProposal?.list) {
      if (requestId === requestIdRef.current) {
        setHeld({ bookId: id, proposals: [] })
      }
      return
    }
    try {
      const listed = await window.muses.codexProposal.list({ bookId: id })
      if (requestId !== requestIdRef.current || bookIdRef.current !== id) return
      setHeld({
        bookId: id,
        proposals: listed.filter((item) => REVIEWABLE.has(item.status)),
      })
    } catch {
      if (requestId === requestIdRef.current && bookIdRef.current === id) {
        setHeld({ bookId: id, proposals: [] })
      }
    }
  }, [])

  useEffect(() => {
    void reload()
    const id = bookId
    if (!id) return
    const offs: Array<(() => void) | undefined> = []
    if (window.muses?.codexProposal?.onChange) {
      offs.push(
        window.muses.codexProposal.onChange((payload) => {
          if (payload.bookId === id) void reload()
        }),
      )
    }
    if (window.muses?.codex?.onChange) {
      offs.push(
        window.muses.codex.onChange((payload) => {
          if (payload.bookId === id && payload.reason === 'proposal-pending') {
            void reload()
          }
        }),
      )
    }
    return () => {
      for (const off of offs) off?.()
    }
  }, [bookId, reload])

  const value = useMemo<CodexProposalNotificationValue>(
    () => ({
      bookId,
      reviewableProposals: proposals,
      reload,
    }),
    [bookId, proposals, reload],
  )

  return (
    <CodexProposalNotificationContext.Provider value={value}>
      {children}
    </CodexProposalNotificationContext.Provider>
  )
}

export function useCodexProposalNotification(): CodexProposalNotificationValue {
  const ctx = useContext(CodexProposalNotificationContext)
  if (!ctx) {
    throw new Error(
      'useCodexProposalNotification must be used within CodexProposalNotificationProvider',
    )
  }
  return ctx
}
