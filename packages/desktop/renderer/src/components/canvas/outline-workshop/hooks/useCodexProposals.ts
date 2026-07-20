import { useCallback, useEffect, useRef, useState } from 'react'
import type { CodexChangeProposal } from '@muses/writing-contracts'
import type {
  CodexProposalDecisionResult,
  CodexProposalFieldEdit,
  CodexProposalReviewDetail,
} from '../../../../../../shared/ipc-contract.js'

const REVIEWABLE = new Set(['pending', 'conflict'])

export interface UseCodexProposalsResult {
  readonly proposals: readonly CodexChangeProposal[]
  readonly pendingCount: number
  readonly selectedId: string | null
  readonly detail: CodexProposalReviewDetail | null
  readonly loading: boolean
  readonly error: string | null
  readonly busy: boolean
  readonly reload: () => Promise<void>
  readonly select: (proposalId: string | null) => Promise<void>
  readonly accept: () => Promise<CodexProposalDecisionResult | null>
  readonly acceptEdited: (
    edits: readonly CodexProposalFieldEdit[],
  ) => Promise<CodexProposalDecisionResult | null>
  readonly reject: (reason?: string) => Promise<CodexProposalDecisionResult | null>
}

export function useCodexProposals(bookId: string | null): UseCodexProposalsResult {
  const [proposals, setProposals] = useState<CodexChangeProposal[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<CodexProposalReviewDetail | null>(null)
  const [loading, setLoading] = useState(bookId != null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const bookIdRef = useRef(bookId)
  bookIdRef.current = bookId
  const selectedIdRef = useRef<string | null>(selectedId)
  const listGenRef = useRef(0)
  const selectGenRef = useRef(0)
  const decisionGenRef = useRef(0)
  /** Select generation that currently owns `busy` for read-in-flight. */
  const busySelectGenRef = useRef<number | null>(null)
  /** Decision generation that currently owns `busy` (independent of selectedId). */
  const busyDecisionGenRef = useRef<number | null>(null)

  const reload = useCallback(async () => {
    const id = bookIdRef.current
    const listGen = ++listGenRef.current
    if (!id || !window.muses?.codexProposal) {
      if (listGen === listGenRef.current) {
        setProposals([])
        setDetail(null)
        setLoading(false)
      }
      return
    }
    setLoading(true)
    try {
      const listed = await window.muses.codexProposal.list({ bookId: id })
      if (bookIdRef.current !== id || listGen !== listGenRef.current) return

      const reviewable = listed.filter((item) => REVIEWABLE.has(item.status))
      setProposals(reviewable)
      setError(null)

      const currentSelected = selectedIdRef.current
      if (!currentSelected) return

      // Capture select generation so a newer select wins over this reload's read.
      const selectGenAtRead = selectGenRef.current
      // Keep selection + detail even when the proposal left the reviewable list
      // (external apply/reject). Refresh metadata so the panel can show terminal
      // status and disable decision buttons — never wipe dirty drafts / rows.
      const nextDetail = await window.muses.codexProposal.read({
        bookId: id,
        proposalId: currentSelected,
      })
      if (
        bookIdRef.current !== id
        || listGen !== listGenRef.current
        || selectedIdRef.current !== currentSelected
        || selectGenRef.current !== selectGenAtRead
      ) {
        return
      }
      if (nextDetail == null) {
        // Missing read must not clear an in-progress review draft.
        return
      }
      setDetail((prev) => {
        if (!prev || prev.proposal.id !== currentSelected) return nextDetail
        return {
          proposal: nextDetail.proposal,
          conflicts: nextDetail.conflicts,
          // Same selection identity: never rebase rows onto refreshed/terminal
          // payloads (empty rows or author-echoed proposed would zero drafts).
          rows: prev.rows,
        }
      })
    } catch (err) {
      if (bookIdRef.current === id && listGen === listGenRef.current) {
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (listGen === listGenRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    selectedIdRef.current = null
    selectGenRef.current += 1
    decisionGenRef.current += 1
    busySelectGenRef.current = null
    busyDecisionGenRef.current = null
    setSelectedId(null)
    setDetail(null)
    setBusy(false)
    void reload()
  }, [bookId, reload])

  useEffect(() => {
    if (!bookId) return
    const offs: Array<(() => void) | undefined> = []
    if (window.muses?.codexProposal?.onChange) {
      offs.push(
        window.muses.codexProposal.onChange((payload) => {
          if (payload.bookId === bookId) void reload()
        }),
      )
    }
    // Live proposal creation often emits via codex.onChange (reason=proposal-pending)
    // before/alongside the proposal-store channel.
    if (window.muses?.codex?.onChange) {
      offs.push(
        window.muses.codex.onChange((payload) => {
          if (
            payload.bookId === bookId
            && payload.reason === 'proposal-pending'
          ) {
            void reload()
          }
        }),
      )
    }
    return () => {
      for (const off of offs) off?.()
    }
  }, [bookId, reload])

  const select = useCallback(async (proposalId: string | null) => {
    const id = bookIdRef.current
    const gen = ++selectGenRef.current
    selectedIdRef.current = proposalId
    setSelectedId(proposalId)
    // Always drop previous detail so we never render A while targeting B.
    setDetail(null)
    setError(null)

    if (!proposalId || !id || !window.muses?.codexProposal) {
      busySelectGenRef.current = null
      busyDecisionGenRef.current = null
      setBusy(false)
      return
    }

    // Select takes busy ownership; stale decisions must not clear it.
    busyDecisionGenRef.current = null
    busySelectGenRef.current = gen
    setBusy(true)
    try {
      const next = await window.muses.codexProposal.read({
        bookId: id,
        proposalId,
      })
      if (
        bookIdRef.current !== id
        || selectedIdRef.current !== proposalId
        || selectGenRef.current !== gen
      ) {
        return
      }
      setDetail(next)
    } catch (err) {
      if (
        bookIdRef.current === id
        && selectedIdRef.current === proposalId
        && selectGenRef.current === gen
      ) {
        setError(err instanceof Error ? err.message : String(err))
        setDetail(null)
      }
    } finally {
      // Stale reads must not clear busy owned by a newer select.
      if (busySelectGenRef.current === gen && selectGenRef.current === gen) {
        busySelectGenRef.current = null
        setBusy(false)
      }
    }
  }, [])

  const runDecision = useCallback(
    async (
      action: () => Promise<CodexProposalDecisionResult>,
    ): Promise<CodexProposalDecisionResult | null> => {
      const id = bookIdRef.current
      const proposalId = selectedIdRef.current
      if (!id || !proposalId || !window.muses?.codexProposal) return null

      const gen = ++decisionGenRef.current
      // Decision takes busy ownership; stale selects must not clear it.
      busySelectGenRef.current = null
      busyDecisionGenRef.current = gen
      setBusy(true)
      setError(null)
      try {
        const result = await action()
        if (
          bookIdRef.current !== id
          || selectedIdRef.current !== proposalId
          || decisionGenRef.current !== gen
        ) {
          return null
        }

        if (result.outcome === 'conflict') {
          // Keep selection + drafts; never replace rows with result.rows
          // (that would rebase proposed onto the author's draft and zero edits).
          setDetail((prev) => {
            if (!prev || prev.proposal.id !== proposalId) return prev
            return {
              proposal: result.proposal,
              rows: prev.rows,
              conflicts: result.conflicts,
            }
          })
          // Refresh rail list without requiring identity switch in the panel.
          const listGen = ++listGenRef.current
          try {
            const listed = await window.muses.codexProposal.list({ bookId: id })
            if (bookIdRef.current === id && listGen === listGenRef.current) {
              setProposals(listed.filter((item) => REVIEWABLE.has(item.status)))
            }
          } catch {
            // list refresh is best-effort; decision result already applied
          }
          return result
        }

        // Own successful decision: drop selection (Screen clears dirty), then refresh rail.
        // External onChange/reload must NOT wipe a still-selected (possibly dirty) proposal.
        selectedIdRef.current = null
        selectGenRef.current += 1
        setSelectedId(null)
        setDetail(null)
        await reload()
        return result
      } catch (err) {
        if (
          bookIdRef.current === id
          && selectedIdRef.current === proposalId
          && decisionGenRef.current === gen
        ) {
          setError(err instanceof Error ? err.message : String(err))
        }
        return null
      } finally {
        // Ownership-based: successful accept may clear selectedId via reload;
        // still clear busy. Stale decisions must not clear a newer owner's busy.
        if (
          busyDecisionGenRef.current === gen
          && decisionGenRef.current === gen
        ) {
          busyDecisionGenRef.current = null
          setBusy(false)
        }
      }
    },
    [reload],
  )

  const accept = useCallback(async () => {
    const id = bookIdRef.current
    const proposalId = selectedIdRef.current
    if (!id || !proposalId || !window.muses?.codexProposal) return null
    return runDecision(() =>
      window.muses!.codexProposal.accept({ bookId: id, proposalId }),
    )
  }, [runDecision])

  const acceptEdited = useCallback(
    async (edits: readonly CodexProposalFieldEdit[]) => {
      const id = bookIdRef.current
      const proposalId = selectedIdRef.current
      if (!id || !proposalId || !window.muses?.codexProposal) return null
      return runDecision(() =>
        window.muses!.codexProposal.acceptEdited({
          bookId: id,
          proposalId,
          edits: [...edits],
        }),
      )
    },
    [runDecision],
  )

  const reject = useCallback(
    async (reason?: string) => {
      const id = bookIdRef.current
      const proposalId = selectedIdRef.current
      if (!id || !proposalId || !window.muses?.codexProposal) return null
      return runDecision(() =>
        window.muses!.codexProposal.reject({
          bookId: id,
          proposalId,
          ...(reason !== undefined ? { reason } : {}),
        }),
      )
    },
    [runDecision],
  )

  return {
    proposals,
    pendingCount: proposals.length,
    selectedId,
    detail,
    loading,
    error,
    busy,
    reload,
    select,
    accept,
    acceptEdited,
    reject,
  }
}

export function proposalRailLabel(proposal: CodexChangeProposal): string {
  const rationale = proposal.rationale?.trim()
  if (rationale) return rationale.length > 36 ? `${rationale.slice(0, 36)}…` : rationale
  const delta = proposal.fieldDeltas?.[0]
  if (delta?.field) return delta.field
  const intent = proposal.intents[0]
  if (intent?.action === 'create') return `新建 ${intent.entry.name}`
  if (intent?.action === 'archive') return `归档 ${intent.id}`
  if (intent?.action === 'update') {
    const field = intent.patch.ops[0]?.field
    if (field) return field
  }
  return proposal.id
}
