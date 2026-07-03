import { useRef, useState, type MutableRefObject } from 'react'
import { RsTabs, type RsTab } from '../RsTabs.js'
import { useBoardsEvents } from './boards/use-boards-events.js'
import { useRunTabsContext } from '../../../hooks/use-run-tabs.js'
import { emitRendererRunPurged } from '../../../utils/run-purge-notification.js'
import { BoardsTranscript, type FaultSurfaceInfo } from './boards/BoardsTranscript.js'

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
  // Fault chip (vune v4.1 层1): surface lifted from the boards shell of the
  // active run; the ref opens that shell's incident modal from up here.
  const [faultSurface, setFaultSurface] = useState<FaultSurfaceInfo | null>(null)
  const openFaultModalRef = useRef<(() => void) | null>(null)

  if (runTabs.length === 0 || !activeRunId) {
    return <div className="rs-empty">尚无运行 · 在 Composer 开始写章，或从 Session History 选择历史运行</div>
  }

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
  const active = runTabs.find((tab) => tab.runId === activeRunId)

  if (!active) {
    return <div className="rs-empty">尚无运行 · 在 Composer 开始写章，或从 Session History 选择历史运行</div>
  }

  return (
    <>
      <RsTabs
        tabs={tabs}
        activeId={activeRunId}
        onSelect={setActiveRun}
        onClose={closeRun}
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
      <ActiveRun
        runId={activeRunId}
        {...(isForeignTab(active) ? { bookId: active.bookId } : {})}
        live={active.status === 'running'}
        onPurged={() => closeRun(activeRunId)}
        onFaultSurfaceChange={setFaultSurface}
        openFaultModalRef={openFaultModalRef}
      />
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
      await retryStagedStage(runId)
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
      await resumeStagedRun(runId)
    } finally {
      setResuming(false)
    }
  }

  const release = async (): Promise<void> => {
    setReleasing(true)
    try {
      const releaseStagedStage = window.muses?.pipeline.releaseStagedStage
      if (!releaseStagedStage) return
      await releaseStagedStage(runId)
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
