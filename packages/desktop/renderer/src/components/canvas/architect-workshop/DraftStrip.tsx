import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type {
  BookBibleDraftIndex,
  BookBibleDraftWithDiff,
} from '../../../../../shared/ipc-contract'
import {
  IconCheck,
  IconChevronRight,
  IconEdit,
  IconX,
} from '../../icons'
import { VersionPopover } from './VersionPopover'

type DraftSummary = BookBibleDraftIndex['drafts'][number]

function scoreBucket(score: number): 'red' | 'yellow' | 'green' {
  if (score < 60) return 'red'
  if (score < 80) return 'yellow'
  return 'green'
}

function statusBadge(status: DraftSummary['status']): ReactNode {
  switch (status) {
    case 'generating': return <span className="aw-spinner aw-spinner-chip" aria-hidden />
    case 'manual-edit': return <IconEdit size={10} />
    case 'final': return <IconCheck size={10} />
    case 'superseded': return <IconX size={10} />
    case 'pending': return <span className="aw-chip-dot" aria-hidden />
    case 'audited': return <IconCheck size={10} />
  }
}

function statusLabel(status: DraftSummary['status']): string {
  switch (status) {
    case 'generating': return '生成中'
    case 'pending': return '待审核'
    case 'audited': return '已审阅'
    case 'manual-edit': return '手动编辑'
    case 'final': return '最终稿'
    case 'superseded': return '已替代'
  }
}

function formatTime(iso: string): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso.slice(0, 16).replace('T', ' ')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hour = String(date.getHours()).padStart(2, '0')
  const minute = String(date.getMinutes()).padStart(2, '0')
  return `${month}-${day} ${hour}:${minute}`
}

export interface DraftStripProps {
  drafts: readonly DraftSummary[]
  activeIndex: number | null
  finalIndex: number | null
  onSelect: (index: number) => void
  /** Active draft body — used as a hot fallback for the popover. */
  activeDraft?: BookBibleDraftWithDiff | null
  activeRevision?: number
  finalRevisionForActive?: number | undefined
  hasWorkingDraftForActive?: boolean
  onSwitchRevision?: (version: number) => void
  onCommitFork?: (label: string) => void
  /** Whether forking is currently possible (user has working changes). */
  canFork?: boolean
  popoverDisabled?: boolean
  /** Fetch any chip's draft body so the popover can preview non-active
   *  chips on hover (B6). */
  onLoadDraft?: (index: number) => Promise<BookBibleDraftWithDiff | null>
}

