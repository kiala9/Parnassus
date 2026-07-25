import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CodexEntry, CodexEntryInput, CodexKind } from '@muses/writing-contracts'
import { IconX } from '../../icons.js'
import { CodexDetail } from './CodexDetail.js'
import { CodexProposalReviewPanel } from './CodexProposalReviewPanel.js'
import { CodexRail } from './CodexRail.js'
import { useCodex } from './hooks/useCodex.js'
import { proposalRailLabel, useCodexProposals } from './hooks/useCodexProposals.js'
import { registerWorkshopDirtyGuard } from './workshop-dirty-registry.js'
import './CodexScreen.css'

export interface CodexScreenProps {
  readonly bookId: string
  readonly bookTitle: string
  readonly onClose: () => void
  /** Planned total chapters from the book binding — drives the GrowthArc milestone track range. */
  readonly targetChapters?: number
  /**
   * Confirmation prompt shown before discarding unsaved detail edits.
   * Defaults to window.confirm; tests inject a deterministic stub.
   */
  readonly confirmDiscard?: (message: string) => boolean
  /** Deep-link proposal id from CanvasView (notification / event). */
  readonly requestedProposalId?: string | null
  /** Generation token paired with requestedProposalId (stale clears must not wipe newer requests). */
  readonly requestedProposalToken?: number | null
  /** Clear the deep-link request after it has been handled (selected or declined). */
  readonly onClearRequestedProposal?: (cleared: {
    proposalId: string
    token: number
  }) => void
}

const DISCARD_MESSAGE = '有未保存的修改，离开将丢弃更改。继续？'

function defaultConfirm(message: string): boolean {
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') {
    return true
  }
  return window.confirm(message)
}

const KIND_LABELS: Record<CodexKind, string> = {
  character: '角色',
  world_rule: '世界规则',
  cheat: '金手指',
  glossary: '术语',
  hook: '伏笔',
  secret: '秘密',
}

const KIND_ORDER: readonly CodexKind[] = [
  'character',
  'world_rule',
  'cheat',
  'glossary',
  'hook',
  'secret',
]

function makeDraft(kind: CodexKind): CodexEntryInput {
  const base = {
    name: '新词条',
    aliases: [],
    tags: [],
    status: 'active' as const,
    links: [],
    source: 'manual' as const,
    legacyKeys: [],
  }

  switch (kind) {
    case 'character':
      return {
        ...base,
        kind,
        data: { role: 'minor', knownInfo: [], unknownInfo: [], behavioralConstraints: [] },
      }
    case 'hook':
      return { ...base, kind, data: { description: '', type: 'mystery', startChapter: 0 } }
    case 'secret':
      return { ...base, kind, data: { text: '', secretKind: 'other', status: 'hidden', clues: [] } }
    case 'world_rule':
      return { ...base, kind, data: { ruleType: 'general', scope: 'universal', constraints: [] } }
    case 'cheat':
      return { ...base, kind, data: { cheatType: 'system', maxLevel: 1, abilities: [], usageConstraints: [] } }
    case 'glossary':
      return { ...base, kind, data: { fields: {} } }
  }
}

function matchesQuery(entry: CodexEntry, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return (
    entry.name.toLowerCase().includes(q)
    || entry.aliases.some((alias) => alias.toLowerCase().includes(q))
  )
}

