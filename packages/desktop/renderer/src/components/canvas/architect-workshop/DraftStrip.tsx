import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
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

type DraftSummary = BookBibleDraftIndex['drafts'][number]

const FLIP_DURATION_MS = 240

interface PendingFlip {
  sourceIndex: number | null
  targetIndex: number
  firstLeftByIndex: Map<number, number>
}

function centerCardInStrip(
  strip: HTMLElement,
  card: HTMLElement,
  behavior: ScrollBehavior,
): void {
  const targetLeft = card.offsetLeft - (strip.clientWidth - card.offsetWidth) / 2
  const maxLeft = Math.max(0, strip.scrollWidth - strip.clientWidth)
  strip.scrollTo({
    left: Math.min(maxLeft, Math.max(0, targetLeft)),
    behavior,
  })
}

/** List-local visibility correction. scrollIntoView is forbidden here: it
 * walks scrollable ancestors and drags the strip/canvas (9837f302). */
export function correctListScroll(list: HTMLElement, row: HTMLElement): void {
  const listRect = list.getBoundingClientRect()
  const rowRect = row.getBoundingClientRect()
  const rowTop = rowRect.top - listRect.top + list.scrollTop
  const rowBottom = rowTop + rowRect.height
  let next = list.scrollTop
  if (rowTop < next) next = rowTop
  else if (rowBottom > next + list.clientHeight) next = rowBottom - list.clientHeight
  list.scrollTop = Math.max(0, Math.min(next, list.scrollHeight - list.clientHeight))
}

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

const SYNOPSIS_SOURCE_LABEL: Readonly<Record<
  NonNullable<DraftSummary['synopsisSource']>,
  string