export function DraftStrip({
  drafts,
  activeIndex,
  finalIndex,
  onSelect,
  activeDraft,
  activeRevision,
  finalRevisionForActive,
  hasWorkingDraftForActive,
  onSwitchRevision,
  onCommitFork,
  canFork,
  popoverDisabled,
  onLoadDraft,
}: DraftStripProps) {
  const [hoveredDraft, setHoveredDraft] = useState<BookBibleDraftWithDiff | null>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const chipRefs = useRef<Map<number, HTMLButtonElement>>(new Map())
  const [anchor, setAnchor] = useState<'left' | 'right' | null>(null)
  const [popoverIndex, setPopoverIndex] = useState<number | null>(null)
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null)
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearOpenTimer = useCallback(() => {
    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
  }, [])
  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      clearOpenTimer()
      clearCloseTimer()
    }
  }, [clearOpenTimer, clearCloseTimer])

  const onWheel = useCallback((e: React.WheelEvent) => {
    if (!stripRef.current || e.deltaY === 0) return
    e.preventDefault()
    stripRef.current.scrollLeft += e.deltaY
  }, [])

  const scrollToActive = useCallback(() => {
    if (activeIndex === null) return
    chipRefs.current.get(activeIndex)?.scrollIntoView({ inline: 'center', behavior: 'smooth', block: 'nearest' })
  }, [activeIndex])

  const scrollStrip = useCallback((direction: -1 | 1) => {
    stripRef.current?.scrollBy({ left: direction * 320, behavior: 'smooth' })
  }, [])

  useEffect(() => {
    const strip = stripRef.current
    if (activeIndex === null || !strip) { setAnchor(null); return }
    const chip = chipRefs.current.get(activeIndex)
    if (!chip) { setAnchor(null); return }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry || entry.isIntersecting) { setAnchor(null); return }
        const chipRect = chip.getBoundingClientRect()
        const stripRect = strip.getBoundingClientRect()
        setAnchor(chipRect.right < stripRect.left + stripRect.width / 2 ? 'left' : 'right')
      },
      { root: strip, threshold: 0 },
    )
    observer.observe(chip)
    return () => observer.disconnect()
  }, [activeIndex, drafts])

  const handleChipClick = useCallback(
    (index: number) => {
      // Click only selects; popover is hover-driven.
      onSelect(index)
    },
    [onSelect],
  )

  // Shared open-popover side effect. `delayMs` lets hover wait 300ms (avoid
  // flashing during scrub) while focus opens immediately (user explicitly
  // moved keyboard focus to this chip).
  const openPopoverFor = useCallback(
    (index: number, delayMs: number) => {
      clearCloseTimer()
      clearOpenTimer()
      if (index === activeIndex) {
        setPopoverIndex(null)
        setAnchorRect(null)
        setHoveredDraft(null)
        return
      }
      const fire = () => {
        openTimerRef.current = null
        const chip = chipRefs.current.get(index)
        if (!chip) return
        setAnchorRect(chip.getBoundingClientRect())
        setPopoverIndex(index)
        // Load the hovered/focused chip's draft body so the popover renders
        // its revision list (B6). Active draft is the fast-path cache;
        // others round-trip through onLoadDraft (typically cache-hit too).
        if (activeDraft && activeDraft.index === index) {
          setHoveredDraft(activeDraft)
        } else if (onLoadDraft) {
          void onLoadDraft(index).then((d) => {
            // Guard against fast hover-to-another-chip races: only set
            // when this index is still the focused one.
            if (d && d.index === index) setHoveredDraft(d)
          })
        } else {
          setHoveredDraft(null)
        }
      }
      if (delayMs <= 0) fire()
      else openTimerRef.current = setTimeout(fire, delayMs)
    },
    [clearCloseTimer, clearOpenTimer, activeDraft, activeIndex, onLoadDraft],
  )

  const handleChipEnter = useCallback(
    (index: number) => openPopoverFor(index, 300),
    [openPopoverFor],
  )

  const handleChipFocus = useCallback(
    (index: number) => openPopoverFor(index, 0),
    [openPopoverFor],
  )

  const handleChipKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
      // Arrow Left/Right move focus between chips. The new chip's onFocus
      // opens its own popover via the focus path above.
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault()
        const order = drafts.map((d) => d.index)
        const cur = order.indexOf(index)
        if (cur < 0) return
        const delta = e.key === 'ArrowRight' ? 1 : -1
        const next = order[(cur + delta + order.length) % order.length]
        if (next === undefined) return
        chipRefs.current.get(next)?.focus()
        return
      }
      // ArrowDown enters the embedded drawer for the active card. Inactive
      // cards keep the read-only quick-preview path.
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        if (index === activeIndex) {
          document
            .getElementById(`aw-version-drawer-${index}`)
            ?.querySelector<HTMLButtonElement>('.aw-version-row:not(:disabled)')
            ?.focus()
          return
        }
        openPopoverFor(index, 0)
      }
    },
    [activeIndex, drafts, openPopoverFor],
  )

  const handleChipLeave = useCallback(() => {
    clearOpenTimer()
    // Delay close so user can move into the popover without flicker.
    clearCloseTimer()
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null
      setPopoverIndex(null)
      setAnchorRect(null)
      setHoveredDraft(null)
    }, 200)
  }, [clearOpenTimer, clearCloseTimer])

  const handlePopoverEnter = useCallback(() => {
    clearCloseTimer()
  }, [clearCloseTimer])

  const handlePopoverLeave = useCallback(() => {
    clearOpenTimer()
    clearCloseTimer()
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null
      setPopoverIndex(null)
      setAnchorRect(null)
      setHoveredDraft(null)
    }, 200)
  }, [clearOpenTimer, clearCloseTimer])

  const handleClosePopover = useCallback(() => {
    clearOpenTimer()
    clearCloseTimer()
    setPopoverIndex(null)
    setAnchorRect(null)
    setHoveredDraft(null)
  }, [clearOpenTimer, clearCloseTimer])

  useEffect(() => {
    if (popoverIndex !== null && popoverIndex === activeIndex) handleClosePopover()
  }, [activeIndex, handleClosePopover, popoverIndex])

  const handleDrawerFork = useCallback(() => {
    if (!canFork || popoverDisabled || !onCommitFork) return
    const label = window.prompt('版本名称', '修改版')
    if (label === null) return
    const trimmed = label.trim()
    if (trimmed.length === 0) return
    onCommitFork(trimmed)
  }, [canFork, onCommitFork, popoverDisabled])

  // B6: the popover is now a read-only quick preview for non-active cards.
  const popoverDraft =
    hoveredDraft && popoverIndex !== null && hoveredDraft.index === popoverIndex
      ? hoveredDraft
      : popoverIndex !== null && activeDraft && activeDraft.index === popoverIndex
        ? activeDraft
        : null
  const popoverActive =
    popoverIndex !== null &&
    popoverIndex !== activeIndex &&
    popoverDraft !== null &&
    anchorRect !== null

  return (
    <>
      <section className="aw-drafts-wrap aw-strip-shell" aria-label="稿件导航">
      <div className="aw-strip-top">
        <strong>稿件序列</strong>
        <span>{drafts.length} 个稿件 · 当前 {activeIndex ?? '—'} / {drafts.length}</span>
        <span className="aw-strip-top-line" aria-hidden />
        <span>横向滚动</span>
        <button
          type="button"
          className="aw-scroll-button"
          aria-label="向左滚动"
          onClick={() => scrollStrip(-1)}
        >
          <IconChevronRight size={11} className="aw-scroll-icon-left" />
        </button>
        <button
          type="button"
          className="aw-scroll-button"
          aria-label="向右滚动"
          onClick={() => scrollStrip(1)}
        >
          <IconChevronRight size={11} />
        </button>
      </div>
      <div className="aw-strip-viewport">
      <button
        className={`aw-drafts-anchor aw-drafts-anchor-left${anchor === 'left' ? ' is-visible' : ''}`}
        onClick={scrollToActive}
        tabIndex={anchor === 'left' ? 0 : -1}
        aria-label={activeIndex === null ? '回到当前草稿' : `回到草稿 ${activeIndex}`}
      >
        <IconChevronRight size={11} className="aw-scroll-icon-left" />
        <span>回到 <strong>{activeIndex ?? '—'}</strong></span>
      </button>
      <div className="aw-drafts-strip" role="tablist" aria-label="设定稿草稿" ref={stripRef} onWheel={onWheel}>
        {drafts.map((d) => {
          const isActive = activeIndex === d.index
          const isFinalChip = finalIndex !== null && finalIndex === d.index
          const badge = statusBadge(d.status)
          const label = statusLabel(d.status)
          const isWorking = d.hasWorkingDraft === true
          const version = d.activeRevision ?? 1
          const score = d.auditTotalScore
          const scoreBand = score === undefined ? undefined : scoreBucket(score)
          const drawerDraft = isActive && activeDraft?.index === d.index ? activeDraft : null
          const drawerId = `aw-version-drawer-${d.index}`
          const drawerRevisions = [...(drawerDraft?.revisions ?? [])]
            .sort((a, b) => b.version - a.version)
          const drawerActiveRevision = activeRevision ?? drawerDraft?.activeRevision ?? version
          const drawerFinalRevision = finalRevisionForActive ?? drawerDraft?.finalRevision
          return (
            <article
              key={d.index}
              className={`aw-draft-card${isActive ? ' is-active' : ''}${isFinalChip ? ' is-final' : ''}${isWorking ? ' has-working-draft' : ''}`}
              data-index={d.index}
              data-status={d.status}
              data-score={score}
              data-version={`v${version}`}
            >
              <button
                ref={(el) => {
                  if (el) chipRefs.current.set(d.index, el)
                  else chipRefs.current.delete(d.index)
                }}
                type="button"
                role="tab"
                aria-label={`草稿 ${d.index}`}
                aria-selected={isActive}
                aria-expanded={Boolean(drawerDraft)}
                aria-controls={drawerDraft ? drawerId : undefined}
                className="aw-draft-face"
                onClick={() => handleChipClick(d.index)}
                onMouseEnter={() => handleChipEnter(d.index)}
                onMouseLeave={handleChipLeave}
                onFocus={() => handleChipFocus(d.index)}
                onKeyDown={(e) => handleChipKeyDown(e, d.index)}
                title={`${d.status} · ${d.createdAt.slice(0, 16).replace('T', ' ')}`}
              >
                {isWorking && (
                  <span className="aw-draft-working-dot" aria-label="有未保存编辑" />
                )}
                <span className="aw-draft-status-chip" aria-hidden>
                  <span className="aw-draft-status-icon">{badge}</span>
                  {label}
                </span>
                <span className="aw-draft-number">{d.index}</span>
                <span className="aw-draft-version">v{version}</span>
                {score !== undefined && scoreBand !== undefined && (
                  <span className="aw-draft-score" data-band={scoreBand} aria-hidden>
                    <span>审阅</span>
                    <strong className="aw-draft-score-value">{score}</strong>
                    <span className="aw-draft-score-meter" data-band={scoreBand}>
                      <span style={{ width: `${score}%` }} />
                    </span>
                  </span>
                )}
              </button>
              {drawerDraft && (
                <section
                  id={drawerId}
                  className="aw-version-drawer"
                  aria-label="当前稿子版本"
                >
                  <header className="aw-version-head">
                    <strong>当前稿子版本</strong>
                    {hasWorkingDraftForActive && (
                      <span className="aw-version-working" aria-label="有未保存编辑" />
                    )}
                    <span>{drawerRevisions.length} 个</span>
                  </header>
                  <div className="aw-version-list" role="listbox" aria-label="子版本列表">
                    {drawerRevisions.length === 0 && (
                      <span className="aw-version-empty">无版本信息</span>
                    )}
                    {drawerRevisions.map((revision) => {
                      const isCurrent = revision.version === drawerActiveRevision
                      const isFinal = revision.version === drawerFinalRevision
                      const revisionScore = revision.auditReport?.totalScore
                      const added = revision.diffStats?.added ?? 0
                      const removed = revision.diffStats?.removed ?? 0
                      const diffText = added + removed > 0 ? ` · +${added} −${removed}` : ''
                      return (
                        <button
                          key={revision.version}
                          type="button"
                          role="option"
                          aria-selected={isCurrent}
                          className={`aw-version-row${isCurrent ? ' is-current' : ''}${isFinal ? ' is-final' : ''}`}
                          onClick={() => {
                            if (popoverDisabled || isCurrent) return
                            onSwitchRevision?.(revision.version)
                          }}
                          disabled={popoverDisabled}
                        >
                          <span className="aw-version-tag">v{revision.version}</span>
                          <span className="aw-version-name">{revision.label}</span>
                          <span className="aw-version-time">
                            {formatTime(revision.createdAt)}{diffText}
                          </span>
                          {isFinal ? (
                            <span className="aw-version-final-mark">
                              <IconCheck size={8} /> 终
                            </span>
                          ) : revisionScore !== undefined ? (
                            <span className="aw-version-row-score">{revisionScore}</span>
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                  {canFork && onCommitFork && (
                    <footer className="aw-version-foot">
                      <button
                        type="button"
                        className="aw-version-save"
                        onClick={handleDrawerFork}
                        disabled={popoverDisabled}
                      >
                        + 保存当前编辑为新版本
                      </button>
                    </footer>
                  )}
                </section>
              )}
            </article>
          )
        })}
      </div>
      <button
        className={`aw-drafts-anchor aw-drafts-anchor-right${anchor === 'right' ? ' is-visible' : ''}`}
        onClick={scrollToActive}
        tabIndex={anchor === 'right' ? 0 : -1}
        aria-label={activeIndex === null ? '回到当前草稿' : `回到草稿 ${activeIndex}`}
      >
        <span>回到 <strong>{activeIndex ?? '—'}</strong></span>
        <IconChevronRight size={11} />
      </button>
      </div>
      </section>
      {popoverActive && popoverDraft && anchorRect && (
        <VersionPopover
          draft={popoverDraft}
          activeRevision={popoverDraft.activeRevision ?? 1}
          finalRevision={popoverDraft.finalRevision}
          hasWorkingDraft={drafts.find((d) => d.index === popoverDraft.index)?.hasWorkingDraft ?? false}
          anchorRect={anchorRect}
          onClose={handleClosePopover}
          onMouseEnter={handlePopoverEnter}
          onMouseLeave={handlePopoverLeave}
        />
      )}
    </>
  )
}
