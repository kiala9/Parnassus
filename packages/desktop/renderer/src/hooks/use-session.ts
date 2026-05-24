import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '../../../shared/session'

export interface UseSessionResult {
  session: Session | null
  loading: boolean
  sending: boolean
  error: string | null
  appendMessage: (text: string) => Promise<void>
  regenerate: () => Promise<void>
  rewindTo: (messageId: string) => Promise<void>
  editAndResend: (messageId: string, newContent: string) => Promise<void>
  rename: (title: string) => Promise<void>
  clearError: () => void
}

/**
 * Single-session content + mutations. Renders out the messages/events for
 * the given sessionId, and exposes appendMessage/rename. Subscribes to
 * event:session-updated to keep the local copy fresh when other windows /
 * external processes mutate the session.
 */
export function useSession(sessionId: string | null): UseSessionResult {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pendingReplaceIds, setPendingReplaceIds] = useState<Set<string>>(new Set())
  const currentIdRef = useRef<string | null>(null)

  useEffect(() => {
    currentIdRef.current = sessionId
    if (!sessionId) {
      setSession(null)
      setLoading(false)
      setPendingReplaceIds(new Set())
      return
    }
    setLoading(true)
    let cancelled = false
    void (async () => {
      try {
        const s = await window.muses?.session.read(sessionId)
        if (cancelled) return
        if (s) setSession(s)
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    const off = window.muses?.events.onSessionUpdated(async (p) => {
      if (p.id !== sessionId) return
      try {
        const s = await window.muses?.session.read(sessionId)
        if (currentIdRef.current === sessionId && s) setSession(s)
      } catch {
        // swallow — UI keeps showing last good state
      }
    })
    return () => {
      cancelled = true
      off?.()
    }
  }, [sessionId])

  const visibleSession = useMemo(() => {
    if (!session || pendingReplaceIds.size === 0) return session
    return {
      ...session,
      messages: session.messages.filter((m) => !pendingReplaceIds.has(m.id)),
    }
  }, [session, pendingReplaceIds])

  const appendMessage = useCallback(
    async (text: string) => {
      if (!sessionId) throw new Error('No active session')
      setSending(true)
      setError(null)
      try {
        await window.muses?.session.appendMessage(sessionId, text)
        // event:session-updated will trigger re-read above
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        throw e
      } finally {
        setSending(false)
      }
    },
    [sessionId],
  )

  const regenerate = useCallback(
    async () => {
      if (!sessionId) {
        const err = new Error('No active session')
        setError(err.message)
        throw err
      }
      const lastAssistant = [...(session?.messages ?? [])]
        .reverse()
        .find((m) => m.role === 'assistant')
      if (lastAssistant) setPendingReplaceIds(new Set([lastAssistant.id]))
      setSending(true)
      setError(null)
      try {
        await window.muses?.session.regenerateLast(sessionId)
        // event:session-updated will trigger re-read above
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        throw e
      } finally {
        setSending(false)
        setPendingReplaceIds(new Set())
      }
    },
    [session, sessionId],
  )

  const rewindTo = useCallback(
    async (messageId: string) => {
      if (!sessionId) {
        const err = new Error('No active session')
        setError(err.message)
        throw err
      }
      const targetIdx = session?.messages.findIndex((m) => m.id === messageId) ?? -1
      if (session && targetIdx >= 0) {
        setPendingReplaceIds(new Set(session.messages.slice(targetIdx).map((m) => m.id)))
      }
      setError(null)
      try {
        await window.muses?.session.rewindTo(sessionId, messageId)
        // event:session-updated will trigger re-read above
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        throw e
      } finally {
        setPendingReplaceIds(new Set())
      }
    },
    [session, sessionId],
  )

  const editAndResend = useCallback(
    async (messageId: string, newContent: string) => {
      if (!sessionId) {
        const err = new Error('No active session')
        setError(err.message)
        throw err
      }
      const editedIdx = session?.messages.findIndex((m) => m.id === messageId) ?? -1
      const oldAssistant =
        session && editedIdx >= 0
          ? session.messages.slice(editedIdx + 1).find((m) => m.role === 'assistant')
          : undefined
      if (oldAssistant) setPendingReplaceIds(new Set([oldAssistant.id]))
      setSending(true)
      setError(null)
      try {
        await window.muses?.session.editAndResend(sessionId, messageId, newContent)
        // event:session-updated will trigger re-read above
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        throw e
      } finally {
        setSending(false)
        setPendingReplaceIds(new Set())
      }
    },
    [session, sessionId],
  )

  const rename = useCallback(
    async (title: string) => {
      if (!sessionId) return
      await window.muses?.session.rename(sessionId, title)
    },
    [sessionId],
  )

  const clearError = useCallback(() => setError(null), [])

  return {
    session: visibleSession,
    loading,
    sending,
    error,
    appendMessage,
    regenerate,
    rewindTo,
    editAndResend,
    rename,
    clearError,
  }
}
