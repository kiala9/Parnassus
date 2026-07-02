import { useRef, useState, type MutableRefObject } from 'react'
import { IconCheck, IconPlay, IconRetry, IconTrash } from '../../icons.js'
import { RsTabs, type RsTab } from '../RsTabs.js'
import { useRunEvents } from '../../../hooks/use-run-events.js'
import { useBoardsEvents } from './boards/use-boards-events.js'
import { useRunTabsContext } from '../../../hooks/use-run-tabs.js'
import { useBoardsMode } from '../../../contexts/boards-mode.js'
import { emitRendererRunPurged } from '../../../utils/run-purge-notification.js'
import { BoardsTranscript, type FaultSurfaceInfo } from './boards/BoardsTranscript.js'
import { RunTheatre } from './RunTheatre.js'
import type { RunView } from './run-view.js'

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

export function TranscriptDivision() {
  const { runTabs, activeRunId, setActiveRun, closeRun } = useRunTabsContext()
  // Fault chip (vune v4.1 层1): surface lifted from the boards shell of the
  // active run; the ref opens that shell's incident modal from up here.
  const [faultSurface, setFaultSurface] = useState<FaultSurfaceInfo | null>(null)
  const openFaultModalRef = useRef<(() => void) | null>(null)

  if (runTabs.length === 0 || !activeRunId) {
    return <div className="rs-empty">尚无运行 · 在 Composer 开始写章，或从 Session History 选择历史运行</div>
  }

  const tabs: RsTab[] = runTabs.map((tab) => ({
    id: tab.runId,
    title: `第 ${pad4(tab.chapter)} 章 · ${hhmm(tab.startedAt)}`,
    ...(tab.status === 'staged' || tab.status === 'errored'
      ? { icon: <span className="rs-tab-fault" aria-hidden /> }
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
  live,
  onPurged,
  onFaultSurfaceChange,
  openFaultModalRef,
}: {
  runId: string
  live: boolean
  onPurged: () => void
  onFaultSurfaceChange: (surface: FaultSurfaceInfo | null) => void
  openFaultModalRef: MutableRefObject<(() => void) | null>
}) {
  const boardsMode = useBoardsMode()
  // SP-E T2 single acquisition: boards mode reads the BoardsView acquired here
  // (passed down to BoardsTranscript); the legacy RunView hook survives only
  // for the theatre branch and retires with it (T3/T4).
  const legacyView = useRunEvents(boardsMode ? null : runId, { live })
  const boardsView = useBoardsEvents(boardsMode ? runId : null, { live })
  const view = boardsMode ? boardsView : legacyView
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
      {/* v4.1 D6: in boards mode the staged/errored banner rows retire — the
          BoardStrip trailing ticker + incident modal take over. Theatre mode
          (no BoardStrip row) keeps the standalone banners as the fallback. */}
      {view.status === 'staged' && !boardsMode && legacyView && (
        <StagedRunBanner
          view={legacyView}
          purging={purging}
          retrying={retrying}
          resuming={resuming}
          releasing={releasing}
          onPurge={purge}
          onRetry={retry}
          onResume={resume}
          onRelease={release}
        />
      )}
      {view.status === 'aborted' && <div className="tx-banner tx-banner-warn">已中止</div>}
      {view.status === 'errored' && !boardsMode && <div className="tx-banner tx-banner-err">运行出错</div>}
      {boardsMode
        ? (
          <BoardsTranscript
            runId={runId}
            live={live}
            view={boardsView}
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
        )
        : legacyView && <RunTheatre view={legacyView} live={live} />}
    </>
  )
}

function StagedRunBanner({
  view,
  purging,
  retrying,
  resuming,
  releasing,
  onPurge,
  onRetry,
  onResume,
  onRelease,
}: {
  view: RunView
  purging: boolean
  retrying: boolean
  resuming: boolean
  releasing: boolean
  onPurge: () => Promise<void>
  onRetry: () => Promise<void>
  onResume: () => Promise<void>
  onRelease: () => Promise<void>
}) {
  const staged = view.staged
  const message = staged?.message ? ` · ${staged.message}` : ''
  const phase = staged?.phase ? ` · ${staged.phase}` : ''
  const isGateRecovery = Boolean(staged?.recoverable && isTakeoverGatePhase(staged.phase))
  const canResume = isGateRecovery || (staged?.availableActions.includes('resume') ?? false)
  const canRelease = staged?.availableActions.includes('release') ?? false
  const canRetry = staged?.availableActions.includes('retry') ?? false
  const canPurge = staged?.availableActions.includes('purge') ?? true
  const resumeLabel = isGateRecovery ? '恢复决策' : '继续'
  const resumeBusyLabel = isGateRecovery ? '恢复中' : '继续中'

  return (
    <div className="tx-banner tx-banner-staged">
      <span className="tx-banner-main">已暂存{phase}{message}</span>
      {canResume && (
        <button
          type="button"
          className="tx-banner-action"
          aria-label={isGateRecovery ? '恢复决策面板' : '继续生成'}
          title={isGateRecovery ? '恢复决策面板' : '继续生成（续写未完成内容）'}
          disabled={resuming}
          onClick={() => { void onResume() }}
        >
          <IconPlay size={12} />
          <span>{resuming ? resumeBusyLabel : resumeLabel}</span>
        </button>
      )}
      {canRelease && (
        <button
          type="button"
          className="tx-banner-action"
          aria-label="放行草稿"
          title="放行：接受当前草稿并继续后续阶段"
          disabled={releasing}
          onClick={() => { void onRelease() }}
        >
          <IconCheck size={12} />
          <span>{releasing ? '放行中' : '放行'}</span>
        </button>
      )}
      {canRetry && (
        <button
          type="button"
          className="tx-banner-action"
          aria-label="重试当前阶段"
          title="重试当前阶段"
          disabled={retrying}
          onClick={() => { void onRetry() }}
        >
          <IconRetry size={12} />
          <span>{retrying ? '重试中' : '重试'}</span>
        </button>
      )}
      {canPurge && (
        <button
          type="button"
          className="tx-banner-action"
          aria-label="清除暂存运行"
          title="清除暂存运行"
          disabled={purging}
          onClick={() => { void onPurge() }}
        >
          <IconTrash size={12} />
          <span>{purging ? '清除中' : '清除'}</span>
        </button>
      )}
    </div>
  )
}
