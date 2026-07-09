import { Fragment, useRef, useState, useCallback, useMemo, useEffect } from 'react'
import { useWorkshop } from '../workshop-context.js'
import { layoutTimeline, volumeTracerX, type ViewportConfig, type TimelineInput } from '../layout-timeline.js'
import { usePointerPan } from '../hooks/usePointerPan.js'
import { deriveNodeVisualState } from '../derive-node-state.js'
import { TimelineSpine } from './TimelineSpine.js'
import { ChapterPeekCard } from './ChapterPeekCard.js'
import { ChapterPanel } from './ChapterPanel.js'
import { VolumeHeader } from './VolumeHeader.js'
import { AddChapterNode } from './AddChapterNode.js'
import { TimelineRunSpinner } from './TimelineRunSpinner.js'
import { GhostOverlay } from './GhostOverlay.js'
import { ProposalBanner } from '../ProposalBanner.js'
import { IconAlertTriangle, IconTrash } from '../../../icons.js'
import { MOCK_PROPOSALS } from './__fixtures__/mock-proposals.js'
import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'

const DEFAULT_VIEWPORT: Omit<ViewportConfig, 'scrollX' | 'viewportWidth'> = {
  cardWidth: 174,
  cardSpacing: 185,
  connectorLength: 30,
  cardHeight: 110,
  spineY: 256,
  startOffset: 150,
  buffer: 2,
}

const STAGE_H_BASE = 580
const STAGE_H_PIN = 1000

// Task ①: a planned chapter with beats or summary is NOT an empty slot —
// it has an outline the author is working on. Only truly empty planned
// chapters (no beats, no summary) render the "00 / 待规划" placeholder.
function isEmptyPlannedSlot(node: OutlineNode, contentVisual: string): boolean {
  return contentVisual === 'planned'
    && node.synopsis.beats.length === 0
    && node.synopsis.summary.trim() === ''
}

interface TimelineViewProps {
  readonly doc: OutlineDocument
  readonly bookId: string
  readonly onReload?: () => Promise<void>
  readonly onAddChapter?: () => void
  readonly onAddChapterAI?: () => void
  readonly onExpandVolumeWithAI?: (volumeId: string) => void
  readonly onEditTarget?: (volumeId: string, next: number) => void
  /**
   * D#15 active-run indicators, derived in WorkshopScreen from its
   * active-run ref + outlinerRun.isRunning. `addChapterRunning` spins the
   * end add-slot (chapter-create run) with `addChapterRunningLabel`
   * (「第 N 章生成中…」). `volumeRunningId` is the id of the volume whose
   * expand run is live (only that VolumeHeader spins) with
   * `volumeRunningLabel` (「{卷名}展开中…」). All optional + hide-on-undef:
   * absent → nothing spins (the normal idle affordances render).
   */
  readonly addChapterRunning?: boolean
  readonly addChapterRunningLabel?: string
  readonly volumeRunningId?: string | null
  readonly volumeRunningLabel?: string
  /**
   * Fix 3: abort the in-flight run (= outlinerRun.cancelRun). Threaded to
   * whichever in-place spinner is live — the running add-slot
   * (chapter-create) and the running VolumeHeader (volume-expand) expose a
   * hover-revealed 「中止」 wired to this. Optional + hide-on-undef: absent →
   * no abort affordance renders.
   */
  readonly onAbort?: () => void
  /**
   * Click on a ghost opens the StagedReviewPanel for that proposal.
   * The parent (WorkshopScreen) owns the panel open state via
   * activeProposalId; TimelineView just forwards which proposal was
   * clicked. Optional so the ghosts test can render without a panel
   * harness (T4 degradation keeps the ghost clickable even when the
   * panel isn't wired yet — the click is a no-op then).
   */
  readonly onOpenReview?: (proposalId: string) => void
  /**
   * The proposal id the StagedReviewPanel is currently open for (owned by
   * WorkshopScreen). When set, the floating review banner is suppressed —
   * panel and banner are mutually exclusive (only one shows at a time).
   */
  readonly activeProposalId?: string | null
  /**
   * Trash button on each 已起纲 chapter card → asks the parent
   * (WorkshopScreen) to open the purge confirm for that chapter. Optional
   * so timeline tests can render without the purge harness; absent → the
   * trash button is hidden (hide-on-undef).
   */
  readonly onPurgeChapter?: (chapterId: string) => void
  /**
   * Confirmation prompt used by the dirty guard on backdrop / close /
   * mode-switch paths. Defaults to window.confirm; tests inject a stub.
   */
  readonly confirmDiscard?: (message: string) => boolean
  /**
   * Test-only switch for rendering Batch 4 mock proposal fixtures. Runtime
   * surfaces must show only real Outliner proposals; otherwise dev builds leak
   * fixture cards into the author's live outline.
   */
  readonly useMockProposals?: boolean
}

