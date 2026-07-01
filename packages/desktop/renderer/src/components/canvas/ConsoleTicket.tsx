import type { RunState } from '../../hooks/use-begin-chapter'
import { IconX } from '../icons'
import { buildStations } from './build-stations'
import { ConsoleStations } from './ConsoleStations'
import { ConsoleSources } from './ConsoleSources'

import { ConsoleCredit } from './ConsoleCredit'

// SP-C Ship 2 — 放映券 Ticket. A punch-card chrome (ADMIT ONE stub, elapsed +
// abort header, 7-hole progress) wrapping <ConsoleStations> + <PipelineCounters>
// + <ConsoleSources>. idle → blank state (未有排场).
//
// Ship 5: the station rows now render via the self-contained <ConsoleStations>
// (角色名 + 放映中 stamp + live timer) instead of the shared <ProgressSection> —
// ProgressSection and the (Ship-3-retiring) drawer stay untouched; the
// duplication evaporates when Ship 3 kills the drawer.

const STATUS_LABEL: Partial<Record<RunState['status'], string>> = {
  running: '运行中',
  'awaiting-revise-decision': '待裁决',
  aborting: '取消中',
  completed: '已完成',
  errored: '出错',
  aborted: '已中止',
  staged: '已暂存',
}

export function ConsoleTicket({
  state,
  onAbort,
  onOpenRouting = () => {},
}: {
  state: RunState
  onAbort: () => void
  onOpenRouting?: () => void
}) {
  // Blank state — no run in flight. The 导演署名·预设 idle entry is Ship 4.
  if (state.status === 'idle') {
    return (
      <div className="cc-ticket">
        <div className="cc-blank">
          <span className="cc-reel" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6}>
              <circle cx="12" cy="12" r="9" />
              <circle cx="12" cy="12" r="2.4" />
              <circle cx="12" cy="6.4" r="1.1" />
              <circle cx="12" cy="17.6" r="1.1" />
              <circle cx="6.4" cy="12" r="1.1" />
              <circle cx="17.6" cy="12" r="1.1" />
            </svg>
          </span>
          <span className="cc-admit2">ADMIT ONE</span>
          <div className="cc-bt">未有排场</div>
          <div className="cc-bs">No Showtime</div>
          <div className="cc-bhint">
            开始一章生成，这里会亮起本场放映券。
            <br />
            开演前可先在下方<b>设本片班底</b>。
          </div>
        </div>
        <ConsoleCredit onOpenRouting={onOpenRouting} />
      </div>
    )
  }

  const isActive =
    state.status === 'running' ||
    state.status === 'awaiting-revise-decision' ||
    state.status === 'aborting'
  const aborting = state.status === 'aborting'
  const stations = buildStations(state)
  const currentIdx = stations.findIndex((s) => s.phases.includes(state.phase))
  const doneCount = currentIdx < 0 ? 0 : currentIdx + 1
  const statusLabel = STATUS_LABEL[state.status] ?? state.status

  return (
    <>
    <div className="cc-ticket">
      <div className="cc-tk-head">
        <span className="cc-admit">
          ADMIT
          <br />
          ONE
        </span>
        <span className="cc-tk-feat">
          <span className="cc-tk-f">第 {state.chapter ?? '—'} 章</span>
          <span className="cc-tk-s">本章放映 · {statusLabel}</span>
        </span>
        <span className="cc-tk-show">
          <span className="cc-tk-t">{(state.durationMs / 1000).toFixed(1)}s</span>
          {isActive && (
            <button
              type="button"
              className="cc-tk-abort"
              onClick={onAbort}
              disabled={aborting}
              title={aborting ? '取消中…' : '中止'}
              aria-label={aborting ? '取消中' : '中止'}
            >
              <IconX size={12} />
            </button>
          )}
        </span>
      </div>

      <div className="cc-punches">
        <span className="cc-pl">入场</span>
        <span className="cc-holes">
          {stations.map((s, i) => {
            const on = i < doneCount
            const now = i === currentIdx
            return (
              <span
                key={s.id}
                className={`cc-hole${on ? ' on' : ''}${now ? ' now' : ''}`}
                aria-hidden
              />
            )
          })}
        </span>
        <span className="cc-frac">
          <b>{doneCount}</b> / {stations.length}
        </span>
      </div>

      <div className="cc-perf" aria-hidden />

      <ConsoleStations
        stations={stations}
        currentPhase={state.phase}
        costByPhase={state.costByPhase}
        active={isActive}
        liveMs={state.durationMs}
      />

      <ConsoleCredit modelOverride={state.modelOverride} onOpenRouting={onOpenRouting} />
    </div>
    {/* 来源胶卷 is a separate card BELOW the ticket — mockup roll-hd is a sibling
        of .ticket, not inside it. Renders null when there are no sources. */}
    <ConsoleSources sources={state.sources} />
    </>
  )
}
