import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AskQuestionResponse,
  ChatMessage,
  ChatMessageMetadata,
  ChatSegment,
  Session,
} from '../../../shared/session'
import { appendStreamDelta, dropTrailingThinking } from '../../../shared/segment-reducer'
import type { IpcRequest } from '../../../shared/ipc-contract'
import type { MusesApi } from '../../../preload'

export interface UseSessionResult {
  session: Session | null
  loading: boolean
  sending: boolean
  error: string | null
  messageGroups: Map<string, ChatMessage[]>
  appendMessage: (text: string, metadata?: ChatMessageMetadata) => Promise<void>
  answerQuestion: (
    messageId: string,
    questionId: string,
    revision: number,
    response: AskQuestionResponse,
  ) => Promise<void>
  foundationCommand: (
    command: IpcRequest['foundation:command']['command'],
  ) => Promise<void>
  recoverFoundation: (
    command: IpcRequest['session:recover-foundation']['command'],
  ) => Promise<void>
  regenerate: () => Promise<void>
  rewindTo: (messageId: string) => Promise<void>
  editAndResend: (messageId: string, newContent: string, metadata?: ChatMessageMetadata) => Promise<void>
  setActiveVersion: (versionGroupId: string, versionIndex: number) => Promise<void>
  rename: (title: string) => Promise<void>
  /** P5-6 residual `/clear` slash: blank the conversation history. Events preserved. */
  clearMessages: () => Promise<void>
  clearError: () => void
  streamingSegmentsByMsgId: Record<string, ChatSegment[]>
  /** P7-1 Ship 3: resolve a pending orchestrator tool-call consent gate. */
  resolveToolCall: (
    toolCallId: string,
    decision: 'approve' | 'decline',
    editedArgs?: unknown,
  ) => Promise<void>
}

function activeMessages(session: Session): ChatMessage[] {
  const active = session.activeVersionByGroup ?? {}
  return session.messages.filter((m) => {
    // P5-3 DRB fix 2: a pending streaming sibling is always visible regardless
    // of activeVersionByGroup. activeVersionByGroup only flips to the new index
    // on ok finalize (so prior version stays active if user aborts/errors), but
    // we still want the user to see the streaming bubble in real time.
    if (m.pending && m.versionGroupId) return true
    if (!m.versionGroupId) return true
    return m.versionIndex === active[m.versionGroupId]
  })
}

// Stable reference for the empty-set fallback so visibleSession's useMemo
// doesn't recompute every render when there are no pending replace ids.
const EMPTY_SET: ReadonlySet<string> = new Set()

/**
 * Single-session content + mutations. Renders out the messages/events for
 * the given sessionId, and exposes appendMessage/rename. Subscribes to
 * event:session-updated to keep the local copy fresh when other windows /
 * external processes mutate the session.
 */