const UNPIN_DISCARD_MESSAGE = '本节大纲有未保存的编辑，关闭面板将丢弃更改。继续？'

function defaultConfirm(message: string): boolean {
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') {
    return true
  }
  return window.confirm(message)
}

function buildTimelineInput(doc: OutlineDocument): TimelineInput {
  const root = doc.nodes[doc.rootId]
  if (!root) return { chapters: [], volumes: [] }

  const chapters: Array<{ nodeId: string; contentStatus: import('@muses/writing-contracts').ContentStatus; reviewState: import('@muses/writing-contracts').ReviewState }> = []
  const volumes: Array<{ volumeId: string; startChapterIndex: number; expansion?: import('@muses/writing-contracts').VolumeExpansion }> = []

  for (const volId of root.children) {
    const vol = doc.nodes[volId]
    if (!vol || vol.type !== 'volume') continue
    volumes.push({ volumeId: volId, startChapterIndex: chapters.length, ...(vol.expansion ? { expansion: vol.expansion } : {}) })
    for (const chId of vol.children) {
      const ch = doc.nodes[chId]
      if (!ch || ch.type !== 'chapter') continue
      chapters.push({
        nodeId: chId,
        contentStatus: ch.contentStatus,
        reviewState: ch.synopsis.reviewState,
      })
    }
  }

  if (volumes.length === 0) {
    for (const chId of root.children) {
      const ch = doc.nodes[chId]
      if (!ch || ch.type !== 'chapter') continue
      chapters.push({
        nodeId: chId,
        contentStatus: ch.contentStatus,
        reviewState: ch.synopsis.reviewState,
      })
    }
    if (chapters.length > 0) {
      volumes.push({ volumeId: 'implicit', startChapterIndex: 0 })
    }
  }

  return { chapters, volumes }
}

