import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OutlineDocument, OutlineNode, OutlinerProposal, ProposalMode } from '@muses/writing-contracts'
import { WorkshopProvider, useWorkshop } from './workshop-context.js'
import { WorkshopTopBar } from './WorkshopTopBar.js'
import { TimelineView } from './timeline/TimelineView.js'
import { KanbanView } from './kanban/KanbanView.js'
import { AdvisoryChips } from './AdvisoryChips.js'
import { ScratchpadDrawer } from './scratchpad/ScratchpadDrawer.js'
import { SeedPanel } from './SeedPanel.js'
import { StagedReviewPanel, type ApplyState } from './StagedReviewPanel.js'
import { DraftGuardConfirm } from './DraftGuardConfirm.js'
import { NewVolumeGuardModal } from './NewVolumeGuardModal.js'
import { BudgetPanel } from './BudgetPanel.js'
import { PurgeConfirmModal } from './PurgeConfirmModal.js'
import { ProposalBanner } from './ProposalBanner.js'
import { deriveAdvisoryChips, type AdvisoryChip } from './derive-node-state.js'
import { useOutline } from './hooks/useOutline.js'
import { useScratchpad } from './hooks/useScratchpad.js'
import { useOutlinerRun } from './hooks/useOutlinerRun.js'
import { runWorkshopDirtyGuard } from './workshop-dirty-registry.js'

interface WorkshopScreenProps {
  readonly bookId: string
  readonly bookTitle: string
  readonly genre?: string
  readonly hasStoryFrame: boolean
  readonly onClose?: () => void
  /**
   * Used by the "参考积累" advisory chip — switches the canvas back
   * out of the outline-workshop and into the Architect Workshop so
   * the author can finish their bookBible. CanvasView wires this to
   * its setOutlineWorkshopOpen(false) + setWorkshopReopened(true)
   * pair.
   */
   readonly onNavigateArchitect?: () => void
}

// D#16 settled-banner copy. Mirrors the mockup matrix: each mode gets a
// green-✓ lead + a bold subject + an optional context tail.
function settledMessage(proposal: OutlinerProposal, nodes: OutlineDocument['nodes']): string {
  const createItems = proposal.items.filter((i) => i.kind === 'create')
  switch (proposal.mode) {
    case 'volume-expand': {
      // The volume-expand proposal's create items are the new chapters;
      // their parent volume id is the proposal's anchor. Try to read
      // the volume title from nodes; fall back to a generic label.
      const parentVolId = (proposal as unknown as { volumeId?: string }).volumeId
      const vol = parentVolId ? nodes[parentVolId] : undefined
      return `已展开 ${vol?.title ?? '本卷'}`
    }
    case 'restructure':
      return '已重组大纲'
    case 'chapter-create':
    case 'single-chapter':
    default: {
      const first = createItems[0]
      const title = (first?.patch as { title?: unknown } | undefined)?.title
      return `已应用 ${typeof title === 'string' && title.trim() ? title.trim() : '新章节'}`
    }
  }
}

function settledContext(proposal: OutlinerProposal): string | undefined {
  const createCount = proposal.items.filter((i) => i.kind === 'create').length
  switch (proposal.mode) {
    case 'volume-expand':
      return createCount > 0 ? `新增 ${createCount} 章` : undefined
    case 'restructure':
      return `${proposal.items.length} 项`
    default:
      return undefined
  }
}

