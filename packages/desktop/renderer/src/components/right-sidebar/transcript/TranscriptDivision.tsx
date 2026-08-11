import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { RsTabs, type RsTab } from '../RsTabs.js'
import { useBoardsEvents } from './boards/use-boards-events.js'
import { useRunTabsContext } from '../../../hooks/use-run-tabs.js'
import { AUDIT_TAB_ID, useWorkshopAuditTab } from '../../../hooks/useWorkshopAuditTab.js'
import {
  FOUNDATION_WEAK_LINKS_TAB_ID,
  useFoundationWeakLinksTab,
} from '../../../hooks/useFoundationWeakLinksTab.js'
import { emitRendererRunPurged } from '../../../utils/run-purge-notification.js'
import { BoardsTranscript, type FaultSurfaceInfo } from './boards/BoardsTranscript.js'
import { IconEye, IconTarget } from '../../icons'

function pad4(value: number): string {
  return String(value).padStart(4, '0')
}

function hhmm(epochMs: number): string {
  const date = new Date(epochMs)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function isTakeoverGatePhase(phase: string | undefined): boolean {
  return phase === 'awaiting_decisions' || phase === 'awaiting_continuity_acceptance'
}

function requestStagedTakeover(chapter: number): void {
  window.dispatchEvent(new CustomEvent('parnassus:takeover-staged-run', {
    detail: { chapter },
  }))
}

export function TranscriptDivision({ currentBookId }: { currentBookId?: string }) {
  const { runTabs, activeRunId, setActiveRun, closeRun } = useRunTabsContext()
  const audit = useWorkshopAuditTab()
  const weakLinks = useFoundationWeakLinksTab()
  const hostFocusRef = useRef(false)
  const emptyRef = useRef<HTMLDivElement | null>(null)
  // Fault chip (vune v4.1 层1): surface lifted from the boards shell of the
  // active run; the ref opens that shell's incident modal from up here.
  const [faultSurface, setFaultSurface] = useState<FaultSurfaceInfo | null>(null)
  const openFaultModalRef = useRef<(() => void) | null>(null)

  // SP-K T7: foreign-book tabs (background runs / kanban deep links) get a
  // marker and their reads scoped to their own book's archive. Degrades to
  // "everything is local" when currentBookId is unknown (hide-on-undef).
  const isForeignTab = (tab: { bookId: string }): boolean =>
    Boolean(currentBookId)
    && Boolean(tab.bookId)
    && tab.bookId !== 'scratch'
    && tab.bookId !== currentBookId

  const tabs: RsTab[] = runTabs.map((tab) => ({
    id: tab.runId,
    title: `第 ${pad4(tab.chapter)} 章 · ${hhmm(tab.startedAt)}`,
    ...(tab.status === 'staged' || tab.status === 'errored'
      ? { icon: <span className="rs-tab-fault" aria-hidden /> }
      : {}),
    ...(isForeignTab(tab)
      ? { badge: <span className="rs-tab-book" title={`所属书：${tab.bookId}`}>外书</span> }
      : {}),
  }))
  if (audit.tab) {
    tabs.push({ id: AUDIT_TAB_ID, title: audit.tab.title, icon: <IconEye size={11} /> })
  }
  if (weakLinks.tab) {
    tabs.push({ id: FOUNDATION_WEAK_LINKS_TAB_ID, title: weakLinks.tab.title, icon: <IconTarget size={11} /> })
  }
  const showStrip = runTabs.length > 0 || audit.tab !== null || weakLinks.tab !== null
  const stripActiveId = audit.active
    ? AUDIT_TAB_ID
    : weakLinks.active
      ? FOUNDATION_WEAK_LINKS_TAB_ID
      : (activeRunId ?? (audit.tab ? AUDIT_TAB_ID : FOUNDATION_WEAK_LINKS_TAB_ID))
  const active = runTabs.find((tab) => tab.runId === activeRunId)

  const handleSelect = (id: string): void => {
    if (id === AUDIT_TAB_ID) {
      weakLinks.deactivate()
      audit.activate()
      return
    }
    if (id === FOUNDATION_WEAK_LINKS_TAB_ID) {
      audit.deactivate()
      weakLinks.activate()
      return
    }
    audit.deactivate()
    weakLinks.deactivate()
    setActiveRun(id)
  }

  // ONE restoration owner (review R4-1): every close path — strip ×, run-tab
  // switch-away closes nothing, Workshop-unmount closeTab() — funnels through
  // the tab non-null→null effect below, which runs AFTER React commits the
  // removal. No synchronous restoration branch exists, so a synchronous rAF
  // test stub cannot observe pre-commit DOM.
  const restoreNeededRef = useRef(false)

  const handleClose = (id: string): void => {
    if (id === AUDIT_TAB_ID) {
      // Tab-BUTTON focus is only reachable through the strip's × — flag it
      // BEFORE the button unmounts (× uses mousedown preventDefault, so
      // activeElement still tells the truth). Restoration itself happens in
      // the effect, post-commit.
      const ae = document.activeElement
      restoreNeededRef.current =
        stripActiveId === AUDIT_TAB_ID &&
        ae instanceof HTMLElement &&
        ae.closest('.rs-tab')?.classList.contains('rs-tab-active') === true
      audit.closeTab()
      return
    }
    if (id === FOUNDATION_WEAK_LINKS_TAB_ID) {
      weakLinks.closeTab()
      return
    }
    closeRun(id)
  }

  // Fires on EVERY close path, including Workshop-unmount cleanup that calls
  // closeTab() directly and bypasses handleClose (review R3-A3). Removing a
  // focused subtree emits no blur event, so hostFocusRef still tells the truth.
  const prevTabRef = useRef(audit.tab)
  useEffect(() => {
    const hadTab = prevTabRef.current !== null
    prevTabRef.current = audit.tab
    if (!hadTab || audit.tab !== null) return
    const shouldRestore = hostFocusRef.current || restoreNeededRef.current
    hostFocusRef.current = false
    restoreNeededRef.current = false
    if (!shouldRestore) return
    requestAnimationFrame(() => {
      // Two-branch fallback (spec §9.5) — the effect runs post-commit, so
      // .rs-tab-active is already the surviving run tab (or the strip is gone):
      const runTabBtn = document.querySelector<HTMLElement>('.rs-tab.rs-tab-active')
      if (runTabBtn) runTabBtn.focus()
      else emptyRef.current?.focus()
    })
  }, [audit.tab])

  return (
    <>
      {showStrip && (
        <RsTabs
          tabs={tabs}
          activeId={stripActiveId}
          onSelect={handleSelect}
          onClose={handleClose}
          onAdd={() => {}}
          allowEmpty
          showAdd={false}
          trailing={faultSurface ? (
            <button
              type="button"
              className={`tx-fault-chip${faultSurface.kind === 'errored' ? ' is-fail' : ''}${faultSurface.active ? '' : ' is-quiet'}`}
              title="查看事故历史"
              aria-label={`事故 ${faultSurface.count} 次 · 查看历史`}
              onClick={() => openFaultModalRef.current?.()}
            >
              <span className="beacon" />
              {faultSurface.count}
            </button>
          ) : undefined}
        />
      )}
      {active && (
        <div className={`rs-keepalive${audit.active || weakLinks.active ? ' rs-hidden' : ''}`}>
          <ActiveRun
            runId={active.runId}
            {...(isForeignTab(active) ? { bookId: active.bookId } : {})}
            live={active.status === 'running'}
            onPurged={() => closeRun(active.runId)}
            onFaultSurfaceChange={setFaultSurface}
            openFaultModalRef={openFaultModalRef}
          />
        </div>
      )}
      {audit.tab && (
        <div
          ref={audit.registerHost}
          className={`rs-audit-host${audit.active && stripActiveId === AUDIT_TAB_ID ? '' : ' rs-hidden'}`}
          role="region"
          aria-label="架构评审"
          hidden={!(audit.active && stripActiveId === AUDIT_TAB_ID)}
          onFocusCapture={() => { hostFocusRef.current = true }}
          onBlurCapture={(e) => {
            const next = e.relatedTarget
            if (!(next instanceof Node) || !e.currentTarget.contains(next)) {
              hostFocusRef.current = false
            }
          }}
        />
      )}
      {weakLinks.tab && (
        <div
          ref={weakLinks.registerHost}
          className={`rs-audit-host rs-weak-links-host${weakLinks.active && stripActiveId === FOUNDATION_WEAK_LINKS_TAB_ID ? '' : ' rs-hidden'}`}
          role="region"
          aria-label="薄弱环节处置"
          hidden={!(weakLinks.active && stripActiveId === FOUNDATION_WEAK_LINKS_TAB_ID)}
        />
      )}
      {runTabs.length === 0 && !audit.active && !weakLinks.active && (
        <div className="rs-empty" ref={emptyRef} tabIndex={-1}>
          尚无运行 · 在 Composer 开始写章，或从 Session History 选择历史运行
        </div>
      )}
    </>
  )
}

function ActiveRun({
  runId,
  bookId,
  live,
  onPurged,
  onFaultSurfaceChange,
  openFaultModalRef,
}: {
  runId: string
  /** SP-K T7: set only for foreign-book tabs — scopes the archive read. */
  bookId?: string
  live: boolean
  onPurged: () => void
  onFaultSurfaceChange: (surface: FaultSurfaceInfo | null) => void
  openFaultModalRef: MutableRefObject<(() => void) | null>
}) {
  // SP-E T2/T3 single acquisition: the one BoardsView read, passed down to
  // BoardsTranscript (which no longer subscribes itself).
  const view = useBoardsEvents(runId, { live, ...(bookId !== undefined ? { bookId } : {}) })
  const [purging, setPurging] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [resuming, setResuming] = useState(false)
  const [releasing, setReleasing] = useState(false)

  if (!view) {
    return <div className="rs-empty">加载中...</div>
  }

  const purge = async (): Promise<void> => {
    setPurging(true)
    let didPurge = false
    try {
      const purgeStagedRun = window.muses?.pipeline.purgeStagedRun
      if (!purgeStagedRun) return
      const result = await purgeStagedRun(runId)
      emitRendererRunPurged({
        runId,
        chapter: view.chapter,
        purgedRefs: result.purgedRefs,
      })
      didPurge = true
    } finally {
      setPurging(false)
    }
    if (didPurge) onPurged()
  }

  const retry = async (): Promise<void> => {
    setRetrying(true)
    try {
      const retryStagedStage = window.muses?.pipeline.retryStagedStage
      if (!retryStagedStage) return
      await retryStagedStage(runId, view.chapter)
    } finally {
      setRetrying(false)
    }
  }

  const resume = async (): Promise<void> => {
    setResuming(true)
    try {
      if (isTakeoverGatePhase(view.staged?.phase)) {
        requestStagedTakeover(view.chapter)
        return
      }
      const resumeStagedRun = window.muses?.pipeline.resumeStagedRun
      if (!resumeStagedRun) return
      await resumeStagedRun(runId, view.chapter)
    } finally {
      setResuming(false)
    }
  }

  const release = async (): Promise<void> => {
    setReleasing(true)
    try {
      const releaseStagedStage = window.muses?.pipeline.releaseStagedStage
      if (!releaseStagedStage) return
      await releaseStagedStage(runId, view.chapter)
    } finally {
      setReleasing(false)
    }
  }

  return (
    <>
      {!view.recordingComplete && <div className="tx-banner tx-banner-warn">此运行录像不完整</div>}
      {/* v4.1 D6: staged/errored surface via the BoardStrip trailing ticker +
          incident modal — no standalone banner rows. */}
      {view.status === 'aborted' && <div className="tx-banner tx-banner-warn">已中止</div>}
      <BoardsTranscript
        runId={runId}
        live={live}
        view={view}
        faultControls={{
          resume: () => { void resume() },
          release: () => { void release() },
          retry: () => { void retry() },
          purge: () => { void purge() },
          resuming,
          releasing,
          retrying,
          purging,
        }}
        onFaultSurfaceChange={onFaultSurfaceChange}
        openFaultModalRef={openFaultModalRef}
      />
    </>
  )
}