export function TimelineView({
  doc,
  bookId,
  onReload,
  onAddChapter,
  onAddChapterAI,
  onExpandVolumeWithAI,
  onEditTarget,
  addChapterRunning,
  addChapterRunningLabel,
  volumeRunningId,
  volumeRunningLabel,
  onAbort,
  onOpenReview,
  activeProposalId,
  onPurgeChapter,
  confirmDiscard,
  useMockProposals = false,
}: TimelineViewProps) {
  const confirmFn = confirmDiscard ?? defaultConfirm
  const scrollRef = useRef<HTMLDivElement>(null)
  const [scrollX, setScrollX] = useState(0)
  const [viewportWidth, setViewportWidth] = useState(1200)
  const [hoverNodeId, setHoverNodeId] = useState<string | null>(null)
  // Local "dismissed proposals" set — Batch 4 ships the accept/reject
  // affordance as a UI-only dismiss; real persistence lands when the
  // Outliner IPC arrives in Ship 3. Reset implicitly by component
  // unmount on book switch.
  const [dismissedProposals, setDismissedProposals] = useState<ReadonlySet<string>>(
    new Set(),
  )
  const { state, dispatch } = useWorkshop()

  usePointerPan(scrollRef)

  const handleScroll = useCallback(() => {
    if (scrollRef.current) {
      setScrollX(scrollRef.current.scrollLeft)
    }
  }, [])

  const dismissProposal = useCallback((proposalId: string) => {
    setDismissedProposals((prev) => {
      if (prev.has(proposalId)) return prev
      const next = new Set(prev)
      next.add(proposalId)
      return next
    })
  }, [])

  const activeProposals = useMemo(() => {
    const real = Object.values(doc.proposals).filter((p) => p.status === 'pending')
    const mocks = useMockProposals
      ? MOCK_PROPOSALS.filter((p) => p.status === 'pending')
      : []
    // Real proposals win over mocks on id collision: when an Outliner
    // run produces a proposal that happens to share an id with one of
    // the dev fixtures, render the real one and drop the fixture.
    const seen = new Set<string>()
    const merged: typeof real = []
    for (const p of [...real, ...mocks]) {
      if (seen.has(p.id)) continue
      if (dismissedProposals.has(p.id)) continue
      seen.add(p.id)
      merged.push(p)
    }
    return merged
  }, [doc.proposals, dismissedProposals, useMockProposals])

  // 待审时全 block: when any proposal is pending review, gate every
  // proposal-creating trigger (add-node manual/AI + each volume's expand)
  // so the author resolves the one open suggestion first. Keyed on the real
  // doc pending state — NOT the dismissed-filtered set — so a soft dismiss
  // (which doesn't resolve the proposal) can't become a backdoor that unlocks
  // adding while the suggestion is still pending. Escape = accept / 全部拒绝
  // in the StagedReviewPanel.
  const hasPendingProposal = useMemo(
    () => Object.values(doc.proposals).some((p) => p.status === 'pending'),
    [doc.proposals],
  )

  // ★: volume-expand emits many new chapters at once; rendering them as inline
  // ghosts stacks them all at a single add-slot (garbled overlap). Surface a
  // volume-expand proposal as ONE floating banner instead; every other proposal
  // renders inline (single create at its add-slot, update/delete/move on target).
  const volumeExpandProposals = useMemo(
    () => activeProposals.filter((p) => p.mode === 'volume-expand'),
    [activeProposals],
  )
  const inlineProposals = useMemo(
    () => activeProposals.filter((p) => p.mode !== 'volume-expand'),
    [activeProposals],
  )

  const handleUnpinAttempt = useCallback(() => {
    // Closing the panel via × or backdrop has to clear the buffered
    // edits, otherwise reopening the same node would show a stale
    // dirty marker with no buffer to save. Reducer-owned buffers let
    // CLEAR_DIRTY drop both halves in a single dispatch.
    const pinnedId = state.pinnedNodeId
    if (pinnedId && state.dirtyNodeIds.has(pinnedId)) {
      if (!confirmFn(UNPIN_DISCARD_MESSAGE)) return
      dispatch({ type: 'CLEAR_DIRTY', nodeId: pinnedId })
    }
    dispatch({ type: 'UNPIN' })
    // S6: onMouseLeave is gated by `!pinnedNodeId` while a card is
    // pinned (mouse-leaving the pinned card shouldn't shrink it back
    // down), so hoverNodeId can go stale during a pin session. Clear it
    // here too, otherwise the just-closed card's .more flashes back open
    // post-unpin even though the mouse isn't over it anymore.
    setHoverNodeId(null)
  }, [state.pinnedNodeId, state.dirtyNodeIds, dispatch, confirmFn])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportWidth(entry.contentRect.width)
      }
    })
    observer.observe(el)
    setViewportWidth(el.clientWidth)
    return () => observer.disconnect()
  }, [])

  const viewport: ViewportConfig = useMemo(() => ({
    ...DEFAULT_VIEWPORT,
    scrollX,
    viewportWidth,
  }), [scrollX, viewportWidth])

  const input = useMemo(() => buildTimelineInput(doc), [doc])
  const layout = useMemo(() => layoutTimeline(input, viewport), [input, viewport])

  const layoutRef = useRef(layout)
  layoutRef.current = layout

  // Unified on-timeline run indicator location. volume-expand sits at the
  // volume's APPEND point — one cardSpacing past its last chapter (vol.endX is
  // the last existing chapter slot; new chapters land in the next slot, which
  // for the last volume coincides with addButtonX / the + add-node, so the
  // spinner lines up with where work actually appears instead of one slot left).
  // chapter-create sits at the add-slot. Single source for Ship 2's camera pan.
  const activeRun = ((): { x: number; label: string } | null => {
    if (volumeRunningId) {
      const vol = layout.volumes.find((v) => v.volumeId === volumeRunningId)
      if (vol) return { x: vol.endX + viewport.cardSpacing, label: volumeRunningLabel ?? '展开中…' }
    }
    if (addChapterRunning === true) {
      return { x: layout.addButtonX, label: addChapterRunningLabel ?? '生成中…' }
    }
    return null
  })()

  // Camera focus (D2/D5/D6): on run start (or run switch), smooth-scroll the
  // timeline so the running spinner lands on the viewport centre line. Reads
  // the live clientWidth (not the viewportWidth state) so it never re-pans on
  // resize. Run end (activeRun → null) does NOT pan back (D6).
  const activeRunX = activeRun?.x
  useEffect(() => {
    const el = scrollRef.current
    if (!el || activeRunX === undefined || typeof el.scrollTo !== 'function') return
    const vpW = el.clientWidth
    const maxScroll = Math.max(0, el.scrollWidth - vpW)
    const left = Math.min(maxScroll, Math.max(0, activeRunX - vpW / 2))
    el.scrollTo({ left, behavior: 'smooth' })
  }, [activeRunX])

  const visibleCards = useMemo(() => {
    const { startIndex, endIndex } = layout.visibleRange
    return layout.cards.slice(startIndex, endIndex)
  }, [layout])

  // B3: visibleCards is a horizontal-cull slice (guardrail #8) — a pinned
  // card can scroll outside it while its drawer (+ edit buffer) is still
  // open, which would unmount the whole thing out from under the still-
  // visible backdrop. Union the pinned card into the card-RENDER set only;
  // TimelineSpine keeps consuming the pure visibleCards slice unchanged so
  // the viewport-cull SVG-bounding tests stay correct (a pinned card that
  // scrolled off-screen doesn't need its spine connector redrawn).
  const cardsToRender = useMemo(() => {
    if (!state.pinnedNodeId) return visibleCards
    if (visibleCards.some((c) => c.nodeId === state.pinnedNodeId)) return visibleCards
    const pinnedCard = layout.cards.find((c) => c.nodeId === state.pinnedNodeId)
    return pinnedCard ? [...visibleCards, pinnedCard] : visibleCards
  }, [visibleCards, state.pinnedNodeId, layout.cards])

  // 焦点跟随：pin 某章时，把画布滚到让面板（开在卡片下方、stage 撑高后可能
  // 落到 fold 以下）进入可视区。纵向露出"卡片上方一点 → 面板"，横向居中卡片。
  useEffect(() => {
    if (!state.pinnedNodeId) return
    const el = scrollRef.current
    if (!el) return
    const card = layoutRef.current.cards.find((c) => c.nodeId === state.pinnedNodeId)
    if (!card) return
    const PAD = 32
    el.scrollTo({
      top: Math.max(0, card.top - PAD),
      left: Math.max(0, card.x - el.clientWidth / 2),
      behavior: 'smooth',
    })
    // deps 故意只有 pinnedNodeId —— layout 走 ref 避免滚动自循环
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.pinnedNodeId])

  const vxProposal = volumeExpandProposals[0]
  return (
    <div className="ow-tl-wrap">
      {/* Panel and banner are mutually exclusive: while the StagedReviewPanel
          is open (activeProposalId set, incl. its auto-open on a new proposal),
          suppress the floating review banner. It returns once the panel is
          closed, as the re-entry to review. */}
      {vxProposal && !activeProposalId &&
        (() => {
          const p = vxProposal
          const count = p.items.filter((i) => i.kind === 'create').length
          const interactive = onOpenReview != null
          return (
            <ProposalBanner
              state="review"
              mode="volume-expand"
              message="卷展开建议"
              context={`新增 ${count} 章`}
              {...(interactive ? { onReview: () => onOpenReview!(p.id) } : {})}
              onDismiss={() => dismissProposal(p.id)}
            />
          )
        })()}
      <div className="ow-tl-scroll" ref={scrollRef} onScroll={handleScroll}>
      <div className="ow-tl-stage" style={{ width: layout.stageWidth, height: state.pinnedNodeId ? STAGE_H_PIN : STAGE_H_BASE }}>
        <TimelineSpine layout={layout} viewport={viewport} visibleCards={visibleCards} />

        {cardsToRender.map((card) => {
          const node = doc.nodes[card.nodeId]
          if (!node) return null
          // Pass the full impacts record so deriveNodeVisualState can
          // compute the cascade badge (guardrail #10). The function
          // filters by affectedNodeId + reviewedAt==null internally.
          const visual = deriveNodeVisualState(
            node,
            state.pinnedNodeId,
            Object.values(doc.proposalImpacts),
          )
          const dimmed = state.pinnedNodeId != null && state.pinnedNodeId !== card.nodeId
          const isPinned = visual.isPinned
          const isHoveredOnly = !state.pinnedNodeId && hoverNodeId === card.nodeId

          // T8: one card, three sizes — idle (banner only) → hover (grows
          // to fit the .more summary/foot) → pinned (grows further to fit
          // the drawer/PlanCards, which needs ~336 — B1: the drawer's
          // content would get sideways-clipped by the card's own
          // overflow:hidden at the 174px idle width). z-index rises to
          // match so the growing card visually floats over its neighbors
          // instead of reflowing the timeline (B1/S5).
          const cardWidth = isPinned ? 336 : isHoveredOnly ? 276 : viewport.cardWidth
          // B2: re-anchor + clamp on every width so an edge card (near
          // x=0 or near stageWidth) doesn't overflow the stage when it
          // grows — this is the same clamp ChapterPanel used to own for
          // its separately-positioned floating panel (T1); now that the
          // panel is embedded, the card itself needs it instead.
          const cardLeft = Math.min(
            Math.max(card.x - cardWidth / 2, 12),
            layout.stageWidth - cardWidth - 12,
          )
          const cardZ = isPinned ? 15 : isHoveredOnly ? 10 : 1

          return (
            <div
              key={card.nodeId}
              className={`ow-ch-card ow-ch-${visual.contentVisual}${isPinned ? ' ow-ch-pinned' : ''}${dimmed ? ' ow-ch-dimmed' : ''}`}
              style={{
                position: 'absolute',
                left: cardLeft,
                top: card.top,
                width: cardWidth,
                // S2: fixed cardHeight + overflow:hidden would clip the
                // .more/drawer content clean off once either renders —
                // grow to fit instead, idle stays the fixed layout height.
                height: isPinned || isHoveredOnly ? 'auto' : viewport.cardHeight,
                zIndex: cardZ,
              }}
              onClick={(e) => {
                e.stopPropagation()
                dispatch({ type: 'PIN_NODE', nodeId: card.nodeId })
              }}
              onMouseEnter={() => {
                if (!state.pinnedNodeId) setHoverNodeId(card.nodeId)
              }}
              onMouseLeave={() => {
                if (!state.pinnedNodeId) setHoverNodeId(null)
              }}
            >
              {visual.cascadeAffected && (
                <button
                  type="button"
                  className="ow-cascade-badge"
                  data-testid={`ow-cascade-badge-${card.nodeId}`}
                  title={`本节点受 ${visual.impactCount} 个级联影响 — 点击确认`}
                  onClick={(e) => {
                    e.stopPropagation()
                    // Acknowledge all un-acked impacts targeting this
                    // node in a single batch call (tuna N1 + bela
                    // review: acknowledgeImpact bumps doc.version, so
                    // a per-impact for-loop with the same expectedVersion
                    // would mismatch on the 2nd..Nth call and silently
                    // fail. acknowledgeImpacts is one version-guarded
                    // transaction that stamps the doc once for all ids.
                    const impactIds = Object.values(doc.proposalImpacts)
                      .filter(
                        (imp) =>
                          imp.affectedNodeId === card.nodeId &&
                          imp.reviewedAt == null,
                      )
                      .map((imp) => imp.id)
                    if (impactIds.length === 0) return
                    void window.muses?.outline.acknowledgeImpacts({
                      bookId,
                      impactIds,
                      expectedVersion: doc.version,
                    })
                  }}
                >
                  <IconAlertTriangle size={12} aria-hidden="true" />
                </button>
              )}
              {isEmptyPlannedSlot(node, visual.contentVisual) ? (
                <>
                  <div className="ow-ch-num-big">
                    {String(node.pipelineChapter ?? '').padStart(2, '0')}
                  </div>
                  <div className="ow-ch-hint">待规划</div>
                </>
              ) : (
                <>
                  {/* T7: chip is CSS-absolute (top-left, over the banner texture,
                      toto .stchip placement) — .ow-ch-card already carries
                      position:absolute inline (stage layout), so it's the
                      positioning root; no DOM restructuring needed. */}
                  <span className={`ow-ch-status-chip ow-ch-status-chip--${visual.contentVisual}`}>
                    <span className="ow-ch-status-chip-dot" aria-hidden="true" />
                    {visual.contentVisual === 'written'
                      ? '已完成'
                      : visual.contentVisual === 'certifiedOutline'
                      ? '已起纲'
                      : '待起纲'}
                  </span>
                  <div className="ow-ch-head-row">
                    <span className="ow-ch-num">第 {node.pipelineChapter ?? '?'} 章</span>
                  </div>
                  <div className="ow-ch-title">{node.title}</div>
                  {/* T7: word count moved to the hover peek card's foot (T6) —
                      the resting banner face no longer repeats it. */}
                  <div className="ow-ch-meta">
                    {visual.contentVisual !== 'written' && onPurgeChapter && (
                      <button
                        type="button"
                        className="ow-ch-purge"
                        title="清理本章"
                        aria-label="清理本章"
                        onClick={(e) => {
                          e.stopPropagation()
                          onPurgeChapter(node.id)
                        }}
                      >
                        <IconTrash size={12} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </>
              )}

              {/* T8: same-card .more (hover) grows into the drawer (pinned) —
                  no more separately-mounted/positioned ChapterPeekCard or
                  ChapterPanel overlays. */}
              {(isHoveredOnly || isPinned) && (
                <ChapterPeekCard
                  node={node}
                  embedded
                  hideFoot={isPinned}
                  onGoKanban={() => dispatch({ type: 'SET_VIEW', view: 'kanban' })}
                />
              )}

              {isPinned && (
                <ChapterPanel
                  node={node}
                  doc={doc}
                  bookId={bookId}
                  embedded
                  onClose={handleUnpinAttempt}
                  {...(onReload ? { onReload } : {})}
                />
              )}
            </div>
          )
        })}

        {layout.volumes.map((vol) => {
          const volumeNode = doc.nodes[vol.volumeId]
          if (!volumeNode) return null
          const tracer = volumeTracerX(scrollX, viewportWidth, vol.startX, vol.dividerX, 220, 16)
          if (!tracer.visible) return null
          return (
            <VolumeHeader
              key={vol.volumeId}
              volume={volumeNode}
              chapterCount={volumeNode.children.length}
              x={tracer.x}
              y={viewport.spineY + 200}
              width={220}
              blocked={hasPendingProposal}
              {...(onExpandVolumeWithAI ? { onExpandWithAI: onExpandVolumeWithAI } : {})}
              {...(onEditTarget ? { onEditTarget } : {})}
            />
          )
        })}

        <AddChapterNode
          x={layout.addButtonX}
          y={viewport.spineY}
          blocked={hasPendingProposal}
          {...(onAddChapter ? { onAddManual: onAddChapter } : {})}
          {...(onAddChapterAI ? { onAddAI: onAddChapterAI } : {})}
        />

        {activeRun && (
          <TimelineRunSpinner
            x={activeRun.x}
            y={viewport.spineY}
            label={activeRun.label}
            {...(onAbort ? { onAbort } : {})}
          />
        )}

        {
          // Guardrail #5 (tuna): render ALL proposal items, not just
          // items[0]. A proposal can carry multiple create/update/delete
          // ops and each needs its own ghost so the author sees the full
          // intent. Old items[0] render silently dropped ops 2..N, which
          // mismatched the StagedReviewPanel's per-item consent surface.
          inlineProposals.flatMap((proposal) =>
            proposal.items.map((item) => {
              const targetCard = item.targetNodeId
                ? layout.cards.find((c) => c.nodeId === item.targetNodeId)
                : null

              // A2 fix (tuna): create-kind items have no targetNodeId —
              // anchor them at their parent's add-slot, not the global
              // addButtonX. patch.parentId tells us which volume the new
              // node lands under; cold-start (parentId=root/undefined)
              // uses the root add-slot, volume-expand uses that volume's
              // last-chapter position so the ghost floats above where
              // the new chapter will appear.
              let ghostX: number
              let ghostTop: number
              if (targetCard) {
                ghostX = targetCard.x
                ghostTop = targetCard.top
              } else if (item.kind === 'create') {
                const rawParentId =
                  typeof (item.patch as { parentId?: unknown }).parentId === 'string'
                    ? ((item.patch as { parentId: string }).parentId)
                    : undefined
                // Resolve a temp: parent ref — but at render time we
                // only have real node ids (temp refs are resolved during
                // apply, not before). If the parent is a temp ref we
                // fall back to root; the ghost is approximate anyway.
                const parentId =
                  rawParentId && !rawParentId.startsWith('temp:')
                    ? rawParentId
                    : doc.rootId
                const parentVolume = doc.nodes[parentId]
                // Find the volume's layout slot to anchor at its add
                // position. If the parent is root or unknown, use the
                // global add-button slot (cold-start default).
                const volLayout = layout.volumes.find(
                  (v) => v.volumeId === parentId,
                )
                if (parentVolume?.type === 'volume' && volLayout) {
                  // Anchor at the volume's add-slot — one cardSpacing past its
                  // last chapter (endX), where the new chapter will actually
                  // land. The old labelX (volume centre) sat on top of the
                  // first chapter for a small volume → the "pinned at 第1章" bug.
                  ghostX = volLayout.endX + viewport.cardSpacing
                  ghostTop = viewport.spineY - viewport.cardHeight / 2
                } else {
                  ghostX = layout.addButtonX
                  ghostTop = viewport.spineY - viewport.cardHeight / 2
                }
              } else {
                ghostX = layout.addButtonX
                ghostTop = viewport.spineY - viewport.cardHeight / 2
              }

              // Viewport-cull ghosts the same way visible cards are
              // culled. Without this a 30-proposal book inflates the DOM
              // with ghosts at scrollX-distant addresses; matches the
              // TimelineSpine guardrail #8 contract for cards.
              const buffer = viewport.cardSpacing * viewport.buffer
              const inViewport =
                ghostX + viewport.cardWidth / 2 >= scrollX - buffer &&
                ghostX - viewport.cardWidth / 2 <= scrollX + viewportWidth + buffer
              if (!inViewport) return null

              // Clamp negative tops: above-row cards (top close to 0)
              // would compute to a negative final top once we subtract
              // cardHeight + 20 to float the ghost above. 8px keeps the
              // ghost peeking inside the stage edge instead of clipping.
              const finalTop = Math.max(8, ghostTop - viewport.cardHeight - 20)

              // For a create item, drop a placeholder dot + connector on the
              // spine at the ghost's x so the advice card reads as a chapter
              // slotted into the timeline (mirrors a real card→connector→dot).
              // The connector sits in the spine layer (lower z) so the opaque
              // ghost card covers its top and the dashes only show below.
              const connectorTop = finalTop + viewport.cardHeight
              return (
                <Fragment key={`${proposal.id}:${item.id}`}>
                  {item.kind === 'create' && (
                    <>
                      <div
                        className="ow-ghost-connector"
                        style={{
                          position: 'absolute',
                          left: ghostX,
                          top: connectorTop,
                          height: Math.max(0, viewport.spineY - connectorTop),
                        }}
                      />
                      <div
                        className="ow-ghost-dummy-dot"
                        style={{ position: 'absolute', left: ghostX - 7, top: viewport.spineY - 7 }}
                      />
                    </>
                  )}
                  <GhostOverlay
                    proposalId={proposal.id}
                    item={item}
                    x={ghostX}
                    top={finalTop}
                    width={viewport.cardWidth}
                    height={viewport.cardHeight}
                    onOpenReview={onOpenReview}
                  />
                </Fragment>
              )
            }),
          )}

        {/* T8: peek and drawer are no longer separately-mounted overlays —
            both render inline inside the owning card in cardsToRender.map
            above (idle→hover→pin, same element). Backdrop stays (click to
            unpin). */}

        {state.pinnedNodeId && (
          <div
            className="ow-tl-backdrop"
            style={{ position: 'absolute', inset: 0, zIndex: 0 }}
            onClick={handleUnpinAttempt}
          />
        )}
      </div>
      </div>
    </div>
  )
}
