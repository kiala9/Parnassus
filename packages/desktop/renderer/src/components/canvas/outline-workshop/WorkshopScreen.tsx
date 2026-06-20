import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'
import { WorkshopProvider, useWorkshop } from './workshop-context.js'
import { WorkshopTopBar } from './WorkshopTopBar.js'
import { TimelineView } from './timeline/TimelineView.js'
import { KanbanView } from './kanban/KanbanView.js'
import { AdvisoryChips } from './AdvisoryChips.js'
import { ScratchpadDrawer } from './scratchpad/ScratchpadDrawer.js'
import { SeedPanel } from './SeedPanel.js'
import { StagedReviewPanel } from './StagedReviewPanel.js'
import { AiSpinner } from './timeline/AiSpinner.js'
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
  readonly onBeginNextChapter?: () => void
  /**
   * Used by the "参考积累" advisory chip — switches the canvas back
   * out of the outline-workshop and into the Architect Workshop so
   * the author can finish their bookBible. CanvasView wires this to
   * its setOutlineWorkshopOpen(false) + setWorkshopReopened(true)
   * pair.
   */
  readonly onNavigateArchitect?: () => void
}

function WorkshopContent({
  bookId,
  bookTitle,
  genre,
  hasStoryFrame,
  onBeginNextChapter,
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

  // Which proposal StagedReviewPanel is open for. Set by ghost click
  // (onOpenReview) or auto-opened on cold-start completion (N3).
  const [activeProposalId, setActiveProposalId] = useState<string | null>(null)

  // The active proposal object, looked up from doc.proposals. Stays
  // null when activeProposalId is unset or the proposal vanished (got
  // resolved/expired server-side between render and click).
  const activeProposal = useMemo(() => {
    if (!activeProposalId || !doc) return null
    return doc.proposals[activeProposalId] ?? null
  }, [activeProposalId, doc])

  // N3 (tuna, implementer discretion): auto-open StagedReviewPanel on
  // cold-start completion. Track whether the root was empty before the
  // run; when the run completes (isRunning flips false) and the doc
  // now has a fresh pending proposal, open it automatically. Other
  // modes (volume-expand/single-chapter/restructure) show the ghost
  // indicator only — the author clicks to review.
  const wasEmptyBeforeRunRef = useRef(false)
  const sawRunningRef = useRef(false)
  useEffect(() => {
    // Remember "root was empty" at the moment a run starts so the
    // auto-open on completion only fires for cold-start-shaped runs.
    if (outlinerRun.isRunning) {
      sawRunningRef.current = true
      if (doc) {
        const root = doc.nodes[doc.rootId]
        wasEmptyBeforeRunRef.current = root ? root.children.length === 0 : false
      }
      return
    }
    // Run just ended (isRunning false) and we had seen it running.
    if (sawRunningRef.current && wasEmptyBeforeRunRef.current && doc) {
      sawRunningRef.current = false
      wasEmptyBeforeRunRef.current = false
      // Find the newest pending proposal and auto-open it. createdAt
      // is an ISO string; lexicographic compare = chronological.
      const pending = Object.values(doc.proposals).filter(
        (p) => p.status === 'pending',
      )
      if (pending.length > 0) {
        const newest = pending.reduce((a, b) =>
          a.createdAt > b.createdAt ? a : b,
        )
        setActiveProposalId(newest.id)
      }
    }
  }, [outlinerRun.isRunning, doc])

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

  // "开始下一章" is navigation-only: pin the first chapter that is
  // certified but not yet drafted so the author lands inside the
  // pipeline starting point. The actual Pipeline trigger sits inside
  // ChapterPanel.Pipeline (Batch 3); this button never starts a
  // long-running task on its own. Hidden when no eligible chapter
  // exists so it doesn't ship as a clickable no-op.
  const nextChapterId = navTargets.nextEligibleChapterId
  const handleStartNextChapter = useCallback(() => {
    if (nextChapterId) {
      dispatch({ type: 'PIN_NODE', nodeId: nextChapterId })
    }
  }, [nextChapterId, dispatch])

  const effectiveBeginNextChapter =
    onBeginNextChapter ?? (nextChapterId ? handleStartNextChapter : undefined)

  // AI trigger handlers — all route through the single useOutlinerRun
  // instance. Each builds the mode-specific context the OutlinerAgent
  // expects (ColdStartContext / VolumeExpandContext / etc.). The
  // handler itself is hide-on-undef: if outlinerRun.startRun isn't
  // available (it always is, but the pattern keeps the contract
  // uniform with the other hide-on-undef buttons), the trigger stays
  // absent. Running state disables + spinners (N2); capability-missing
  // hides (no handler passed to the child component).
  const handleExpandVolumeWithAI = useCallback(
    (volumeId: string) => {
      if (!doc) return
      const volume = doc.nodes[volumeId]
      if (!volume || volume.type !== 'volume') return
      const existingSiblingTitles = volume.children
        .map((cid) => doc.nodes[cid]?.title)
        .filter((t): t is string => typeof t === 'string')
      outlinerRun.startRun('volume-expand', {
        volumeId,
        volumeTitle: volume.title,
        existingSiblingTitles,
        bookBibleSummary: '', // filled by IPC layer from book metadata
      })
    },
    [doc, outlinerRun],
  )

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
    // chapter. Last chapter = highest pipelineChapter; unseeded chapters
    // (pipelineChapter undefined) map to -Infinity so they never out-rank a
    // seeded one (tuna fix: +Infinity was backwards).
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
      ? chapters.reduce((a, b) =>
          (a.node.pipelineChapter ?? Number.NEGATIVE_INFINITY) >
          (b.node.pipelineChapter ?? Number.NEGATIVE_INFINITY)
            ? a
            : b,
        )
      : null
    // Parent for the new chapter: the last chapter's parent. With no chapters
    // yet, fall back to the last volume under root (so a three-layer book
    // still lands the new chapter inside a volume), else root itself.
    const fallbackParentId = root
      ? ([...root.children].reverse().find((cid) => doc.nodes[cid]?.type === 'volume') ?? doc.rootId)
      : doc.rootId
    const parentId = last?.parentId ?? fallbackParentId
    const chapterNumber = (last?.node.pipelineChapter ?? 0) + 1
    outlinerRun.startRun('chapter-create', {
      parentId,
      chapterNumber,
      neighborSummaries: last
        ? [{
            chapter: last.node.pipelineChapter ?? chapterNumber - 1,
            title: last.node.title,
            summary: last.node.synopsis.summary,
          }]
        : [],
      bookBibleSummary: '',
    })
  }, [doc, outlinerRun])

  const handleRestructureAI = useCallback(() => {
    if (!doc) return
    outlinerRun.startRun('restructure', {
      selectedNodeIds: [],
      treeSnapshot: '', // IPC layer serializes the doc
    })
  }, [doc, outlinerRun])

  // Ghost click -> open StagedReviewPanel for that proposal.
  const handleOpenReview = useCallback((proposalId: string) => {
    setActiveProposalId(proposalId)
  }, [])

  const handleCloseReview = useCallback(() => {
    setActiveProposalId(null)
  }, [])

  // Compute empty state: root.children.length === 0 (B2 fix, tuna).
  // NOT "no chapter nodes" — cold-start produces volumes, so a
  // "no chapters" check would re-show SeedPanel after cold-start
  // completes (volumes exist, chapters don't yet). The root-children
  // check correctly hides SeedPanel once any volume lands.
  const rootEmpty = doc ? isRootEmpty(doc) : false

  const topBarProps = {
    bookTitle,
    ...(genre ? { genre } : {}),
    ...(effectiveBeginNextChapter ? { onBeginNextChapter: effectiveBeginNextChapter } : {}),
    ...(onClose ? { onClose } : {}),
    // AI restructure trigger: hide-on-undef. Pass undefined when the
    // doc isn't loaded yet or root is empty (restructure on an empty
    // doc is nonsensical). Running state handled inside TopBar via
    // aiRunning.
    ...(doc && !rootEmpty
      ? { onRestructureAI: handleRestructureAI, aiRunning: outlinerRun.isRunning }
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
      <div className="ow-view-deck">
        {/* key={bookId} forces unmount on book switch so per-book local
            state (dismissedProposals, hover/scroll position) resets
            cleanly instead of bleeding between books. */}
        {state.view === 'timeline' && (
          <TimelineView
            key={bookId}
            doc={doc}
            bookId={bookId}
            onReload={reload}
            onOpenReview={handleOpenReview}
            {...(outlinerRun.isRunning ? {} : {
              onExpandVolumeWithAI: handleExpandVolumeWithAI,
              onAddChapterAI: handleAddChapterAI,
            })}
          />
        )}
        {state.view === 'kanban' && <KanbanView doc={doc} />}
      </div>
      {/* Running indicator (non-cold-start modes). SeedPanel shows its
          own spinner; for volume-expand/single-chapter/restructure a
          top-level spinner surfaces the running state. */}
      {outlinerRun.isRunning && !rootEmpty && (
        <AiSpinner label="AI 正在生成提案..." onCancel={outlinerRun.cancelRun} />
      )}
      {/* StagedReviewPanel — single apply surface. Opened by ghost
          click (onOpenReview) or auto-opened on cold-start completion
          (N3). Closes via its onClose or when the proposal resolves
          server-side (activeProposal becomes null). */}
      {activeProposal && (
        <StagedReviewPanel
          proposal={activeProposal}
          nodes={doc.nodes}
          bookId={bookId}
          docVersion={doc.version}
          onClose={handleCloseReview}
        />
      )}
      <ScratchpadDrawer notes={notes} onNotesChange={setNotes} loading={scratchpadLoading} bookId={bookId} />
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
  readonly nextEligibleChapterId: string | null
}

const EMPTY_NAV_TARGETS: NavTargets = {
  firstVolumeId: null,
  firstChapterId: null,
  firstCertifiedChapterId: null,
  nextEligibleChapterId: null,
}

/**
 * Walk the OutlineDocument tree via root.children → volume.children
 * to derive nav anchors. Falls back to root.children for books whose
 * chapters hang directly off root (volumes optional in P8-1).
 *
 * "Next eligible chapter" is the first chapter (by pipelineChapter
 * ascending) whose synopsis is certified but contentStatus is still
 * planned — that's the natural "what comes next" target the top-bar
 * "开始下一章" button pins.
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
  const nextEligibleChapterId =
    sortedChapters.find(
      (c) =>
        c.synopsis.reviewState === 'certified' &&
        c.contentStatus === 'planned',
    )?.id ?? null

  return {
    firstVolumeId,
    firstChapterId,
    firstCertifiedChapterId,
    nextEligibleChapterId,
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
