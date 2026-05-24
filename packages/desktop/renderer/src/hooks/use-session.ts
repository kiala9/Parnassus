import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChatMessage, Session } from '../../../shared/session'

export interface UseSessionResult {
  session: Session | null
  loading: boolean
  sending: boolean
  error: string | null
  messageGroups: Map<string, ChatMessage[]>
  appendMessage: (text: string) => Promise<void>
  regenerate: () => Promise<void>
  rewindTo: (messageId: string) => Promise<void>
  editAndResend: (messageId: string, newContent: string) => Promise<void>
  setActiveVersion: (versionGroupId: string, versionIndex: number) => Promise<void>
  rename: (title: string) => Promise<void>
  clearError: () => void
}

function activeMessages(session: Session): ChatMessage[] {
  const active = session.activeVersionByGroup ?? {}
  return session.messages.filter(
    (m) => !m.versionGroupId || m.versionIndex === active[m.versionGroupId],
  )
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
  // Optimistic user message inserted into visibleSession the moment the
  // renderer calls appendMessage — cleared once event:session-updated lands
  // (real msg + assistant). Without this, user bubble would only appear after
  // the full LLM round-trip because main fires session-updated once at the end.
  const [pendingUserMsg, setPendingUserMsg] = useState<ChatMessage | null>(null)
  const currentIdRef = useRef<string | null>(null)

  useEffect(() => {
    currentIdRef.current = sessionId
    // Reset ALL transient state on sessionId change — prevents previous
    // session's in-flight UX (sending spinner, "思考中..." ghost bubble,
    // optimistic pendingUserMsg, pendingReplaceIds for hide-during-retry,
    // stale error banner) from "warping" onto the new tab when user switches
    // mid-LLM.
    setSession(null)
    setSending(false)
    setError(null)
    setPendingReplaceIds(new Set())
    setPendingUserMsg(null)
    if (!sessionId) {
      setLoading(false)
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
        if (currentIdRef.current === sessionId && s) {
          setSession(s)
          // Real session caught up — drop the optimistic placeholder so
          // we don't double-render the user msg.
          setPendingUserMsg(null)
        }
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
    if (!session) return null
    let messages = activeMessages(session)
    if (pendingReplaceIds.size > 0) {
      messages = messages.filter((m) => !pendingReplaceIds.has(m.id))
    }
    if (pendingUserMsg) {
      messages = [...messages, pendingUserMsg]
    }
    return {
      ...session,
      messages,
    }
  }, [session, pendingReplaceIds, pendingUserMsg])

  const messageGroups = useMemo(() => {
    const map = new Map<string, ChatMessage[]>()
    if (!session) return map
    for (const msg of session.messages) {
      if (!msg.versionGroupId) continue
      const group = map.get(msg.versionGroupId) ?? []
      group.push(msg)
      map.set(msg.versionGroupId, group)
    }
    for (const group of map.values()) {
      group.sort((a, b) => (a.versionIndex ?? 0) - (b.versionIndex ?? 0))
    }
    return map
  }, [session])

  const appendMessage = useCallback(
    async (text: string) => {
      if (!sessionId) throw new Error('No active session')
      const callId = sessionId
      // Optimistic UX: insert a pending user msg into visibleSession the
      // instant send is clicked. Cleared in the session-updated handler once
      // the real session lands; cleared here on error so user can retry.
      const tempMsg: ChatMessage = {
        id: `pending-${Date.now()}`,
        role: 'user',
        content: text,
        createdAt: new Date().toISOString(),
      }
      setPendingUserMsg(tempMsg)
      setSending(true)
      setError(null)
      try {
        await window.muses?.session.appendMessage(callId, text)
      } catch (e) {
        if (currentIdRef.current === callId) {
          setError(e instanceof Error ? e.message : String(e))
          setPendingUserMsg(null)
        }
        throw e
      } finally {
        // Only flip sending=false if still on the same session that started
        // this send — otherwise we'd clobber the new session's own state.
        if (currentIdRef.current === callId) {
          setSending(false)
        }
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
      const callId = sessionId
      const lastAssistant = [...(session ? activeMessages(session) : [])]
        .reverse()
        .find((m) => m.role === 'assistant')
      if (lastAssistant) setPendingReplaceIds(new Set([lastAssistant.id]))
      setSending(true)
      setError(null)
      try {
        await window.muses?.session.regenerateLast(callId)
      } catch (e) {
        if (currentIdRef.current === callId) {
          setError(e instanceof Error ? e.message : String(e))
        }
        throw e
      } finally {
        if (currentIdRef.current === callId) {
          setSending(false)
          setPendingReplaceIds(new Set())
        }
      }
    },
    [session, sessionId],
  )

  const setActiveVersion = useCallback(
    async (versionGroupId: string, versionIndex: number) => {
      if (!sessionId) {
        const err = new Error('No active session')
        setError(err.message)
        throw err
      }
      setError(null)
      try {
        await window.muses?.session.setActiveVersion(sessionId, versionGroupId, versionIndex)
        // event:session-updated will trigger re-read above
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        throw e
      }
    },
    [sessionId],
  )

  const rewindTo = useCallback(
    async (messageId: string) => {
      if (!sessionId) {
        const err = new Error('No active session')
        setError(err.message)
        throw err
      }
      const callId = sessionId
      const targetIdx = session?.messages.findIndex((m) => m.id === messageId) ?? -1
      if (session && targetIdx >= 0) {
        setPendingReplaceIds(new Set(session.messages.slice(targetIdx).map((m) => m.id)))
      }
      setError(null)
      try {
        await window.muses?.session.rewindTo(callId, messageId)
      } catch (e) {
        if (currentIdRef.current === callId) {
          setError(e instanceof Error ? e.message : String(e))
        }
        throw e
      } finally {
        if (currentIdRef.current === callId) {
          setPendingReplaceIds(new Set())
        }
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
      const callId = sessionId
      const editedIdx = session?.messages.findIndex((m) => m.id === messageId) ?? -1
      const oldAssistant =
        session && editedIdx >= 0
          ? session.messages.slice(editedIdx + 1).find((m) => m.role === 'assistant')
          : undefined
      if (oldAssistant) setPendingReplaceIds(new Set([oldAssistant.id]))
      setSending(true)
      setError(null)
      try {
        await window.muses?.session.editAndResend(callId, messageId, newContent)
      } catch (e) {
        if (currentIdRef.current === callId) {
          setError(e instanceof Error ? e.message : String(e))
        }
        throw e
      } finally {
        if (currentIdRef.current === callId) {
          setSending(false)
          setPendingReplaceIds(new Set())
        }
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
    messageGroups,
    appendMessage,
    regenerate,
    rewindTo,
    editAndResend,
    setActiveVersion,
    rename,
    clearError,
  }
}
