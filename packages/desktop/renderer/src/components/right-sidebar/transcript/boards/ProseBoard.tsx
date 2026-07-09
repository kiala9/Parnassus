import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ProseLines } from '../ProseLines.js'
import { renderInline } from '../../markdown-body/parse-md.js'
import { TOOL_LABEL, issueChip } from './EditOpCard'
import type { BoardsView, EditOpCard } from './boards-view'
import { resolveOpAnchors } from './op-anchors'
import { buildIssueThreads, fixedIssueIds } from './edit-op-threads'
import { IssueThreadView } from './IssueThread'
import { resolveViewport, snapshotAttemptId } from './prose-viewport'
import { UnkeptEditsCard } from './UnkeptEditsCard'
import { useAttemptSnapshot } from './use-attempt-snapshot'
import { AttemptActivityBar } from './AttemptActivityBar'
import type { ActivityState } from './activity-state'
import { ProseFilmHead } from './ProseFilmHead'
import { RedactionSpan } from './RedactionSpan'
import { rxAdvance, rxTickChars, rxToggleView, rxTraceFrom, type RxTrace } from './redaction-lifecycle'
import { buildLineLedger, type LedgerDeleteRow } from './line-ledger'
import { IconArrowDown } from '../../../icons.js'

export type ProseScrollTarget = {
  attemptId: string | null
  line: number | null
}

export { resolveViewport } from './prose-viewport'