function WorkshopContent({
  bookId,
  bookTitle,
  genre,
  hasStoryFrame,
  onClose,
  onNavigateArchitect,
}: WorkshopScreenProps) {
  const { state, dispatch } = useWorkshop()
  const { doc, loading, error, reload } = useOutline(bookId)
  const { notes, loading: scratchpadLoading, setNotes } = useScratchpad(bookId)

  // A1 fix (tuna): single useOutlinerRun instance lives here in
  // WorkshopScreen. SeedPanel + all AI triggers receive its handlers
  // via props so the whole screen shares one "is anything running"
  // truth. A second instance in SeedPanel would double-subscribe to
  // completion/failure events and double-count running state.
  const outlinerRun = useOutlinerRun(bookId, doc?.version ?? 0)

  // D#15 — which run is active? useOutlinerRun only exposes
  // isRunning:boolean (not which mode/target), so WorkshopScreen tracks the
  // most-recently-started run itself. Each AI handler sets this ref
  // SYNCHRONOUSLY at the same spot it calls startRun, BEFORE isRunning flips
  // true. So by the time isRunning===true triggers a re-render, the ref is
  // already populated — no flash where the wrong button spins. When
  // isRunning is false, render reads every trigger as not-running regardless
  // of the (possibly stale) ref. A ref (not state) is correct here: the
  // value must be available in the very next render the isRunning flip
  // causes, and we never want setting it to itself trigger a render.
  const activeRunRef = useRef<{ mode: ProposalMode; volumeId?: string; label: string } | null>(null)

  // Which proposal StagedReviewPanel is open for. Set by ghost click
  // (onOpenReview) or auto-opened on cold-start completion (N3).
  const [activeProposalId, setActiveProposalId] = useState<string | null>(null)

  // Task B: draft guard — when "AI 起本节" is triggered and the
  // document-order last chapter is an uncertified draft with outline
  // content (beats or summary), hold the run and ask the author to
  // confirm. The proceed closure captures the real startRun call.
  const [draftGuard, setDraftGuard] = useState<{
    lastTitle: string
    proceed: () => void
  } | null>(null)

  // New-volume guard: when "AI 起本节" is triggered and the last chapter's
  // parent volume is expansion='complete', hold the run and ask the author
  // whether to start a new volume or stay in the current (rested) one.
  // The onSameVolume closure captures the real startRun call; the
  // onNewVolume closure captures the async new-volume-then-run path.
  const [newVolumeGuard, setNewVolumeGuard] = useState<{
    lastVolumeTitle: string
    nextChapterLabel: string
    onSameVolume: () => void
    onNewVolume: (targetChapterCount: number) => void
  } | null>(null)

  // Purge guard: a trash button on each 已起纲 chapter card opens this
  // confirm. handleRequestPurge captures the chapter + the CURRENT empty
  // volumes (0-chapter volumes) so the author sees exactly what the
  // confirm will sweep. handleConfirmPurge deletes the chapter, then the
  // post-delete empty volumes, threading the version forward.
  const [purgeTarget, setPurgeTarget] = useState<{
    chapterId: string
    chapterTitle: string
    emptyVolumeTitles: string[]
  } | null>(null)

  // The active proposal object, looked up from doc.proposals. Stays
  // null when activeProposalId is unset or the proposal vanished (got
  // resolved/expired server-side between render and click).
  const activeProposal = useMemo(() => {
    if (!activeProposalId || !doc) return null
    return doc.proposals[activeProposalId] ?? null
  }, [activeProposalId, doc])

  // Fix ①: auto-open StagedReviewPanel whenever a NEW pending proposal
  // appears, for EVERY mode (cold-start / volume-expand / chapter-create /
  // restructure) — not just cold-start. We track which pending proposal
  // ids we've already seen; when the doc gains a pending proposal that
  // isn't in that set, open it.
  //
  // This is deliberately decoupled from the outlinerRun.isRunning flip.
  // The run-complete event (event:outliner-complete) and the doc reload
  // (outline:changed) arrive on independent IPC channels and race, so
  // keying auto-open off isRunning silently dropped completions when the
  // doc hadn't updated yet. Keying off "a new proposal showed up" is
  // race-proof. Pre-existing proposals captured on the first doc load are
  // seeded into the set (not opened) so reopening the workshop never
  // auto-pops a stale proposal's panel.
  const seenPendingIdsRef = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!doc) return
    const pending = Object.values(doc.proposals).filter(
      (p) => p.status === 'pending',
    )
    if (seenPendingIdsRef.current === null) {
      // First doc load: remember existing pending proposals without
      // auto-opening any of them.
      seenPendingIdsRef.current = new Set(pending.map((p) => p.id))
      return
    }
    const seen = seenPendingIdsRef.current
    const fresh = pending.filter((p) => !seen.has(p.id))
    for (const p of pending) seen.add(p.id)
    if (fresh.length > 0) {
      // createdAt is an ISO string; lexicographic compare = chronological.
      const newest = fresh.reduce((a, b) => (a.createdAt > b.createdAt ? a : b))
      setActiveProposalId(newest.id)
    }
  }, [doc])

  // Navigation targets are derived from the OutlineDocument tree
  // structure (root.children → volumes → chapters), not from
  // Object.values(doc.nodes) iteration which falls back to insertion
  // order. Walking root.children gives the author the leftmost
  // volume / leftmost chapter they actually see on Timeline.
  const navTargets = useMemo(() => computeNavTargets(doc), [doc])

  // Advisory chip navigation: each chip pins (or routes to) the
  // node the author should fill in next. Stays a no-op when doc
  // isn't loaded yet so spurious clicks during the loading state
  // don't dispatch with stale data.
  const handleChipNavigate = useCallback(
    async (chipId: AdvisoryChip['id']) => {
      if (!doc) return
      switch (chipId) {
        case 'reference':
          if (await runWorkshopDirtyGuard()) {
            onNavigateArchitect?.()
          }
          return
        case 'premise':
          dispatch({ type: 'PIN_NODE', nodeId: doc.rootId })
          return
        case 'setting':
          if (navTargets.firstVolumeId) {
            dispatch({ type: 'PIN_NODE', nodeId: navTargets.firstVolumeId })
          }
          return
        case 'outline':
          if (navTargets.firstCertifiedChapterId) {
            dispatch({ type: 'PIN_NODE', nodeId: navTargets.firstCertifiedChapterId })
          }
          return
        case 'firstChapter':
          if (navTargets.firstChapterId) {
            dispatch({ type: 'PIN_NODE', nodeId: navTargets.firstChapterId })
          }
          return
      }
    },
    [doc, dispatch, onNavigateArchitect, navTargets],
  )

  // Per-chip clickability — keeps "todo" chips visible as advisory
  // status but renders them static when their target doesn't exist
  // yet, so the user never clicks a chip that would silently no-op.
  // Closes the dead-control gap miko + sumi flagged on every prior
  // batch.
  const isChipClickable = useCallback(
    (chip: AdvisoryChip): boolean => {
      switch (chip.id) {
        case 'reference':
          return onNavigateArchitect != null
        case 'premise':
          return false
        case 'setting':
          return false
        case 'outline':
          return navTargets.firstCertifiedChapterId != null
        case 'firstChapter':
          return navTargets.firstChapterId != null
        default:
          return false
      }
    },
    [doc, onNavigateArchitect, navTargets],
  )

  // AI trigger handlers — all route through the single useOutlinerRun
  // instance. Each builds the mode-specific context the OutlinerAgent
  // expects (ColdStartContext / VolumeExpandContext / etc.). The
  // handler itself is hide-on-undef: if outlinerRun.startRun isn't
  // available (it always is, but the pattern keeps the contract
  // uniform with the other hide-on-undef buttons), the trigger stays
  // absent. Running state disables + spinners (N2); capability-missing
  // hides (no handler passed to the child component).
  // Ship 3: budget panel state. handleExpandVolumeWithAI opens this panel
  // instead of startRun directly; handleConfirmExpand does the real run
  // with expectedChapterCount + targetChapterCount.
  const [budgetPanel, setBudgetPanel] = useState<{
    volumeId: string
    volumeTitle: string
    currentCount: number
    existingChapters: ReadonlyArray<{ title: string; summary: string; written: boolean }>
    existingSiblingTitles: string[]
    targetChapterCount?: number
  } | null>(null)

  const handleExpandVolumeWithAI = useCallback(
    (volumeId: string) => {
      if (!doc) return
      const volume = doc.nodes[volumeId]
      if (!volume || volume.type !== 'volume') return
      // Fix ④: hand the run THIS volume's existing chapters so it continues
      // after them and never regenerates the already-written 卷首章.
      const existingChapters = volume.children
        .map((cid) => doc.nodes[cid])
        .filter((n): n is OutlineNode => n?.type === 'chapter')
        .map((n) => ({
          title: n.title,
          summary: nodeSummaryText(n),
          written: WRITTEN_CONTENT_STATUSES.has(n.contentStatus),
        }))
      // existingSiblingTitles is narrative context = sibling VOLUMES, not
      // this volume's chapters (the old code mislabeled the volume's own
      // chapters as sibling volumes).
      const root = doc.nodes[doc.rootId]
      const existingSiblingTitles = (root?.children ?? [])
        .map((cid) => doc.nodes[cid])
        .filter((n): n is OutlineNode => n?.type === 'volume' && n.id !== volumeId)
        .map((n) => n.title)
      // Ship 3: don't startRun directly — open the budget panel so the
      // author sets the expected chapter count for this batch (and sees
      // the two-stage over-15 warning). handleConfirmExpand does the
      // actual startRun with expectedChapterCount + targetChapterCount.
      setBudgetPanel({
        volumeId,
        volumeTitle: volume.title,
        currentCount: existingChapters.length,
        existingChapters,
        existingSiblingTitles,
        ...(volume.targetChapterCount !== undefined
          ? { targetChapterCount: volume.targetChapterCount }
          : {}),
      })
    },
    [doc],
  )

  const handleConfirmExpand = useCallback(
    (expectedChapterCount: number) => {
      if (!budgetPanel || !doc) return
      const { volumeId, volumeTitle, existingChapters, existingSiblingTitles, targetChapterCount } = budgetPanel
      // D#15: record this run BEFORE startRun so the volume's expand button
      // spins in place (label 「{卷名}展开中…」) the moment isRunning flips.
      activeRunRef.current = {
        mode: 'volume-expand',
        volumeId,
        label: `${volumeTitle}展开中…`,
      }
      outlinerRun.startRun('volume-expand', {
        volumeId,
        volumeTitle,
        existingSiblingTitles,
        existingChapters,
        bookBibleSummary: '',
        expectedChapterCount,
        ...(targetChapterCount !== undefined ? { targetChapterCount } : {}),
      })
    },
    [budgetPanel, doc, outlinerRun],
  )

  const handleEditTarget = useCallback(async (volumeId: string, next: number) => {
    if (!doc) return
    await window.muses?.outline.updateNode({
      bookId,
      nodeId: volumeId,
      patch: { targetChapterCount: next },
      expectedVersion: doc.version,
    })
    void reload()
  }, [doc, bookId, reload])

  // New-volume action invoked by the new-volume guard's "✦ 起新卷"
  // button. Creates a fresh volume under root via the preload IPC
  // (createNode), then starts a chapter-create run anchored on the new
  // volume. The new volume's title defaults to「第N卷」where N is the
  // new volume count. neighborSummaries carries the document-order last
  // chapter (the previous volume's last chapter) so the new volume's
  // opening chapter keeps cross-volume continuity instead of being told
  // "前序章摘要缺失". chapterNumber is the caller-computed next number.
  const handleStartNewVolume = useCallback(async (
    targetChapterCount: number,
    chapterNumber: number,
    neighborSummaries: ReadonlyArray<{ chapter: number; title: string; summary: string }>,
  ) => {
    if (!doc) return
    const root = doc.nodes[doc.rootId]
    if (!root) return
    const volumeCount = root.children
      .map((cid) => doc.nodes[cid])
      .filter((n): n is OutlineNode => n?.type === 'volume')
      .length
    const volumeInput = {
      type: 'volume' as const,
      version: 0,
      title: `第${volumeCount + 1}卷`,
      synopsis: {
        synopsisTemplate: 'volume-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'human_draft' as const,
      },
      contentStatus: 'planned' as const,
      provenance: { source: 'human' as const },
      children: [],
      wordCount: 0,
      ...(targetChapterCount > 0 ? { targetChapterCount } : {}),
    }
    const beforeIds = new Set(Object.keys(doc.nodes))
    const updated = await window.muses?.outline.createNode({
      bookId,
      parentId: doc.rootId,
      node: volumeInput,
      expectedVersion: doc.version,
    })
    if (!updated) return
    const newVolId = Object.keys(updated.nodes).find((id) => !beforeIds.has(id))
    if (!newVolId) return
    // D#15: chapter-create via the new-volume path — the add-slot spins.
    activeRunRef.current = {
      mode: 'chapter-create',
      label: `第${chapterNumber}章生成中…`,
    }
    outlinerRun.startRun('chapter-create', {
      parentId: newVolId,
      chapterNumber,
      neighborSummaries,
      bookBibleSummary: '',
    })
  }, [doc, bookId, outlinerRun])

  const handleAddChapterAI = useCallback(() => {
    if (!doc) return
    // "AI 起本节" creates a brand-new NEXT chapter (chapter-create mode →
    // a `create` proposal); it must NOT update the last existing chapter.
    // The old wiring routed this through single-chapter (update) anchored on
    // the last chapter, so when that chapter already had human-written
    // content the apply guard blocked it (canApply=false) and the ghost was
    // pinned to that chapter instead of the new add-slot at the end.
    //
    // Three-layer book fix (tuna MED): root.children is volumes, not
    // chapters. Walk the tree (root → volumes → volume.children, or root →
    // chapters for two-layer books), tracking each chapter's parent so the
    // new chapter is appended under the same parent as the current last
    // chapter.
    //
    // Task A (chapter-numbering fix): last = document-order last chapter
    // (chapters are already collected in tree order). chapterNumber uses
    // max(chapters.length, maxPc) + 1 so unseeded draft chapters (no
    // pipelineChapter) are still counted, and neighborSummaries uses the
    // document-order last chapter (which may itself be an unseeded draft).
    const root = doc.nodes[doc.rootId]
    const chapters: Array<{ node: OutlineNode; parentId: string }> = []
    if (root) {
      for (const childId of root.children) {
        const child = doc.nodes[childId]
        if (!child) continue
        if (child.type === 'volume') {
          for (const grandId of child.children) {
            const grand = doc.nodes[grandId]
            if (grand?.type === 'chapter') chapters.push({ node: grand, parentId: child.id })
          }
        } else if (child.type === 'chapter') {
          chapters.push({ node: child, parentId: doc.rootId })
        }
      }
    }
    const last = chapters.length > 0
      ? (chapters[chapters.length - 1] ?? null)
      : null
    const maxPc = chapters.reduce(
      (m, c) => Math.max(m, c.node.pipelineChapter ?? 0),
      0,
    )
    // Parent for the new chapter: the last chapter's parent. With no chapters
    // yet, fall back to the last volume under root (so a three-layer book
    // still lands the new chapter inside a volume), else root itself.
    const fallbackParentId = root
      ? ([...root.children].reverse().find((cid) => doc.nodes[cid]?.type === 'volume') ?? doc.rootId)
      : doc.rootId
    // A trailing EMPTY volume (left behind by a prior ✦起新卷 whose chapter was
    // never applied) holds no chapters, so it is invisible to the chapter walk
    // above and `last` still points into the previous (possibly complete) volume.
    // Anchor the new chapter on that waiting empty volume instead of re-firing the
    // new-volume guard against the previous complete volume.
    const trailingVolume = root
      ? [...root.children]
          .map((cid) => doc.nodes[cid])
          .reverse()
          .find((n): n is OutlineNode => n?.type === 'volume')
      : undefined
    const trailingVolumeEmpty =
      trailingVolume !== undefined &&
      trailingVolume.expansion !== 'complete' &&
      trailingVolume.children.filter((cid) => doc.nodes[cid]?.type === 'chapter').length === 0
    const parentId = trailingVolumeEmpty
      ? trailingVolume.id
      : (last?.parentId ?? fallbackParentId)
    const chapterNumber = Math.max(chapters.length, maxPc) + 1
    // Document-order last chapter as the neighbour summary. For a same-volume
    // run this is the previous chapter; for a new-volume run it is the
    // previous volume's last chapter (cross-volume continuity).
    const neighborSummaries = last
      ? [{
          chapter: last.node.pipelineChapter ?? chapterNumber - 1,
          title: last.node.title,
          summary: nodeSummaryText(last.node),
        }]
      : []
    const actuallyStartRun = () => {
      // D#15: chapter-create (same-volume) — the end add-slot spins with
      // 「第 N 章生成中…」 (N = the next chapter number).
      activeRunRef.current = {
        mode: 'chapter-create',
        label: `第${chapterNumber}章生成中…`,
      }
      outlinerRun.startRun('chapter-create', {
        parentId,
        chapterNumber,
        neighborSummaries,
        bookBibleSummary: '',
      })
    }
    // New-volume guard: if the last chapter's parent volume is marked
    // expansion='complete' (rested), ask the author whether to start a
    // new volume or stay in the current one. This takes priority over
    // the draft guard below — a rested volume's last chapter is by
    // definition certified, so the draft guard would not fire anyway;
    // the explicit return keeps the two guards from stacking.
    const lastVolume = doc.nodes[parentId]
    const lastVolumeComplete =
      lastVolume?.type === 'volume' && lastVolume.expansion === 'complete'
    if (lastVolumeComplete) {
      setNewVolumeGuard({
        lastVolumeTitle: lastVolume.title || lastVolume.id,
        nextChapterLabel: `第${chapterNumber}章`,
        onSameVolume: () => {
          setNewVolumeGuard(null)
          actuallyStartRun()
        },
        onNewVolume: (t) => {
          setNewVolumeGuard(null)
          void handleStartNewVolume(t, chapterNumber, neighborSummaries)
        },
      })
      return
    }
    // Task B: if the last chapter is an uncertified draft with outline
    // content, hold the run and ask the author to confirm before
    // starting another chapter.
    const hasOutlineContent =
      last !== null &&
      (last.node.synopsis.beats.length > 0 ||
        last.node.synopsis.summary.trim() !== '')
    if (last !== null && hasOutlineContent && last.node.synopsis.reviewState !== 'certified') {
      setDraftGuard({
        lastTitle: last.node.title,
        proceed: () => {
          setDraftGuard(null)
          actuallyStartRun()
        },
      })
    } else {
      actuallyStartRun()
    }
  }, [doc, outlinerRun, handleStartNewVolume])

  const handleRestructureAI = useCallback(() => {
    if (!doc) return
    // D#15: restructure — the top bar's "AI 建议重组" button reads
    // 「结构重组中…」 with the spinner while this run is live.
    activeRunRef.current = {
      mode: 'restructure',
      label: '结构重组中…',
    }
    outlinerRun.startRun('restructure', {
      selectedNodeIds: [],
      treeSnapshot: '', // IPC layer serializes the doc
    })
  }, [doc, outlinerRun])

  // Open the purge confirm for a 已起纲 chapter. Captures the chapter
  // title and the CURRENT empty-volume titles (volumes under root holding
  // zero chapter children) so the modal previews exactly what will be
  // swept. The actual delete happens in handleConfirmPurge.
  const handleRequestPurge = useCallback((chapterId: string) => {
    if (!doc) return
    const node = doc.nodes[chapterId]
    if (!node) return
    const emptyVolumeTitles = (doc.nodes[doc.rootId]?.children ?? [])
      .map((cid) => doc.nodes[cid])
      .filter(
        (n): n is OutlineNode =>
          n?.type === 'volume' &&
          n.children.filter((gc) => doc.nodes[gc]?.type === 'chapter').length === 0,
      )
      .map((n) => n.title)
    setPurgeTarget({ chapterId, chapterTitle: node.title, emptyVolumeTitles })
  }, [doc])

  // Confirm: delete the chapter, then sweep any empty volumes from the
  // POST-DELETE doc (catches volumes newly emptied by the delete). Each
  // deleteNode bumps version by 1 and the main handler rejects a stale
  // expectedVersion, so the returned doc's version MUST be threaded forward
  // before the next call (same pattern as handleStartNewVolume's createNode).
  const handleConfirmPurge = useCallback(async () => {
    if (!doc || !purgeTarget) return
    let cur: OutlineDocument | undefined = doc
    cur = await window.muses?.outline.deleteNode({
      bookId,
      nodeId: purgeTarget.chapterId,
      expectedVersion: cur.version,
    })
    if (!cur) {
      setPurgeTarget(null)
      return
    }
    const emptyVolIds = (cur.nodes[cur.rootId]?.children ?? []).filter((cid) => {
      const n = cur!.nodes[cid]
      return (
        n?.type === 'volume' &&
        n.children.filter((gc) => cur!.nodes[gc]?.type === 'chapter').length === 0
      )
    })
    for (const volId of emptyVolIds) {
      const next = await window.muses?.outline.deleteNode({
        bookId,
        nodeId: volId,
        expectedVersion: cur.version,
      })
      if (!next) break
      cur = next
    }
    setPurgeTarget(null)
    void reload()
  }, [doc, purgeTarget, bookId, reload])

  // Ghost click -> open StagedReviewPanel for that proposal.
  const handleOpenReview = useCallback((proposalId: string) => {
    setActiveProposalId(proposalId)
  }, [])

  const handleCloseReview = useCallback(() => {
    setActiveProposalId(null)
  }, [])

  // D#16: settled banner — when StagedReviewPanel applies every checked
  // item cleanly, the panel collapses and this top-center capsule takes
  // over: green ✓ + message + 5s depleting ring + 「撤销」. Revert goes
  // through window.muses.outline.revertProposal using the post-apply
  // version (applyState.newVersion), exactly like the old inline toast.
  // The countdown auto-dismisses the banner on expiry.
  const [settledBanner, setSettledBanner] = useState<{
    proposal: OutlinerProposal
    applyState: ApplyState
    countdown: number
  } | null>(null)
  const settledTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const clearSettledCountdown = useCallback(() => {
    if (settledTimerRef.current != null) {
      clearInterval(settledTimerRef.current)
      settledTimerRef.current = null
    }
    setSettledBanner(null)
  }, [])

  useEffect(() => {
    return () => {
      if (settledTimerRef.current != null) {
        clearInterval(settledTimerRef.current)
      }
    }
  }, [])

  const handleSettled = useCallback(
    (proposal: OutlinerProposal, applyState: ApplyState) => {
      setSettledBanner({ proposal, applyState, countdown: 5 })
      settledTimerRef.current = setInterval(() => {
        setSettledBanner((prev) => {
          if (prev == null) return null
          if (prev.countdown <= 1) {
            if (settledTimerRef.current != null) {
              clearInterval(settledTimerRef.current)
              settledTimerRef.current = null
            }
            return null
          }
          return { ...prev, countdown: prev.countdown - 1 }
        })
      }, 1000)
    },
    [],
  )

  const [settledUndoing, setSettledUndoing] = useState(false)
  const handleSettledUndo = useCallback(async () => {
    if (!settledBanner || settledUndoing) return
    setSettledUndoing(true)
    if (settledTimerRef.current != null) {
      clearInterval(settledTimerRef.current)
      settledTimerRef.current = null
    }
    try {
      await window.muses?.outline.revertProposal({
        bookId,
        proposalId: settledBanner.proposal.id,
        expectedVersion: settledBanner.applyState.newVersion,
      })
      setSettledBanner(null)
    } catch {
      // Revert failed — keep the banner dismissed; the apply stands.
      // (Surfacing this error would need a banner-internal error state;
      // for now the author can reopen the proposal if needed.)
    } finally {
      setSettledUndoing(false)
    }
  }, [settledBanner, settledUndoing, bookId])

  // Compute empty state: root.children.length === 0 (B2 fix, tuna).
  // NOT "no chapter nodes" — cold-start produces volumes, so a
  // "no chapters" check would re-show SeedPanel after cold-start
  // completes (volumes exist, chapters don't yet). The root-children
  // check correctly hides SeedPanel once any volume lands.
  const rootEmpty = doc ? isRootEmpty(doc) : false

  // D#15 — derive per-trigger running flags from the active-run ref. Only
  // meaningful while isRunning is true; when it's false every flag reads
  // false regardless of the (possibly stale) ref. The ref was set
  // synchronously at startRun, so it's already populated by the time the
  // isRunning flip causes this render — no wrong-button flash.
  const running = outlinerRun.isRunning
  const activeRun = activeRunRef.current
  const chapterRunning = running && activeRun?.mode === 'chapter-create'
  const restructureRunning = running && activeRun?.mode === 'restructure'
  const volumeRunningId =
    running && activeRun?.mode === 'volume-expand' ? (activeRun.volumeId ?? null) : null

  const topBarProps = {
    bookTitle,
    ...(genre ? { genre } : {}),
    ...(onClose ? { onClose } : {}),
    // AI restructure trigger: hide-on-undef. Pass undefined when the
    // doc isn't loaded yet or root is empty (restructure on an empty
    // doc is nonsensical). aiRunning is the GLOBAL one-run-at-a-time
    // disable; restructureRunning (D#15) spins+labels the button only
    // when the active run is actually a restructure.
    ...(doc && !rootEmpty
      ? {
          onRestructureAI: handleRestructureAI,
          aiRunning: outlinerRun.isRunning,
          restructureRunning,
          // Fix 3: restructure stays abortable now that the bottom global
          // AiSpinner (the old only-abort) is gone. cancelRun aborts the
          // active run; the top bar only surfaces the 中止 while
          // restructureRunning is true.
          onAbortRestructure: outlinerRun.cancelRun,
        }
      : {}),
  }

  if (loading) {
    return (
      <div className="ow-screen">
        <WorkshopTopBar {...topBarProps} />
        <div className="ow-loading">加载大纲中...</div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="ow-screen">
        <WorkshopTopBar {...topBarProps} />
        <div className="ow-error">
          加载失败：{error.message}
          <button className="ow-error-reload" onClick={() => void reload()}>重试</button>
        </div>
      </div>
    )
  }

  if (!doc) {
    return (
      <div className="ow-screen">
        <WorkshopTopBar {...topBarProps} />
        <div className="ow-empty">大纲为空</div>
      </div>
    )
  }

  // B2 fix: empty outline (root.children.length === 0) shows SeedPanel
  // instead of the old "大纲为空" dead-end. SeedPanel receives the
  // single useOutlinerRun instance's handlers (A1 fix — no dual hook).
  if (rootEmpty) {
    return (
      <div className="ow-screen">
        <WorkshopTopBar {...topBarProps} />
        <SeedPanel
          bookId={bookId}
          docVersion={doc.version}
          {...(genre ? { genre } : {})}
          run={outlinerRun}
        />
        <ScratchpadDrawer notes={notes} onNotesChange={setNotes} loading={scratchpadLoading} bookId={bookId} />
      </div>
    )
  }

  const chips = deriveAdvisoryChips(doc, hasStoryFrame)

  return (
    <div className="ow-screen">
      <WorkshopTopBar {...topBarProps} />
      <AdvisoryChips
        chips={chips}
        onChipClick={(chip) => handleChipNavigate(chip.id)}
        isClickable={isChipClickable}
      />
      {outlinerRun.error && (
        <div className="ow-cert-conflict" role="alert">
          <span>AI 生成失败：{outlinerRun.error}</span>
          <button
            type="button"
            className="ow-cert-conflict-reload"
            onClick={outlinerRun.clearError}
          >
            知道了
          </button>
        </div>
      )}
      <div className="ow-view-deck">
        {/* key={bookId} forces unmount on book switch so per-book local
            state (dismissedProposals, hover/scroll position) resets
            cleanly instead of bleeding between books. */}
        {state.view === 'timeline' && (
          // One-run-at-a-time disable (unchanged): the `isRunning` spread
          // drops the AI trigger handlers while ANY run is in flight so a
          // second run can't be started. The D#15 spinner indicators
          // (addChapterRunning / volumeRunningId / *Label) are passed
          // independently of that drop so the triggering button keeps
          // spinning while its own run runs. Fix 3: onAbort (=cancelRun) is
          // only wired while a run is live so the idle timeline carries no
          // dead handler; TimelineView forwards it to whichever in-place
          // spinner is running.
          <TimelineView
            key={bookId}
            doc={doc}
            bookId={bookId}
            onReload={reload}
            onOpenReview={handleOpenReview}
            activeProposalId={activeProposalId}
            addChapterRunning={chapterRunning}
            volumeRunningId={volumeRunningId}
            {...(handleRequestPurge ? { onPurgeChapter: handleRequestPurge } : {})}
            onEditTarget={handleEditTarget}
            {...(outlinerRun.isRunning ? {} : {
              onExpandVolumeWithAI: handleExpandVolumeWithAI,
              onAddChapterAI: handleAddChapterAI,
            })}
            {...(chapterRunning && activeRun?.label
              ? { addChapterRunningLabel: activeRun.label }
              : {})}
            {...(volumeRunningId && activeRun?.label
              ? { volumeRunningLabel: activeRun.label }
              : {})}
            {...(outlinerRun.isRunning ? { onAbort: outlinerRun.cancelRun } : {})}
          />
        )}
        {state.view === 'kanban' && <KanbanView doc={doc} />}
        {/* StagedReviewPanel — full-height right drawer anchored over the
            canvas (fix C). Opened by ghost/banner click (onOpenReview) or
            auto-opened on any new proposal (fix ①). Closes via onClose or when
            the proposal resolves server-side (activeProposal becomes null). */}
        {activeProposal && (
          <StagedReviewPanel
            proposal={activeProposal}
            nodes={doc.nodes}
            bookId={bookId}
            docVersion={doc.version}
            onClose={handleCloseReview}
            onSettled={(applyState) => handleSettled(activeProposal, applyState)}
          />
        )}
        {/* Fix 1: settled banner mounts INSIDE the canvas deck (.ow-view-deck
            is position:relative), so .ow-proposal-banner's top:12px resolves
            against the canvas top — the SAME top-center slot as the
            review/vexpand banner (rendered in .ow-tl-wrap, also flex:1 inside
            this deck). Mounting it at the .ow-screen root made top:12px resolve
            against the window, overlapping the title bar + chip row. */}
        {settledBanner && (() => {
          const ctx = settledContext(settledBanner.proposal)
          return (
            <ProposalBanner
              state="settled"
              mode={settledBanner.proposal.mode}
              message={settledMessage(settledBanner.proposal, doc.nodes)}
              {...(ctx ? { context: ctx } : {})}
              countdown={settledBanner.countdown}
              undoing={settledUndoing}
              onUndo={() => void handleSettledUndo()}
            />
          )
        })()}
      </div>
      {/* Fix 3: the bottom "AI 正在生成提案..." AiSpinner was removed. Its abort
          now lives in-place on each run's running spinner (add-slot /
          VolumeHeader / restructure top-bar). Removing the bottom row also
          stops it pushing the scrollbar up. SeedPanel keeps its own cold-start
          AiSpinner. */}
      <ScratchpadDrawer notes={notes} onNotesChange={setNotes} loading={scratchpadLoading} bookId={bookId} />
      {draftGuard && (
        <DraftGuardConfirm
          lastTitle={draftGuard.lastTitle}
          onProceed={draftGuard.proceed}
          onCancel={() => setDraftGuard(null)}
        />
      )}
      {newVolumeGuard && (
        <NewVolumeGuardModal
          lastVolumeTitle={newVolumeGuard.lastVolumeTitle}
          nextChapterLabel={newVolumeGuard.nextChapterLabel}
          onNewVolume={newVolumeGuard.onNewVolume}
          onSameVolume={newVolumeGuard.onSameVolume}
          onCancel={() => setNewVolumeGuard(null)}
        />
      )}
      {purgeTarget && (
        <PurgeConfirmModal
          chapterTitle={purgeTarget.chapterTitle}
          emptyVolumeTitles={purgeTarget.emptyVolumeTitles}
          onConfirm={() => void handleConfirmPurge()}
          onCancel={() => setPurgeTarget(null)}
        />
      )}
      {budgetPanel && (
        <BudgetPanel
          volumeTitle={budgetPanel.volumeTitle}
          currentCount={budgetPanel.currentCount}
          {...(budgetPanel.targetChapterCount !== undefined
            ? { targetChapterCount: budgetPanel.targetChapterCount }
            : {})}
          onConfirm={(n) => {
            handleConfirmExpand(n)
            setBudgetPanel(null)
          }}
          onCancel={() => setBudgetPanel(null)}
        />
      )}
    </div>
  )
}