>> = {
  architect: 'AI',
  manual: '作者',
  'ai-revise': 'AI 修订',
  'user-live-edit': '作者',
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

function isFormatBlockedStatus(
  status: string | undefined | null,
): boolean {
  return status === 'needs_input' || status === 'invalid'
}

export function nextManualRevisionLabel(
  revisions: readonly { readonly label: string }[],
): string {
  const labels = new Set(revisions.map((revision) => revision.label.trim()))
  if (!labels.has('修改版')) return '修改版'
  let suffix = 2
  while (labels.has(`修改版 ${suffix}`)) suffix += 1
  return `修改版 ${suffix}`
}

export interface DraftStripProps {
  drafts: readonly DraftSummary[]
  activeIndex: number | null
  finalIndex: number | null
  onSelect: (index: number) => void
  /** Active draft body used by the embedded version drawer. */
  activeDraft?: BookBibleDraftWithDiff | null
  /**
   * Live-over-stalled: a running run for the active draft — suppresses the
   * stalled no-pill presentation so the card shows 生成中 + spinner again.
   */
  liveGeneratingForActive?: boolean
  activeRevision?: number
  finalRevisionForActive?: number | undefined
  hasWorkingDraftForActive?: boolean
  onSwitchRevision?: (version: number) => void
  /** Version-row context menu actions. Absent ⇒ that entry is not offered. */
  onRenameRevision?: (version: number, label: string) => void
  onPurgeRevision?: (version: number) => void
  onSetFinalRevision?: (version: number) => void
  onCommitFork?: (label: string) => void
  /** Save the independent synopsis without creating a Book Bible revision. */
  onSaveSynopsis?: () => void
  /** Whether the independent synopsis save / restored-sidecar cleanup action can run. */
  canSaveSynopsis?: boolean
  /** User-facing action copy; cleanup-only restored sidecars must not claim to save again. */
  synopsisActionLabel?: string
  synopsisActionTitle?: string
  /** Whether forking is currently possible (user has working changes). */
  canFork?: boolean
  actionsDisabled?: boolean
  /** A running/reviewing AI revision owns the draft until it is resolved. */
  finalizationDisabled?: boolean
  /** Save is temporarily unavailable while a local editor/revision owns the content. */
  savePausedReason?: string | null
  /** Explicit revision commit currently in flight. */
  saveInFlight?: boolean
  /** Active revision/sidecar is format-blocked (needs_input / invalid). */
  formatBlockedForActive?: boolean
}

export function DraftStrip({
  drafts,
  activeIndex,
  finalIndex,
  onSelect,
  activeDraft,
  liveGeneratingForActive = false,
  activeRevision,
  finalRevisionForActive,
  hasWorkingDraftForActive,
  onSwitchRevision,
  onRenameRevision,
  onPurgeRevision,
  onSetFinalRevision,
  onCommitFork,
  onSaveSynopsis,
  canSaveSynopsis,
  synopsisActionLabel = '保存简介',
  synopsisActionTitle = '直接保存简介，不创建 Book Bible 版本',
  canFork,
  actionsDisabled,
  finalizationDisabled,
  savePausedReason,
  saveInFlight,
  formatBlockedForActive,
}: DraftStripProps) {
  const stripRef = useRef<HTMLDivElement>(null)
  const drawerListRef = useRef<HTMLDivElement>(null)
  const chipRefs = useRef<Map<number, HTMLButtonElement>>(new Map())
  const cardRefs = useRef<Map<number, HTMLElement>>(new Map())
  const pendingFlipRef = useRef<PendingFlip | null>(null)
  const flipTargetRef = useRef<number | null>(null)
  const flipFrameRef = useRef<number | null>(null)
  const flipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flipReducedMotionRef = useRef(false)

  const onWheel = useCallback((e: React.WheelEvent) => {
    if (!stripRef.current || e.deltaY === 0) return
    e.preventDefault()
    stripRef.current.scrollLeft += e.deltaY
  }, [])

  const scrollStrip = useCallback((direction: -1 | 1) => {
    stripRef.current?.scrollBy({ left: direction * 320, behavior: 'smooth' })
  }, [])

  const finishFlip = useCallback((center: boolean) => {
    if (flipFrameRef.current !== null) {
      cancelAnimationFrame(flipFrameRef.current)
      flipFrameRef.current = null
    }
    if (flipTimerRef.current !== null) {
      clearTimeout(flipTimerRef.current)
      flipTimerRef.current = null
    }
    for (const card of cardRefs.current.values()) {
      card.classList.remove('is-flip-prepared', 'is-flip-moving')
      card.style.removeProperty('transform')
    }
    const targetIndex = flipTargetRef.current
    flipTargetRef.current = null
    if (!center || targetIndex === null) return
    const strip = stripRef.current
    const card = cardRefs.current.get(targetIndex)
    if (!strip || !card) return
    centerCardInStrip(
      strip,
      card,
      flipReducedMotionRef.current ? 'auto' : 'smooth',
    )
  }, [])

  useEffect(() => () => finishFlip(false), [finishFlip])

  const handleChipClick = useCallback(
    (index: number) => {
      finishFlip(false)
      if (index !== activeIndex) {
        const firstLeftByIndex = new Map<number, number>()
        for (const [draftIndex, card] of cardRefs.current) {
          firstLeftByIndex.set(draftIndex, card.getBoundingClientRect().left)
        }
        pendingFlipRef.current = {
          sourceIndex: activeIndex,
          targetIndex: index,
          firstLeftByIndex,
        }
      }
      onSelect(index)
    },
    [activeIndex, finishFlip, onSelect],
  )

  useLayoutEffect(() => {
    const pending = pendingFlipRef.current
    if (activeIndex === null || !pending || pending.targetIndex !== activeIndex) return
    pendingFlipRef.current = null
    flipTargetRef.current = activeIndex
    flipReducedMotionRef.current =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    if (flipReducedMotionRef.current) {
      finishFlip(true)
      return
    }

    const movingCards: HTMLElement[] = []
    for (const [draftIndex, card] of cardRefs.current) {
      if (draftIndex === pending.sourceIndex || draftIndex === pending.targetIndex) continue
      const firstLeft = pending.firstLeftByIndex.get(draftIndex)
      if (firstLeft === undefined) continue
      const lastLeft = card.getBoundingClientRect().left
      const deltaX = firstLeft - lastLeft
      if (Math.abs(deltaX) < 0.5) continue
      card.classList.add('is-flip-prepared')
      card.style.transform = `translateX(${deltaX}px)`
      movingCards.push(card)
    }

    flipFrameRef.current = requestAnimationFrame(() => {
      flipFrameRef.current = null
      for (const card of movingCards) {
        card.classList.remove('is-flip-prepared')
        card.classList.add('is-flip-moving')
        card.style.transform = 'translateX(0px)'
      }
      flipTimerRef.current = setTimeout(() => finishFlip(true), FLIP_DURATION_MS + 40)
    })
  }, [activeIndex, finishFlip])

  const handleChipKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
      // Arrow Left/Right move focus between cards without wrapping.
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
      // ArrowDown enters the embedded drawer only from the active card.
      if (e.key === 'ArrowDown' && index === activeIndex) {
        e.preventDefault()
        const list = drawerListRef.current
        const target = list?.querySelector<HTMLButtonElement>('.aw-version-row:not(:disabled)')
        if (!list || !target) return
        target.focus({ preventScroll: true })
        correctListScroll(list, target)
      }
    },
    [activeIndex, drafts],
  )

  const handleRowKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
      const list = drawerListRef.current
      const rows = list?.querySelectorAll<HTMLButtonElement>('.aw-version-row')
      if (!list || !rows || rows.length === 0) return
      let next: number | null = null
      if (e.key === 'ArrowDown') next = Math.min(index + 1, rows.length - 1)
      else if (e.key === 'ArrowUp') next = Math.max(index - 1, 0)
      else if (e.key === 'Home') next = 0
      else if (e.key === 'End') next = rows.length - 1
      if (next === null || next === index) {
        if (next !== null) e.preventDefault()
        return
      }
      e.preventDefault()
      const target = rows[next]
      if (!target) return
      target.focus({ preventScroll: true })
      correctListScroll(list, target)
    },
    [],
  )

  const suggestedRevisionLabel = nextManualRevisionLabel(
    activeDraft?.revisions ?? [],
  )
  // Inline naming state — window.prompt() is a no-op in Electron renderers
  // (returns null immediately), which left this button silently dead.
  const [forkLabelDraft, setForkLabelDraft] = useState<string | null>(null)
  // Version-row context menu. Fixed-positioned like the sidebar session menu,
  // clamped to the viewport so a right-edge click stays on screen.
  const [rowMenu, setRowMenu] = useState<
    { version: number; label: string; x: number; y: number } | null
  >(null)
  const [renamingVersion, setRenamingVersion] = useState<number | null>(null)
  const [renameDraft, setRenameDraft] = useState('')

  const openRowMenu = useCallback(
    (e: React.MouseEvent, revision: { version: number; label: string }) => {
      e.preventDefault()
      if (actionsDisabled) return
      const menuWidth = 132
      const menuHeight = 116
      setRowMenu({
        version: revision.version,
        label: revision.label,
        x: Math.min(e.clientX, window.innerWidth - menuWidth - 8),
        y: Math.min(e.clientY, window.innerHeight - menuHeight - 8),
      })
    },
    [actionsDisabled],
  )

  const submitRename = useCallback(() => {
    const version = renamingVersion
    const next = renameDraft.trim()
    setRenamingVersion(null)
    if (version === null || next.length === 0) return
    onRenameRevision?.(version, next)
  }, [onRenameRevision, renameDraft, renamingVersion])
  useEffect(() => {
    setForkLabelDraft(null)
  }, [activeIndex])
  const handleDrawerFork = useCallback(() => {
    if (
      !canFork ||
      actionsDisabled ||
      saveInFlight ||
      savePausedReason ||
      !onCommitFork
    ) return
    setForkLabelDraft(suggestedRevisionLabel)
  }, [
    actionsDisabled,
    canFork,
    onCommitFork,
    saveInFlight,
    savePausedReason,
    suggestedRevisionLabel,
  ])
  const confirmDrawerFork = useCallback(() => {
    if (forkLabelDraft === null || !onCommitFork) return
    const trimmed = forkLabelDraft.trim()
    if (trimmed.length === 0) return
    setForkLabelDraft(null)
    onCommitFork(trimmed)
  }, [forkLabelDraft, onCommitFork])

  const saveDisabled = Boolean(
    actionsDisabled ||
    saveInFlight ||
    savePausedReason ||
    !canFork ||
    !onCommitFork,
  )
  const saveTitle = saveInFlight
    ? '正在保存新版本'
    : savePausedReason
      ? savePausedReason
      : actionsDisabled
        ? '工作室运行中，暂时无法保存新版本'
        : !onCommitFork
          ? '当前环境不支持保存新版本'
          : !canFork
            ? '当前没有可保存的编辑'
            : canSaveSynopsis
              ? '保存 Bible 编辑为新版本；简介将独立保存'
              : '保存当前编辑为新版本'
  const synopsisSaveDisabled = Boolean(
    actionsDisabled || saveInFlight || !canSaveSynopsis || !onSaveSynopsis,
  )
  const synopsisSaveTitle = saveInFlight
    ? synopsisActionLabel === '保存简介' ? '正在保存简介' : `正在${synopsisActionLabel}`
    : actionsDisabled
      ? '工作室运行中，暂时无法保存简介'
      : !onSaveSynopsis
        ? '当前环境不支持保存简介'
        : synopsisActionTitle

  return (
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
        <div className="aw-drafts-strip" role="tablist" aria-label="设定稿草稿" ref={stripRef} onWheel={onWheel}>
        {drafts.map((d) => {
          const isActive = activeIndex === d.index
          const isFinalChip = finalIndex !== null && finalIndex === d.index
          const presentStalled = !liveGeneratingForActive
            && isActive
            && activeDraft?.index === d.index
            && activeDraft.status === 'generating'
            && activeDraft.stalled === true
          // Stalled drafts show no live pill on the card — recovery
          // semantics live in the Draft Viewer's 待继续 area, not on the strip.
          const badge = statusBadge(d.status)
          const label = statusLabel(d.status)
          const displayStatus = presentStalled ? 'stalled' : d.status
          const isWorking = d.hasWorkingDraft === true
          const summaryVersion = d.activeRevision ?? 1
          const version = isActive ? activeRevision ?? summaryVersion : summaryVersion
          const score = d.auditTotalScore
          const scoreBand = score === undefined ? undefined : scoreBucket(score)
          const drawerDraft = isActive && activeDraft?.index === d.index ? activeDraft : null
          const drawerId = `aw-version-drawer-${d.index}`
          const drawerRevisions = [...(drawerDraft?.revisions ?? [])]
            .sort((a, b) => b.version - a.version)
          const drawerActiveRevision = activeRevision ?? drawerDraft?.activeRevision ?? summaryVersion
          const drawerFinalRevision = finalRevisionForActive ?? drawerDraft?.finalRevision
          const showFormatBadge = isActive && formatBlockedForActive === true
          return (
            <article
              key={d.index}
              ref={(element) => {
                if (element) cardRefs.current.set(d.index, element)
                else cardRefs.current.delete(d.index)
              }}
              className={`aw-draft-card${isActive ? ' is-active' : ''}${isFinalChip ? ' is-final' : ''}${isWorking ? ' has-working-draft' : ''}${showFormatBadge ? ' has-format-issue' : ''}`}
              data-index={d.index}
              data-status={displayStatus}
              data-score={score}
              data-version={`v${version}`}
              onTransitionEnd={(event) => {
                if (event.propertyName === 'transform' && event.currentTarget.classList.contains('is-flip-moving')) {
                  finishFlip(true)
                }
              }}
            >
              <button
                ref={(el) => {
                  if (el) chipRefs.current.set(d.index, el)
                  else chipRefs.current.delete(d.index)
                }}
                type="button"
                role="tab"
                aria-label={`草稿 ${d.index}${showFormatBadge ? ' · 格式问题' : ''}`}
                aria-selected={isActive}
                aria-expanded={isActive}
                aria-controls={isActive ? drawerId : undefined}
                className="aw-draft-face"
                onClick={() => handleChipClick(d.index)}
                onKeyDown={(e) => handleChipKeyDown(e, d.index)}
                title={`${presentStalled ? '待继续' : d.status} · ${d.createdAt.slice(0, 16).replace('T', ' ')}${showFormatBadge ? ' · 格式问题' : ''}`}
              >
                {isWorking && (
                  <span className="aw-draft-working-dot" aria-label="有未保存编辑" />
                )}
                {!presentStalled && (
                  <span className="aw-draft-status-chip" aria-hidden>
                    <span className="aw-draft-status-icon">{badge}</span>
                    {label}
                  </span>
                )}
                {showFormatBadge && (
                  <span className="aw-draft-format-badge">格式问题</span>
                )}
                <span className="aw-draft-number">{d.index}</span>
                <span className="aw-draft-version">
                  v{version}{isActive ? ' · 当前' : ''}
                </span>
                {d.synopsisPreview ? (
                  <span className="aw-draft-synopsis">
                    {d.synopsisSource ? (
                      <small>{SYNOPSIS_SOURCE_LABEL[d.synopsisSource]}</small>
                    ) : null}
                    {d.synopsisPreview}
                  </span>
                ) : null}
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
              {isActive && (
                <section
                  id={drawerId}
                  className="aw-version-drawer"
                  aria-label="当前稿子版本"
                  aria-busy={!drawerDraft}
                >
                  <div className={`aw-version-content${drawerDraft ? ' is-ready' : ''}`}>
                    <header className="aw-version-head">
                      <strong>当前稿子版本</strong>
                      {hasWorkingDraftForActive && (
                        <span className="aw-version-working" aria-label="有未保存编辑" />
                      )}
                      <span>{drawerRevisions.length} 个</span>
                    </header>
                    <div
                      ref={drawerListRef}
                      className="aw-version-list"
                      role="listbox"
                      aria-label="子版本列表"
                    >
                      {!drawerDraft ? (
                        <span className="aw-version-empty">载入版本…</span>
                      ) : drawerRevisions.length === 0 ? (
                        <span className="aw-version-empty">无版本信息</span>
                      ) : null}
                      {drawerDraft && drawerRevisions.map((revision, revisionIndex) => {
                        const isCurrent = revision.version === drawerActiveRevision
                        const isFinal = revision.version === drawerFinalRevision
                        const revisionScore = revision.auditReport?.totalScore
                        const added = revision.diffStats?.added ?? 0
                        const removed = revision.diffStats?.removed ?? 0
                        const diffText = added + removed > 0
                          ? ` · +${added} −${removed}`
                          : ''
                        const revisionFormatBlocked = isFormatBlockedStatus(
                          revision.formatReport?.status,
                        )
                        if (renamingVersion === revision.version) {
                          return (
                            <input
                              key={revision.version}
                              className="aw-version-fork-input"
                              value={renameDraft}
                              autoFocus
                              aria-label="重命名版本"
                              onFocus={(e) => e.currentTarget.select()}
                              onChange={(e) => setRenameDraft(e.currentTarget.value)}
                              onBlur={submitRename}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') submitRename()
                                if (e.key === 'Escape') setRenamingVersion(null)
                              }}
                            />
                          )
                        }
                        return (
                          <button
                            key={revision.version}
                            type="button"
                            role="option"
                            aria-selected={isCurrent}
                            className={`aw-version-row${isCurrent ? ' is-current' : ''}${isFinal ? ' is-final' : ''}${revisionFormatBlocked ? ' has-format-issue' : ''}`}
                            onContextMenu={(e) => openRowMenu(e, revision)}
                            onKeyDown={(e) => handleRowKeyDown(e, revisionIndex)}
                            onClick={() => {
                              if (actionsDisabled || isCurrent) return
                              onSwitchRevision?.(revision.version)
                            }}
                            disabled={actionsDisabled}
                          >
                            <span className="aw-version-tag">v{revision.version}</span>
                            <span className="aw-version-name">{revision.label}</span>
                            <span className="aw-version-time">
                              {formatTime(revision.createdAt)}{diffText}
                            </span>
                            {revisionFormatBlocked ? (
                              <span className="aw-version-format-badge">格式问题</span>
                            ) : isFinal ? (
                              <span className="aw-version-final-mark">
                                <IconCheck size={8} /> 终
                              </span>
                            ) : revisionScore !== undefined ? (
                              <span className="aw-version-row-score">
                                {revisionScore}
                              </span>
                            ) : null}
                          </button>
                        )
                      })}
                    </div>
                    {rowMenu && createPortal(
                      <>
                        {/* Portalled to <body>: .aw-draft-card declares
                            contain:layout + overflow:hidden, which makes the
                            card the containing block for fixed descendants and
                            clips them — rendered in place, the menu opens at
                            viewport coords inside a 104px card and is never
                            visible. jsdom does no layout, so only a real
                            browser catches it. */}
                        <div
                          className="context-menu-backdrop"
                          onClick={() => setRowMenu(null)}
                        />
                        <div
                          className="context-menu"
                          role="menu"
                          style={{ left: rowMenu.x, top: rowMenu.y }}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            className="context-menu-item"
                            onClick={() => {
                              setRenameDraft(rowMenu.label)
                              setRenamingVersion(rowMenu.version)
                              setRowMenu(null)
                            }}
                          >
                            重命名
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="context-menu-item"
                            disabled={
                              rowMenu.version === drawerFinalRevision
                              || Boolean(finalizationDisabled)
                            }
                            title={finalizationDisabled
                              ? '请先完成或取消当前 AI 修改'
                              : undefined}
                            onClick={() => {
                              const version = rowMenu.version
                              setRowMenu(null)
                              onSetFinalRevision?.(version)
                            }}
                          >
                            设为终稿
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="context-menu-item context-menu-item-danger"
                            onClick={() => {
                              const { version, label } = rowMenu
                              setRowMenu(null)
                              if (!window.confirm(
                                `清除版本「${label}」？此操作不可撤销。`,
                              )) return
                              onPurgeRevision?.(version)
                            }}
                          >
                            清除
                          </button>
                        </div>
                      </>,
                      window.document.body,
                    )}
                    <footer className="aw-version-foot">
                      {forkLabelDraft !== null ? (
                        <div className="aw-version-fork-naming">
                          <input
                            className="aw-version-fork-input"
                            value={forkLabelDraft}
                            autoFocus
                            aria-label="版本名称"
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) => setForkLabelDraft(e.currentTarget.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') confirmDrawerFork()
                              if (e.key === 'Escape') setForkLabelDraft(null)
                            }}
                          />
                          <button
                            type="button"
                            className="aw-version-save"
                            onClick={confirmDrawerFork}
                            disabled={forkLabelDraft.trim().length === 0}
                            aria-label="确认保存新版本"
                          >
                            保存
                          </button>
                          <button
                            type="button"
                            className="aw-version-fork-cancel"
                            onClick={() => setForkLabelDraft(null)}
                            aria-label="取消保存新版本"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <>
                          {canSaveSynopsis ? (
                            <button
                              type="button"
                              className="aw-version-save"
                              onClick={onSaveSynopsis}
                              disabled={synopsisSaveDisabled}
                              title={synopsisSaveTitle}
                              aria-label={synopsisActionLabel}
                            >
                              {saveInFlight
                                ? synopsisActionLabel === '保存简介' ? '保存中…' : '处理中…'
                                : synopsisActionLabel}
                            </button>
                          ) : null}
                          {canFork || !canSaveSynopsis ? (
                            <button
                              type="button"
                              className="aw-version-save"
                              onClick={handleDrawerFork}
                              disabled={saveDisabled}
                              title={saveTitle}
                              aria-label="保存当前编辑为新版本"
                            >
                              {saveInFlight
                                ? '保存中…'
                                : savePausedReason
                                  ? '保存已暂停'
                                  : '+ 保存当前编辑为新版本'}
                            </button>
                          ) : null}
                        </>
                      )}
                    </footer>
                  </div>
                </section>
              )}
            </article>
          )
        })}
        </div>
      </div>
    </section>
  )
}
