import { RsTabs, type RsTab } from '../RsTabs.js'
import { useRunEvents } from '../../../hooks/use-run-events.js'
import { useRunTabsContext } from '../../../hooks/use-run-tabs.js'
import { RunTheatre } from './RunTheatre.js'

function pad4(value: number): string {
  return String(value).padStart(4, '0')
}

function hhmm(epochMs: number): string {
  const date = new Date(epochMs)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function TranscriptDivision() {
  const { runTabs, activeRunId, setActiveRun, closeRun } = useRunTabsContext()

  if (runTabs.length === 0 || !activeRunId) {
    return <div className="rs-empty">尚无运行 · 在 Composer 开始写章，或从 Session History 选择历史运行</div>
  }

  const tabs: RsTab[] = runTabs.map((tab) => ({
    id: tab.runId,
    title: `第 ${pad4(tab.chapter)} 章 · ${hhmm(tab.startedAt)}`,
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
      />
      <ActiveRun runId={activeRunId} live={active.status === 'running'} />
    </>
  )
}

function ActiveRun({ runId, live }: { runId: string; live: boolean }) {
  const view = useRunEvents(runId, { live })

  if (!view) {
    return <div className="rs-empty">加载中...</div>
  }

  return (
    <>
      {!view.recordingComplete && <div className="tx-banner tx-banner-warn">此运行录像不完整</div>}
      {view.status === 'aborted' && <div className="tx-banner tx-banner-warn">已中止</div>}
      {view.status === 'errored' && <div className="tx-banner tx-banner-err">运行出错</div>}
      <RunTheatre view={view} live={live} />
    </>
  )
}