export function WorkshopScreen(props: WorkshopScreenProps) {
  return (
    <WorkshopProvider>
      <WorkshopContent {...props} />
    </WorkshopProvider>
  )
}

interface NavTargets {
  readonly firstVolumeId: string | null
  readonly firstChapterId: string | null
  readonly firstCertifiedChapterId: string | null
}

const EMPTY_NAV_TARGETS: NavTargets = {
  firstVolumeId: null,
  firstChapterId: null,
  firstCertifiedChapterId: null,
}

/**
 * Walk the OutlineDocument tree via root.children → volume.children
 * to derive nav anchors. Falls back to root.children for books whose
 * chapters hang directly off root (volumes optional in P8-1).
 */
function computeNavTargets(doc: OutlineDocument | null): NavTargets {
  if (!doc) return EMPTY_NAV_TARGETS
  const root = doc.nodes[doc.rootId]
  if (!root) return EMPTY_NAV_TARGETS

  let firstVolumeId: string | null = null
  const chapters: OutlineNode[] = []

  for (const childId of root.children) {
    const child = doc.nodes[childId]
    if (!child) continue
    if (child.type === 'volume') {
      if (!firstVolumeId) firstVolumeId = child.id
      for (const grandId of child.children) {
        const grand = doc.nodes[grandId]
        if (grand?.type === 'chapter') chapters.push(grand)
      }
    } else if (child.type === 'chapter') {
      chapters.push(child)
    }
  }

  // pipelineChapter is the canonical ordering; undefined sorts last
  // so newly-created chapters without an assignment don't accidentally
  // out-rank existing ones.
  const sortedChapters = chapters
    .slice()
    .sort(
      (a, b) =>
        (a.pipelineChapter ?? Number.POSITIVE_INFINITY) -
        (b.pipelineChapter ?? Number.POSITIVE_INFINITY),
    )

  const firstChapterId = sortedChapters[0]?.id ?? null
  const firstCertifiedChapterId =
    sortedChapters.find((c) => c.synopsis.reviewState === 'certified')?.id ?? null

  return {
    firstVolumeId,
    firstChapterId,
    firstCertifiedChapterId,
  }
}

