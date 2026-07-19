/**
 * Single source for P9·SEED notification.
 * Open identity (bookId + lastOpenedAt) is injected from App — never a second useBook.
 * Status is held with its source identity; mismatch ⇒ treated as null (no A card under B).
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
import type { IpcResponse } from '../../../../../shared/ipc-contract'
import {
  hideSeedForOpen,
  isSeedHiddenForOpen,
  subscribeSeedLater,
} from './seed-later-epoch.js'

export type CodexSeedStatusView = IpcResponse['codex:seed-status']

export interface CodexSeedNotificationValue {
  readonly bookId: string | null
  readonly lastOpenedAt: string | null
  readonly status: CodexSeedStatusView | null
  readonly visible: boolean
  readonly refresh: () => Promise<void>
  readonly requestSeedImport: () => Promise<void>
  readonly dismissSeedLater: () => void
}

const CodexSeedNotificationContext = createContext<CodexSeedNotificationValue | null>(null)

export interface CodexSeedNotificationProviderProps {
  readonly bookId: string | null
  readonly lastOpenedAt: string | null
  readonly children: ReactNode
}

function identityOf(bookId: string | null, lastOpenedAt: string | null): string | null {
  return bookId && lastOpenedAt ? `${bookId}::${lastOpenedAt}` : null
}

export function CodexSeedNotificationProvider({
  bookId,
  lastOpenedAt,
  children,
}: CodexSeedNotificationProviderProps) {
  const identity = identityOf(bookId, lastOpenedAt)
  const [held, setHeld] = useState<{
    identity: string | null
    status: CodexSeedStatusView | null
  }>({ identity: null, status: null })
  const [laterTick, setLaterTick] = useState(0)
  const requestIdRef = useRef(0)
  const bookIdRef = useRef(bookId)
  const lastOpenedAtRef = useRef(lastOpenedAt)
  bookIdRef.current = bookId
  lastOpenedAtRef.current = lastOpenedAt

  // Only trust status when it was fetched for the current open identity.
  const status = held.identity === identity ? held.status : null

  useEffect(() => subscribeSeedLater(() => setLaterTick((t) => t + 1)), [])

  const refresh = useCallback(async () => {
    const id = bookIdRef.current
    const opened = lastOpenedAtRef.current
    const reqIdentity = identityOf(id, opened)
    const requestId = ++requestIdRef.current
    if (!id || !opened || !reqIdentity || !window.muses?.codex?.seedStatus) {
      if (requestId === requestIdRef.current) {
        setHeld({ identity: reqIdentity, status: null })
      }
      return
    }
    try {
      const res = await window.muses.codex.seedStatus(id)
      if (
        requestId !== requestIdRef.current
        || bookIdRef.current !== id
        || lastOpenedAtRef.current !== opened
      ) {
        return
      }
      setHeld({ identity: reqIdentity, status: res })
    } catch {
      if (
        requestId === requestIdRef.current
        && bookIdRef.current === id
        && lastOpenedAtRef.current === opened
      ) {
        setHeld({ identity: reqIdentity, status: null })
      }
    }
  }, [])

  useEffect(() => {
    void refresh()
    const id = bookId
    if (!id) return
    const off = window.muses?.codex?.onChange?.((payload) => {
      if (payload.bookId === id) void refresh()
    })
    return () => {
      off?.()
    }
  }, [bookId, lastOpenedAt, refresh])

  const requestSeedImport = useCallback(async () => {
    const id = bookIdRef.current
    if (!id || !window.muses?.codex?.seed) {
      throw new Error('codex.seed unavailable')
    }
    const res = await window.muses.codex.seed(id)
    if (!res.ok) {
      throw new Error(res.error ?? res.code ?? 'seed failed')
    }
    await refresh()
  }, [refresh])

  const dismissSeedLater = useCallback(() => {
    const id = bookIdRef.current
    const opened = lastOpenedAtRef.current
    if (!id || !opened) return
    hideSeedForOpen(id, opened)
  }, [])

  const visible = useMemo(() => {
    if (!bookId || !lastOpenedAt) return false
    if (status?.status !== 'eligible') return false
    if (isSeedHiddenForOpen(bookId, lastOpenedAt)) return false
    return true
    // laterTick: shared Later hide must invalidate this memo (#103643)
  }, [bookId, lastOpenedAt, status, laterTick])

  const value = useMemo<CodexSeedNotificationValue>(
    () => ({
      bookId,
      lastOpenedAt,
      status,
      visible,
      refresh,
      requestSeedImport,
      dismissSeedLater,
    }),
    [bookId, lastOpenedAt, status, visible, refresh, requestSeedImport, dismissSeedLater],
  )

  return (
    <CodexSeedNotificationContext.Provider value={value}>
      {children}
    </CodexSeedNotificationContext.Provider>
  )
}

export function useCodexSeedNotification(): CodexSeedNotificationValue {
  const ctx = useContext(CodexSeedNotificationContext)
  if (!ctx) {
    throw new Error('useCodexSeedNotification must be used within CodexSeedNotificationProvider')
  }
  return ctx
}