export function ProseBoard({
  prose,
  bookId,
  chapter,
  live,
  selectedAttemptId,
  onSelectAttempt,
  scrollTarget,
  onScrollTargetClear,
  audits,
  activity,
}: {
  prose: BoardsView['prose']
  bookId: string
  chapter: number
  live: boolean
  selectedAttemptId: string | null
  onSelectAttempt: (id: string) => void
  scrollTarget?: ProseScrollTarget | null
  onScrollTargetClear?: () => void
  audits?: BoardsView['review']['audits']
  /** TBO Ship2 B5: live activity state, passed only when prose is the live board. */
  activity?: ActivityState | null
}) {
  const boardRef = useRef<HTMLDivElement>(null)
  const resolution = resolveViewport(prose, selectedAttemptId)
  const fetchId = snapshotAttemptId(prose, resolution.viewportAttemptId)
  const snapshot = useAttemptSnapshot(bookId, chapter, fetchId)

  const buffered = resolution.viewportAttemptId
    ? prose.attemptText[resolution.viewportAttemptId]
    : undefined
  const lines = buffered
    ?? (snapshot.state === 'ready' ? snapshot.lines : null)

  // RX-E11: baseline coordinate system — when the viewport shows a COMMITTED
  // reviser attempt, number its lines in the PARENT draft's coordinates
  // (deleted lines reserve their number as ink rows; inserted lines ride
  // 上邻行.x). Live working revisers already pin the parent baseline, so the
  // ledger only applies to committed/replay views. 纯演出层.
  const viewportNode = prose.attempts.find(
    (a) => a.attemptId === resolution.viewportAttemptId,
  )
  const ledgerParentId =
    viewportNode?.status === 'committed' && viewportNode.parentAttemptId
      ? viewportNode.parentAttemptId
      : null
  const parentSnapshot = useAttemptSnapshot(bookId, chapter, ledgerParentId)
  // Snapshot FIRST: the streamed attemptText buffer carries sentinel frames /
  // trailing blanks that the write-once snapshot never has — diffing against
  // the buffer fabricated deleted-line rows past the chapter end.
  const parentLines = ledgerParentId
    ? (parentSnapshot.state === 'ready'
        ? parentSnapshot.lines
        : prose.attemptText[ledgerParentId] ?? null)
    : null

  const cards = resolution.cards ?? []
  // TBO Ship1 B3: failed/aborted attempts' ops were never kept — anchoring
  // them into the displayed (parent) text fabricates "改动 N/N" pointing at
  // lines the parent never contained. Gate on resolution.unkept ONLY (a
  // working reviser shares the viewport≠card shape and must keep anchors).
  const unkept = resolution.unkept === true
  const opAnchors = unkept ? [] : resolveOpAnchors(cards, lines)

  // ── RX redaction-reveal (spec 2026-07-06): anchored applied ops render IN
  // the prose line as covering→revealing→trace spans; the old under-line
  // EditOpCard path is retired. Everything not inline-eligible (multi-line,
  // snippet not found in its line, delete with nothing to locate, non-applied
  // states) falls back to the unanchored bulwark list — never guess.
  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  // Trace progress lives here (NOT in the span components) so a board-tab
  // remount renders already-settled traces as settled instead of replaying.
  const rxMapRef = useRef(new Map<string, RxTrace>())
  const [, setRxVersion] = useState(0)
  const bumpRx = (): void => setRxVersion((v) => v + 1)

  type InlineOp = { card: EditOpCard; at: number; consumed: number }
  const inlineByLine = new Map<number, InlineOp[]>()
  // RX-E9: applied deletes render as between-lines ink rows at the clamped
  // lineStart (the deleted text no longer exists in the displayed text, so
  // the anchor is the same lineStart approximation the locator uses).
  const deleteRowsByLine = new Map<number, EditOpCard[]>()
  const unanchored: EditOpCard[] = []
  const finish: EditOpCard[] = []

  const singleLineOf = (text: string | undefined): string | null => {
    if (text === undefined) return null
    const norm = text.replace(/\n+$/, '')
    return norm !== '' && !norm.includes('\n') ? norm : null
  }

  for (const card of unkept ? [] : cards) {
    if (card.tool === 'finish_revision') {
      finish.push(card)
      continue
    }
    const anchor = opAnchors.find((a) => a.card.opId === card.opId)
    const raw = anchor?.line !== null && anchor !== undefined && lines
      ? lines[anchor.line - 1]
      : undefined
    // RX-E9: whole-line inserts carry the trailing newline of the line they
    // added — normalized before the single-line guard. Cross-line ops never
    // try the inline span model (kole #2: no natural line-to-line mapping).
    const rangeSingle =
      card.range?.lineStart === undefined || card.range.lineStart === card.range.lineEnd
    const newSingle = rangeSingle ? singleLineOf(card.newSnippet) : null
    const oldSingle = rangeSingle ? singleLineOf(card.oldSnippet) : null
    if (card.state === 'applied' && anchor && anchor.line !== null && raw !== undefined) {
      // new-mode: the displayed text already contains the new span
      // (committed / replay views).
      const atNew = newSingle !== null ? raw.indexOf(newSingle) : -1
      if (atNew >= 0) {
        const bucket = inlineByLine.get(anchor.line) ?? []
        const inlineCard = newSingle !== card.newSnippet ? { ...card, newSnippet: newSingle! } : card
        bucket.push({ card: inlineCard, at: atNew, consumed: newSingle!.length })
        inlineByLine.set(anchor.line, bucket)
        continue
      }
      // RX-E12 old-mode: the live revise view displays the PARENT baseline —
      // anchor on the old span the redaction bar covers (covering→revealing
      // theater plays over it; a delete settles into the inline strike).
      const atOld = oldSingle !== null ? raw.indexOf(oldSingle) : -1
      if (atOld >= 0) {
        const bucket = inlineByLine.get(anchor.line) ?? []
        const inlineCard =
          oldSingle !== card.oldSnippet || (newSingle !== null && newSingle !== card.newSnippet)
            ? { ...card, oldSnippet: oldSingle!, ...(newSingle !== null ? { newSnippet: newSingle } : {}) }
            : card
        bucket.push({ card: inlineCard, at: atOld, consumed: oldSingle!.length })
        inlineByLine.set(anchor.line, bucket)
        continue
      }
    }
    // Applied deletes that could not inline fall to the between-lines row
    // (ledger exact position when available, else the clamped lineStart).
    if (card.tool === 'delete' && card.state === 'applied' && (card.oldSnippet ?? '') !== '') {
      const lineStart = card.range?.lineStart
      if (lineStart !== undefined && lines && lines.length > 0) {
        const line = Math.min(lineStart, lines.length)
        const bucket = deleteRowsByLine.get(line) ?? []
        bucket.push(card)
        deleteRowsByLine.set(line, bucket)
        continue
      }
    }
    unanchored.push(card)
  }

  // RX-E11: the ledger owns exact delete-row positions + reserved numbers.
  // Delete op cards whose oldSnippet matches a deleted parent line ATTACH to
  // that ledger row (pill + trace); everything the ledger already places is
  // pulled out of the clamped-anchor fallback path.
  const ledger = lines && parentLines ? buildLineLedger(parentLines, lines) : null
  type LedgerRowBinding = { row: LedgerDeleteRow; card: EditOpCard | null }
  const ledgerRowsByLine = new Map<number, LedgerRowBinding[]>()
  if (ledger) {
    const claimed = new Set<string>()
    for (const row of ledger.deleteRows) {
      let match: EditOpCard | null = null
      for (const bucket of deleteRowsByLine.values()) {
        for (const card of bucket) {
          if (claimed.has(card.opId)) continue
          const firstOldLine = (card.oldSnippet ?? '').split('\n')[0]?.trim()
          if (firstOldLine && firstOldLine === row.text.trim()) {
            match = card
            claimed.add(card.opId)
            break
          }
        }
        if (match) break
      }
      // afterDisplayLine 0 (top-of-file delete) clamps to line 1's slot —
      // ProseLines has no before-first-line hook (v1 boundary).
      const at = Math.max(1, row.afterDisplayLine)
      const bucket = ledgerRowsByLine.get(at) ?? []
      bucket.push({ row, card: match })
      ledgerRowsByLine.set(at, bucket)
    }
    // Cards the ledger claimed leave the clamped fallback path.
    if (claimed.size > 0) {
      for (const [line, bucket] of [...deleteRowsByLine]) {
        const rest = bucket.filter((c) => !claimed.has(c.opId))
        if (rest.length === 0) deleteRowsByLine.delete(line)
        else deleteRowsByLine.set(line, rest)
      }
    }
  }

  // Materialize traces for the inline ops (in an effect: creating them needs a
  // rerender, and archive/reduced-motion land directly on settled). RX-E9:
  // delete-row cards join the same trace map (kind=delete settles instantly).
  const traceCards = [
    ...[...inlineByLine.values()].flat().map(({ card }) => card),
    ...[...deleteRowsByLine.values()].flat(),
    ...[...ledgerRowsByLine.values()].flat().flatMap(({ card }) => (card ? [card] : [])),
  ]
  const inlineOpIds = traceCards.map((card) => card.opId).join(',')
  useEffect(() => {
    const map = rxMapRef.current
    let added = false
    for (const card of traceCards) {
      if (map.has(card.opId)) continue
      const trace = rxTraceFrom(card, { live, reducedMotion })
      if (trace) {
        map.set(card.opId, trace)
        added = true
      }
    }
    if (added) bumpRx()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inlineOpIds, live, reducedMotion])

  // Serial reveal driver: one op types at a time, in op order. RX-E14: the
  // pace scales with the backlog (batch write-tool bursts) so the show never
  // falls more than the lag budget behind reality.
  useEffect(() => {
    if (!live || reducedMotion) return
    const timer = window.setInterval(() => {
      const map = rxMapRef.current
      const pending = [...map.values()].filter((t) => t.phase !== 'settled')
      const next = pending[0]
      if (!next) return
      const backlog = pending.reduce((n, t) => n + (t.targetChars - t.revealedChars), 0)
      map.set(next.opId, rxAdvance(next, rxTickChars(backlog)))
      bumpRx()
    }, 45)
    return () => window.clearInterval(timer)
  }, [live, reducedMotion])

  // ── RX-E13: revise spotlight — during a live revise the camera follows the
  // op currently performing (covering→revealing), instead of the streaming
  // tail (the edits land mid-chapter; tailing shows the wrong place).
  const spotlightActive = live && prose.attempts.some(
    (a) => a.status === 'working' && a.stage === 'revising',
  )
  const activeRxOpId = spotlightActive
    ? [...rxMapRef.current.values()].find((t) => t.phase !== 'settled')?.opId
      ?? [...rxMapRef.current.keys()].pop()
      ?? null
    : null
  const [spotlightBroken, setSpotlightBroken] = useState(false)
  const suppressUntilRef = useRef(0)
  const lastSpotlitRef = useRef<string | null>(null)
  const wasSpotlightRef = useRef(false)
  useEffect(() => {
    const was = wasSpotlightRef.current
    wasSpotlightRef.current = spotlightActive
    if (!spotlightActive) {
      setSpotlightBroken(false)
      lastSpotlitRef.current = null
      // RX-E14 收场快进 — ONLY on the reviser leaving the stage (true→false
      // edge: commit/finish): settle whatever the queue had not performed,
      // so the next viewport never shows a stray covering bar mid-reveal.
      // (A live committed view starting cold keeps its covering intro.)
      if (!was) return
      const map = rxMapRef.current
      let settled = false
      for (const trace of map.values()) {
        if (trace.phase === 'settled') continue
        map.set(trace.opId, {
          ...trace,
          phase: 'settled',
          revealedChars: trace.targetChars,
        })
        settled = true
      }
      if (settled) bumpRx()
    }
  }, [spotlightActive])
  const spotlightTo = (opId: string): void => {
    const host = boardRef.current?.querySelector(`[data-rx-op="${opId}"]`)
    const lineEl = host?.closest('[data-tx-line]')
    const el = lineEl ?? host
    if (!el || !('scrollIntoView' in el)) return
    suppressUntilRef.current = Date.now() + 800
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
  useEffect(() => {
    if (!spotlightActive || spotlightBroken || activeRxOpId === null) return
    if (lastSpotlitRef.current === activeRxOpId) return
    lastSpotlitRef.current = activeRxOpId
    spotlightTo(activeRxOpId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spotlightActive, spotlightBroken, activeRxOpId])
  // User scroll on the pane (outside our suppress window) hands the camera
  // over — same takeover instinct as B9's tail follow.
  useEffect(() => {
    if (!spotlightActive) return
    const pane = boardRef.current?.closest('.tx-board-pane')
    if (!pane) return
    const onScroll = (): void => {
      if (Date.now() < suppressUntilRef.current) return
      setSpotlightBroken(true)
    }
    pane.addEventListener('scroll', onScroll)
    return () => pane.removeEventListener('scroll', onScroll)
  }, [spotlightActive])

  const toggleRx = (opId: string): void => {
    const map = rxMapRef.current
    const trace = map.get(opId)
    if (!trace) return
    map.set(opId, rxToggleView(trace))
    bumpRx()
  }

  /** Splice the line's inline ops into its text (before + span + after). */
  const rxLineText = (line: number, raw: string): ReactNode | null => {
    const ops = inlineByLine.get(line)
    if (!ops || ops.length === 0) return null
    const sorted = [...ops].sort((a, b) => a.at - b.at)
    const nodes: ReactNode[] = []
    let cursor = 0
    for (const { card, at, consumed } of sorted) {
      if (at < cursor) continue // overlapping ops: first wins, rest stay listed
      const trace = rxMapRef.current.get(card.opId)
      if (!trace) continue
      if (at > cursor) nodes.push(<span key={`b-${card.opId}`}>{renderInline(raw.slice(cursor, at))}</span>)
      nodes.push(
        <RedactionSpan key={card.opId} card={card} trace={trace} onToggle={() => toggleRx(card.opId)} />,
      )
      cursor = at + consumed
    }
    if (nodes.length === 0) return null
    if (cursor < raw.length) nodes.push(<span key="tail">{renderInline(raw.slice(cursor))}</span>)
    return <>{nodes}</>
  }

  // RX-E11: bare ledger rows (no matching op card) keep their own expand set.
  const [bareOpen, setBareOpen] = useState<ReadonlySet<number>>(new Set())
  const toggleBare = (oldLine: number): void => {
    setBareOpen((prev) => {
      const next = new Set(prev)
      if (next.has(oldLine)) next.delete(oldLine)
      else next.add(oldLine)
      return next
    })
  }

  /** RX-E9/E11: between-lines ink rows for deleted lines. Ledger rows sit at
   *  their exact diff position with the RESERVED parent number; delete cards
   *  the ledger couldn't claim fall back to the clamped lineStart anchor. */
  const rxLineAfter = (line: number): ReactNode | null => {
    const ledgerRows = ledgerRowsByLine.get(line) ?? []
    const clampedCards = deleteRowsByLine.get(line) ?? []
    if (ledgerRows.length === 0 && clampedCards.length === 0) return null
    // RX-E16 (boss 实机): rows are REAL .tx-line rows — the number column
    // aligns pixel-perfect with the prose, and the deleted original shows
    // struck-through + dimmed (the mirror of an insert's 原文 view) instead
    // of a floating strike bar. Toggling shows it plain, as the parent had it.
    return (
      <>
        {ledgerRows.map(({ row, card }) => {
          if (card) {
            const trace = rxMapRef.current.get(card.opId)
            if (!trace) return null
            return (
              <div key={`lg-${row.oldLine}`} className="tx-line rx-delrow">
                <span className="tx-line-no rx-delrow-no" aria-hidden="true">{row.label}</span>
                <span className="tx-line-text">
                  <RedactionSpan card={card} trace={trace} onToggle={() => toggleRx(card.opId)} deleteAsLine />
                </span>
              </div>
            )
          }
          const open = bareOpen.has(row.oldLine)
          return (
            <div key={`lg-${row.oldLine}`} className="tx-line rx-delrow">
              <span className="tx-line-no rx-delrow-no" aria-hidden="true">{row.label}</span>
              <span className="tx-line-text">
                <span
                  className={`rx-trace${open ? ' showing-old' : ' rx-del-line'}`}
                  role="button"
                  tabIndex={0}
                  aria-label={open ? '原文视图（点击切回）' : '此行已删除（点击查看原文视图）'}
                  onClick={() => toggleBare(row.oldLine)}
                  onKeyDown={(e) => { if (e.key === 'Enter') toggleBare(row.oldLine) }}
                >
                  {row.text}
                </span>
              </span>
            </div>
          )
        })}
        {clampedCards.map((card) => {
          const trace = rxMapRef.current.get(card.opId)
          if (!trace) return null
          return (
            <div key={card.opId} className="tx-line rx-delrow">
              <span className="tx-line-no rx-delrow-no" aria-hidden="true" />
              <span className="tx-line-text">
                <RedactionSpan card={card} trace={trace} onToggle={() => toggleRx(card.opId)} deleteAsLine />
              </span>
            </div>
          )
        })}
      </>
    )
  }

  const cursorOnLast = live && resolution.cursorOnLast && lines !== null

  // Persistent quick-locate: a floating button that cycles through every
  // applied change anchor of the current attempt, so the user can browse
  // elsewhere and jump back to what changed (boss feedback 2026-06-10 —
  // replaces the pointless per-card button next to the change itself).
  const locateLine = (line: number): void => {
    const el = boardRef.current?.querySelector(`[data-tx-line="${line}"]`)
    if (!el || !('scrollIntoView' in el)) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.remove('tx-line-flash')
    // restart the flash animation when re-triggered on the same line
    void (el as HTMLElement).offsetWidth
    el.classList.add('tx-line-flash')
    window.setTimeout(() => el.classList.remove('tx-line-flash'), 1600)
  }

  const [locateCursor, setLocateCursor] = useState(0)
  const [locateMenuOpen, setLocateMenuOpen] = useState(false)
  const locatable = opAnchors.filter(
    (a): a is typeof a & { line: number } => a.line !== null,
  )
  const cycleLocate = (): void => {
    if (locatable.length === 0) return
    const idx = locateCursor % locatable.length
    locateLine(locatable[idx]!.line)
    setLocateCursor(idx + 1)
  }
  const locateAnchor = (opId: string): void => {
    const idx = locatable.findIndex((a) => a.card.opId === opId)
    if (idx < 0) return
    locateLine(locatable[idx]!.line)
    setLocateCursor(idx + 1)
  }

  useEffect(() => {
    if (!scrollTarget || scrollTarget.line === null) return
    const jumpAttempt = scrollTarget.attemptId ?? resolution.viewportAttemptId
    if (jumpAttempt !== resolution.viewportAttemptId) return
    if (!lines) return
    const el = boardRef.current?.querySelector(`[data-tx-line="${scrollTarget.line}"]`)
    if (el && 'scrollIntoView' in el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'center' })
      onScrollTargetClear?.()
    }
  }, [scrollTarget, lines, resolution.viewportAttemptId, onScrollTargetClear])

  // TBO Ship3 B8: the film head owns the horizontal auto-centering (A3 logic
  // carried into ProseFilmHead). The stepping index follows the SELECTED
  // attempt, not the resolved viewport: a failed round resolves its viewport
  // to the parent's text, and using that index showed 稿1 while the user
  // stood on 稿3 (ch27 2026-06-12).
  const viewportIdx = prose.attempts.findIndex(
    (a) => a.attemptId === resolution.viewportAttemptId,
  )
  const selectedIdx = selectedAttemptId
    ? prose.attempts.findIndex((a) => a.attemptId === selectedAttemptId)
    : -1
  const effectiveIdx = selectedIdx >= 0
    ? selectedIdx
    : viewportIdx >= 0 ? viewportIdx : prose.attempts.length - 1
  const stepTo = (delta: number): void => {
    const next = prose.attempts[effectiveIdx + delta]
    if (next) onSelectAttempt(next.attemptId)
  }

  return (
    <div className="tx-prose-board" ref={boardRef}>
      {prose.attempts.length > 0 && (
        <ProseFilmHead
          attempts={prose.attempts}
          selectedAttemptId={selectedAttemptId}
          viewportAttemptId={resolution.viewportAttemptId}
          effectiveIdx={effectiveIdx}
          onSelectAttempt={onSelectAttempt}
          onStep={stepTo}
          {...(audits ? { audits } : {})}
        />
      )}
      {live && <AttemptActivityBar activity={activity ?? null} />}
      {resolution.banner && (
        <div className="tx-prose-banner" role="status">{resolution.banner}</div>
      )}
      {unkept && <UnkeptEditsCard ops={cards} />}
      {lines ? (
        <ProseLines
          lines={lines}
          cursorOnLast={cursorOnLast}
          {...(resolution.inline && !unkept ? { lineText: rxLineText, lineAfter: rxLineAfter } : {})}
          {...(ledger ? { lineLabel: (ln: number) => ledger.labels[ln - 1] ?? String(ln) } : {})}
        />
      ) : snapshot.state === 'loading' ? (
        <div className="tx-board-placeholder">加载快照…</div>
      ) : snapshot.state === 'error' ? (
        <div className="tx-board-placeholder">快照加载失败</div>
      ) : (
        <div className="tx-board-placeholder">暂无正文</div>
      )}
      {resolution.inline && unanchored.length > 0 && (
        <section className="tx-op-unanchored">
          <h4 className="tx-op-unanchored-title">未定位改动</h4>
          {buildIssueThreads(unanchored).map((thread) => (
            <IssueThreadView key={thread.issueId ?? '∅'} thread={thread} />
          ))}
        </section>
      )}
      {resolution.inline && finish.length > 0 && (() => {
        // §4.5: fixed must scan ALL attempt cards, not buildIssueThreads(unanchored) —
        // inline-anchored applied ops (never in `unanchored`) still count as landed.
        const fixed = fixedIssueIds(cards)
        return (
          <div className="tx-op-finish-tail">
            {finish.map((card) => {
              const declared = card.issueIds
              const landed = declared.filter((id) => fixed.has(id))
              const missing = declared.filter((id) => !fixed.has(id))
              return (
                <div key={card.opId} className="rx-finish" role="status">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                  <span className="rx-finish-label">完成修订</span>
                  <span className="rx-finish-ids">声明 {declared.length} · 落地 {landed.length}</span>
                  {missing.length > 0 && (
                    <div className="rx-finish-gap">未落地 {missing.map(issueChip).join(' · ')}</div>
                  )}
                </div>
              )
            })}
          </div>
        )
      })()}
      {spotlightActive && spotlightBroken && (
        <div className="tx-follow-float-wrap">
          <button
            type="button"
            className="tx-follow-float"
            onClick={() => {
              setSpotlightBroken(false)
              if (activeRxOpId !== null) {
                lastSpotlitRef.current = activeRxOpId
                spotlightTo(activeRxOpId)
              }
            }}
          >
            <IconArrowDown size={12} />
            跟随修订
          </button>
        </div>
      )}
      {locatable.length > 0 && (
        <div
          className="tx-locate-float-wrap"
          onMouseEnter={() => setLocateMenuOpen(true)}
          onMouseLeave={() => setLocateMenuOpen(false)}
        >
          <div className="tx-locate-stack">
            {locateMenuOpen && (
              <div className="tx-locate-menu" role="menu" aria-label="本稿改动清单">
                {opAnchors.map((anchor) => (
                  <button
                    key={anchor.card.opId}
                    type="button"
                    role="menuitem"
                    className="tx-locate-item"
                    disabled={anchor.line === null}
                    onClick={() => locateAnchor(anchor.card.opId)}
                  >
                    <span className="tx-locate-item-line">
                      {anchor.line !== null ? `L${anchor.line}` : '未定位'}
                    </span>
                    <span className="tx-locate-item-tool">{TOOL_LABEL[anchor.card.tool]}</span>
                    {anchor.card.issueIds.length > 0 && (
                      <span className="tx-locate-item-issues">
                        {anchor.card.issueIds.map(issueChip).join(' ')}
                      </span>
                    )}
                    <span className="tx-locate-item-desc">{anchor.card.summary}</span>
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              className="tx-locate-float"
              aria-label="定位到改动"
              title={`本稿 ${locatable.length} 处改动，点击循环定位，悬停看清单`}
              onClick={cycleLocate}
              onFocus={() => setLocateMenuOpen(true)}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
              </svg>
              改动 {(locateCursor % locatable.length) + 1}/{locatable.length}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