export const __testing = { computeNavTargets, isRootEmpty }

/**
 * B2 fix (tuna): the empty-state check is root.children.length === 0,
 * NOT "no chapter nodes". Cold-start produces volumes, so a doc with
 * volumes-but-no-chapters is NOT empty — SeedPanel must hide once the
 * first volume lands, or it would re-show after cold-start completes.
 */
function isRootEmpty(doc: OutlineDocument): boolean {
  const root = doc.nodes[doc.rootId]
  return root ? root.children.length === 0 : true
}

// Content statuses that mean the chapter body has actually been written
// (used to flag existing chapters for volume-expand so the run continues
// after them instead of regenerating a written 卷首章).
const WRITTEN_CONTENT_STATUSES: ReadonlySet<string> = new Set([
  'drafted',
  'revised',
  'completed',
])

/**
 * Fix ③: the text summary used as AI-trigger neighbor context. A chapter
 * drafted by the pipeline keeps an empty outline `synopsis.summary` — the
 * pipeline writes its prose summary into `aiSummary.events` instead. Prefer
 * the author's outline synopsis when present, else fall back to the
 * pipeline's aiSummary so a "AI 起本节" / "AI 展开本卷" run isn't told the
 * prior chapter "只有标题".
 */
function nodeSummaryText(node: OutlineNode): string {
  const synopsisSummary = node.synopsis.summary?.trim()
  if (synopsisSummary) return synopsisSummary
  return node.aiSummary?.events?.trim() ?? ''
}