export function CodexScreen({
  bookId,
  bookTitle,
  onClose,
  targetChapters,
  confirmDiscard,
  requestedProposalId = null,
  requestedProposalToken = null,
  onClearRequestedProposal,
}: CodexScreenProps) {
  const { entries, loading, error, upsert } = useCodex(bookId)
  const proposals = useCodexProposals(bookId)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [detailDirty, setDetailDirty] = useState(false)
  const [proposalDirty, setProposalDirty] = useState(false)
  const confirmFn = confirmDiscard ?? defaultConfirm
  /** Bumps on entry/proposal navigation and proposal draft edits so stale create cannot clobber. */
  const navGenRef = useRef(0)

  // Live ref so the registered guard reads the current dirty value
  // without re-registering on every edit (mirrors workshop-context).
  const detailDirtyRef = useRef(false)
  detailDirtyRef.current = detailDirty
  const proposalDirtyRef = useRef(false)
  proposalDirtyRef.current = proposalDirty

  const clearDirty = useCallback(() => {
    setDetailDirty(false)
    setProposalDirty(false)
  }, [])

  /** Same selected proposal becoming dirty invalidates in-flight create (not only nav switches). */
  const handleProposalDirtyChange = useCallback((dirty: boolean) => {
    if (dirty && !proposalDirtyRef.current) {
      navGenRef.current += 1
    }
    setProposalDirty(dirty)
  }, [])

  const guardDirty = useCallback((): boolean => {
    if (!detailDirtyRef.current && !proposalDirtyRef.current) return true
    if (!confirmFn(DISCARD_MESSAGE)) return false
    clearDirty()
    return true
  }, [clearDirty, confirmFn])

  // Register with the workshop dirty registry so an app-level leave
  // (use-book open/create/close) also prompts before discarding.
  useEffect(() => registerWorkshopDirtyGuard(() => guardDirty()), [guardDirty])

  const runProposalDecision = useCallback(
    async (action: () => Promise<{ outcome: string } | null>) => {
      const result = await action()
      // conflict keeps drafts/dirty; only applied|noop clear.
      if (result && result.outcome !== 'conflict') clearDirty()
    },
    [clearDirty],
  )

  const groups = useMemo(
    () => KIND_ORDER.map((kind) => ({
      kind,
      label: KIND_LABELS[kind],
      entries: entries.filter((entry) => entry.kind === kind && matchesQuery(entry, query)),
    })),
    [entries, query],
  )

  const pendingRailItems = useMemo(
    () => proposals.proposals.map((proposal) => ({
      id: proposal.id,
      label: proposalRailLabel(proposal),
    })),
    [proposals.proposals],
  )

  const selectedEntry = useMemo(
    () => (selectedId ? entries.find((entry) => entry.id === selectedId) ?? null : null),
    [entries, selectedId],
  )

  const handleNew = async (kind: CodexKind) => {
    if (!guardDirty()) return
    const navGen = ++navGenRef.current
    // Create OCC: expectedVersion must be null (no current-version lookup).
    const saved = await upsert(makeDraft(kind), null)
    if (!saved) return
    // User may have selected/edited a proposal while upsert was in flight.
    if (navGen !== navGenRef.current) return
    await proposals.select(null)
    if (navGen !== navGenRef.current) return
    setSelectedId(saved.id)
  }

  const handleSelect = (id: string) => {
    if (id === selectedId && !proposals.selectedId) return
    if (!guardDirty()) return
    navGenRef.current += 1
    void proposals.select(null)
    setSelectedId(id)
  }

  const handleSelectProposal = (id: string) => {
    if (id === proposals.selectedId) return
    if (!guardDirty()) return
    navGenRef.current += 1
    setSelectedId(null)
    void proposals.select(id)
  }

  const guardDirtyRef = useRef(guardDirty)
  guardDirtyRef.current = guardDirty
  const selectProposalRef = useRef(proposals.select)
  selectProposalRef.current = proposals.select
  const selectedProposalIdRef = useRef(proposals.selectedId)
  selectedProposalIdRef.current = proposals.selectedId

  // Deep-link: open a specific proposal (notification / parnassus:open-codex-proposal).
  // Must run through dirty guard — never silently discard drafts.
  useEffect(() => {
    if (!requestedProposalId) return
    if (requestedProposalToken == null) return
    const id = requestedProposalId
    const token = requestedProposalToken
    const clearIfCurrent = () => {
      onClearRequestedProposal?.({ proposalId: id, token })
    }
    if (id === selectedProposalIdRef.current) {
      clearIfCurrent()
      return
    }
    if (!guardDirtyRef.current()) {
      // Declined: keep drafts; clear only this request identity.
      clearIfCurrent()
      return
    }
    navGenRef.current += 1
    setSelectedId(null)
    void selectProposalRef.current(id).finally(() => {
      clearIfCurrent()
    })
  }, [requestedProposalId, requestedProposalToken, onClearRequestedProposal])

  const handleClose = () => {
    if (!guardDirty()) return
    onClose()
  }

  return (
    <div className="codex-screen app">
      <header className="titlebar codex-titlebar">
        <span className="tname">
          Parnassus · <b>《{bookTitle}》</b>
        </span>
        <span className="tcrumb">
          Workshop ▸ Codex 秘典
          {proposals.pendingCount > 0 ? ` · 待审变更 (${proposals.pendingCount})` : ''}
        </span>
        <button
          type="button"
          className="codex-close util-btn util-btn-icon"
          onClick={handleClose}
          aria-label="关闭秘典"
          title="关闭秘典"
        >
          <IconX size={14} />
        </button>
      </header>

      <div className="two codex-two">
        <CodexRail
          groups={groups}
          selectedId={selectedId}
          query={query}
          totalCount={entries.length}
          onQuery={setQuery}
          onSelect={handleSelect}
          onNew={(kind) => void handleNew(kind)}
          pendingProposals={pendingRailItems}
          selectedProposalId={proposals.selectedId}
          onSelectProposal={handleSelectProposal}
        />

        <div className="detail codex-detail">
          {error && <div className="codex-screen-error">{error}</div>}
          {proposals.error && <div className="codex-screen-error">{proposals.error}</div>}
          {loading && <div className="codex-screen-loading">读取秘典中…</div>}
          {!loading && entries.length === 0 && proposals.pendingCount === 0 && (
            <div className="codex-screen-empty">暂无秘典词条</div>
          )}
          {proposals.selectedId
            && proposals.detail
            && proposals.detail.proposal.id === proposals.selectedId ? (
            <CodexProposalReviewPanel
              detail={proposals.detail}
              busy={proposals.busy}
              error={proposals.error}
              onDirtyChange={handleProposalDirtyChange}
              onAccept={() => void runProposalDecision(() => proposals.accept())}
              onAcceptEdited={(edits) =>
                void runProposalDecision(() => proposals.acceptEdited(edits))
              }
              onReject={() => void runProposalDecision(() => proposals.reject())}
            />
          ) : proposals.selectedId && (proposals.busy || !proposals.detail) ? (
            <div className="codex-screen-loading">读取待审变更…</div>
          ) : selectedEntry ? (
            <CodexDetail bookId={bookId} entry={selectedEntry} onDirtyChange={setDetailDirty} plannedChapters={targetChapters} />
          ) : (
            !loading && (entries.length > 0 || proposals.pendingCount > 0) && (
              <div className="codex-detail-empty">
                {proposals.pendingCount > 0 ? '选择待审变更或左侧词条' : '选择左侧词条'}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  )
}