export function useSession(sessionId: string | null): UseSessionResult {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(false)
  // `sending` is per-session (Map<id, in-flight count>) so the spinner +
  // disabled-actions state SURVIVES session switches. If we used a single
  // boolean and reset it on switch, switching back to a session with an LLM
  // still in flight would re-enable Retry — letting the user trigger
  // concurrent regenerate-last calls that race in main, produce duplicate
  // versionIndex entries in the same group, and surface as duplicate
  // assistant bubbles.
  const [sendingBySession, setSendingBySession] = useState<Map<string, number>>(new Map())
  const [error, setError] = useState<string | null>(null)
  // Both optimistic states ALSO per-session so the "thinking" / "user-bubble"
  // UI survives tab switches. Without per-session keying, switching away
  // while LLM is in flight resets these to defaults; switching back loses
  // the user msg bubble (you see only 思考中 ghost without the preceding user
  // bubble — "where is my bubble" reported on 2026-05-24).
  const [pendingReplaceIdsBySession, setPendingReplaceIdsBySession] = useState<
    Map<string, Set<string>>
  >(new Map())
  const [pendingUserMsgBySession, setPendingUserMsgBySession] = useState<
    Map<string, ChatMessage>
  >(new Map())
  const [streamingSegmentsByMsgId, setStreamingSegmentsByMsgId] = useState<
    Record<string, ChatSegment[]>
  >({})
  const currentIdRef = useRef<string | null>(null)

  const sending = sessionId ? (sendingBySession.get(sessionId) ?? 0) > 0 : false
  const pendingReplaceIds = sessionId
    ? pendingReplaceIdsBySession.get(sessionId) ?? EMPTY_SET
    : EMPTY_SET
  const pendingUserMsg = sessionId ? pendingUserMsgBySession.get(sessionId) ?? null : null

  const incSending = useCallback((id: string) => {
    setSendingBySession((prev) => {
      const next = new Map(prev)
      next.set(id, (next.get(id) ?? 0) + 1)
      return next
    })
  }, [])
  const decSending = useCallback((id: string) => {
    setSendingBySession((prev) => {
      const cur = prev.get(id) ?? 0
      if (cur === 0) return prev
      const next = new Map(prev)
      if (cur <= 1) next.delete(id)
      else next.set(id, cur - 1)
      return next
    })
  }, [])
  const setPendingUserFor = useCallback((id: string, msg: ChatMessage | null) => {
    setPendingUserMsgBySession((prev) => {
      if (msg === null && !prev.has(id)) return prev
      const next = new Map(prev)
      if (msg === null) next.delete(id)
      else next.set(id, msg)
      return next
    })
  }, [])
  const setReplaceIdsFor = useCallback((id: string, ids: Set<string>) => {
    setPendingReplaceIdsBySession((prev) => {
      if (ids.size === 0 && !prev.has(id)) return prev
      const next = new Map(prev)
      if (ids.size === 0) next.delete(id)
      else next.set(id, ids)
      return next
    })
  }, [])

  useEffect(() => {
    currentIdRef.current = sessionId
    // Reset VIEW-LOCAL state on session switch. Per-session maps
    // (sendingBySession / pendingReplaceIdsBySession / pendingUserMsgBySession)
    // are DELIBERATELY not touched — they're keyed by sessionId so in-flight
    // optimistic UX (思考中 ghost, optimistic user bubble, hide-old-during-retry)
    // is preserved when user switches tabs and returns.
    setSession(null)
    setError(null)
    if (!sessionId) {
      setLoading(false)
      return
    }
    const localSessionId = sessionId
    setLoading(true)
    let cancelled = false
    void (async () => {
      try {
        const s = await window.muses?.session.read(localSessionId)
        if (cancelled) return
        if (s) {
          setSession(s)
          // Fresh read after re-mount/tab-switch — drop stale optimistic
          // pending user msg if the real session has already absorbed it
          // (LLM completed while user was on another tab). Content+role
          // match is best-effort; if LLM is still in flight, keep pending.
          setPendingUserMsgBySession((prev) => {
            const pending = prev.get(localSessionId)
            if (!pending) return prev
            const landed = s.messages.some(
              (m) => m.role === 'user' && m.content === pending.content,
            )
            if (!landed) return prev
            const next = new Map(prev)
            next.delete(localSessionId)
            return next
          })
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    const off = window.muses?.events.onSessionUpdated(async (p) => {
      if (p.id !== localSessionId) return
      try {
        const s = await window.muses?.session.read(localSessionId)
        if (currentIdRef.current === localSessionId && s) {
          setSession(s)
        }
        // Always clear pending for this session id after main confirms
        // the update — even if user has already switched away. Keeps the
        // per-session map from leaking stale entries.
        setPendingUserMsgBySession((prev) => {
          if (!prev.has(p.id)) return prev
          const next = new Map(prev)
          next.delete(p.id)
          return next
        })
      } catch {
        // swallow — UI keeps showing last good state
      }
    })
    return () => {
      cancelled = true
      off?.()
    }
  }, [sessionId])

  useEffect(() => {
    const offStreaming = window.muses!.events.onChatStreaming((payload) => {
      const { messageId, kind, delta } = payload
      if (!kind || !delta) return
      // Ship 2: the merge rule is shared/segment-reducer.appendStreamDelta —
      // the SAME implementation main uses to build persisted segments.
      setStreamingSegmentsByMsgId((prev) => ({
        ...prev,
        [messageId]: appendStreamDelta(prev[messageId] ?? [], kind, delta),
      }))
    })
    const offDone = window.muses!.events.onChatStreamingDone((payload) => {
      const { messageId } = payload
      setStreamingSegmentsByMsgId((prev) => {
        const next = { ...prev }
        delete next[messageId]
        return next
      })
    })
    // Ship 5 layer-1: main auto-retried a thinking-only attempt — drop the
    // failed attempt's trailing thinking run from the streaming buffer (the
    // SAME shared dropTrailingThinking main applied to persisted segments).
    const offRollback = window.muses!.events.onChatStreamingRollback((payload) => {
      const { messageId } = payload
      setStreamingSegmentsByMsgId((prev) => {
        const segs = prev[messageId]
        if (!segs) return prev
        return { ...prev, [messageId]: dropTrailingThinking(segs) }
      })
    })
    // P7-1 Ship 3: orchestrator tool-call segments interleave into the same
    // streaming-segment buffer as text/thinking so the consent card renders
    // inline, in arrival order. A proposal appends (or replaces, if re-proposed)
    // a pending toolCall segment; state events transition it in place. The
    // final states also persist on the message via finalizePendingAssistant,
    // so after chat-streaming-done clears this buffer the done/declined card
    // survives in the re-read session.
    const offProposal = window.muses!.chat.onToolCallProposal((p) => {
      setStreamingSegmentsByMsgId((prev) => {
        const segs = prev[p.messageId] ?? []
        const seg: ChatSegment = {
          kind: 'toolCall',
          toolCallId: p.toolCallId,
          agent: p.agent,
          summary: p.summary,
          args: p.args,
          state: 'pending',
          // Ship 2: consent-free read-tool cards render compact (no consent buttons).
          ...(p.readonly ? { readonly: true as const } : {}),
        }
        const idx = segs.findIndex(
          (s) => s.kind === 'toolCall' && s.toolCallId === p.toolCallId,
        )
        if (idx >= 0) {
          const copy = segs.slice()
          copy[idx] = seg
          return { ...prev, [p.messageId]: copy }
        }
        return { ...prev, [p.messageId]: [...segs, seg] }
      })
    })
    const offState = window.muses!.chat.onToolCallState((p) => {
      setStreamingSegmentsByMsgId((prev) => {
        const segs = prev[p.messageId]
        if (!segs) return prev
        const idx = segs.findIndex(
          (s) => s.kind === 'toolCall' && s.toolCallId === p.toolCallId,
        )
        if (idx < 0) return prev
        const existing = segs[idx]
        if (!existing || existing.kind !== 'toolCall') return prev
        const updated: ChatSegment = {
          ...existing,
          state: p.state,
          ...(p.resultText !== undefined ? { resultText: p.resultText } : {}),
          ...(p.items !== undefined ? { items: p.items } : {}),
          ...(p.artifact !== undefined ? { artifact: p.artifact } : {}),
          ...(p.runId !== undefined ? { runId: p.runId } : {}),
        }
        const copy = segs.slice()
        copy[idx] = updated
        return { ...prev, [p.messageId]: copy }
      })
    })
    return () => {
      offStreaming()
      offDone()
      offRollback()
      offProposal()
      offState()
    }
  }, [])

  const visibleSession = useMemo(() => {
    if (!session) return null
    let messages = activeMessages(session).map((m) => {
      const streaming = streamingSegmentsByMsgId[m.id]
      if (streaming && m.pending) {
        return { ...m, segments: streaming }
      }
      return m
    })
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
  }, [session, pendingReplaceIds, pendingUserMsg, streamingSegmentsByMsgId])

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
    async (text: string, metadata?: ChatMessageMetadata) => {
      if (!sessionId) throw new Error('No active session')
      const callId = sessionId
      if (text.trim() === '/grill') {
        incSending(callId)
        setError(null)
        try {
          const updated = await window.muses?.session.foundationCommand({
            sessionId: callId,
            command: {
              kind: 'start',
              ...(metadata?.modelOverride ? { modelOverride: metadata.modelOverride } : {}),
              ...(metadata?.reasoningLevel ? { reasoningLevel: metadata.reasoningLevel } : {}),
            },
          })
          if (currentIdRef.current === callId && updated) setSession(updated)
        } catch (e) {
          if (currentIdRef.current === callId) {
            setError(e instanceof Error ? e.message : String(e))
          }
          throw e
        } finally {
          decSending(callId)
        }
        return
      }
      // Optimistic UX: insert a pending user msg into visibleSession the
      // instant send is clicked. Cleared in the session-updated handler once
      // the real session lands; cleared here on error so user can retry.
      const tempMsg: ChatMessage = {
        id: `pending-${Date.now()}`,
        role: 'user',
        content: text,
        createdAt: new Date().toISOString(),
        ...(metadata ? { metadata } : {}),
      }
      setPendingUserFor(callId, tempMsg)
      incSending(callId)
      setError(null)
      try {
        await window.muses?.session.appendMessage(callId, text, metadata)
      } catch (e) {
        if (currentIdRef.current === callId) {
          setError(e instanceof Error ? e.message : String(e))
        }
        setPendingUserFor(callId, null)
        throw e
      } finally {
        // All per-session state mutations are keyed by callId — no
        // currentIdRef guard needed; they target the right session even if
        // the user has switched tabs mid-await.
        decSending(callId)
      }
    },
    [sessionId],
  )

  const answerQuestion = useCallback(
    async (
      messageId: string,
      questionId: string,
      revision: number,
      response: AskQuestionResponse,
    ) => {
      if (!sessionId) throw new Error('No active session')
      const callId = sessionId
      incSending(callId)
      setError(null)
      try {
        const updated = await window.muses?.session.answerQuestion({
          sessionId: callId,
          messageId,
          questionId,
          revision,
          response,
        })
        if (currentIdRef.current === callId && updated) setSession(updated)
      } catch (e) {
        if (currentIdRef.current === callId) {
          setError(e instanceof Error ? e.message : String(e))
        }
        throw e
      } finally {
        decSending(callId)
      }
    },
    [sessionId],
  )

  const foundationCommand = useCallback(
    async (command: IpcRequest['foundation:command']['command']) => {
      if (!sessionId) throw new Error('No active session')
      const callId = sessionId
      const quiet = command.kind === 'update-fusion-draft'
      if (!quiet) incSending(callId)
      setError(null)
      try {
        const updated = await window.muses?.session.foundationCommand({
          sessionId: callId,
          command,
        })
        if (currentIdRef.current === callId && updated) setSession(updated)
      } catch (e) {
        if (currentIdRef.current === callId) {
          setError(e instanceof Error ? e.message : String(e))
        }
        throw e
      } finally {
        if (!quiet) decSending(callId)
      }
    },
    [sessionId],
  )

  const recoverFoundation = useCallback(
    async (command: IpcRequest['session:recover-foundation']['command']) => {
      if (!sessionId) throw new Error('No active session')
      const callId = sessionId
      incSending(callId)
      setError(null)
      try {
        const updated = await window.muses?.session.recoverFoundation({
          sessionId: callId,
          command,
        })
        if (currentIdRef.current === callId && updated) setSession(updated)
      } catch (e) {
        if (currentIdRef.current === callId) {
          setError(e instanceof Error ? e.message : String(e))
        }
        throw e
      } finally {
        decSending(callId)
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
      if (lastAssistant) setReplaceIdsFor(callId, new Set([lastAssistant.id]))
      incSending(callId)
      setError(null)
      try {
        await window.muses?.session.regenerateLast(callId)
      } catch (e) {
        if (currentIdRef.current === callId) {
          setError(e instanceof Error ? e.message : String(e))
        }
        throw e
      } finally {
        decSending(callId)
        setReplaceIdsFor(callId, EMPTY_SET as Set<string>)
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
        setReplaceIdsFor(callId, new Set(session.messages.slice(targetIdx).map((m) => m.id)))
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
        setReplaceIdsFor(callId, EMPTY_SET as Set<string>)
      }
    },
    [session, sessionId],
  )

  const editAndResend = useCallback(
    async (messageId: string, newContent: string, metadata?: ChatMessageMetadata) => {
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
      if (oldAssistant) setReplaceIdsFor(callId, new Set([oldAssistant.id]))
      incSending(callId)
      setError(null)
      try {
        await window.muses?.session.editAndResend(callId, messageId, newContent, metadata)
      } catch (e) {
        if (currentIdRef.current === callId) {
          setError(e instanceof Error ? e.message : String(e))
        }
        throw e
      } finally {
        decSending(callId)
        setReplaceIdsFor(callId, EMPTY_SET as Set<string>)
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

  const clearMessages = useCallback(async () => {
    if (!sessionId) return
    await window.muses?.session.clearMessages(sessionId)
    // event:session-updated arrives next tick; useSession re-renders from updated session JSON
  }, [sessionId])

  const clearError = useCallback(() => setError(null), [])

  const resolveToolCall = useCallback(
    async (toolCallId: string, decision: 'approve' | 'decline', editedArgs?: unknown) => {
      await window.muses?.chat.resolveToolCall({
        toolCallId,
        decision,
        ...(editedArgs !== undefined ? { editedArgs } : {}),
      })
    },
    [],
  )

  return {
    session: visibleSession,
    loading,
    sending,
    error,
    messageGroups,
    appendMessage,
    answerQuestion,
    foundationCommand,
    recoverFoundation,
    regenerate,
    rewindTo,
    editAndResend,
    setActiveVersion,
    rename,
    clearMessages,
    clearError,
    streamingSegmentsByMsgId,
    resolveToolCall,
  }
}

