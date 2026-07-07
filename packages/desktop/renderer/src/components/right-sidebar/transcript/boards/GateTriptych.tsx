import type { useRunGateFor } from '../../../../contexts/run-gate-store'
import type { BoardsView } from './boards-view'

/** TBO Ship5 T1 — 裁决台三联卡, an LCD screen segment (vdk-lcd-bar: the A1-A5
 *  dot-matrix material at triptych height). One cell per gate — 连戏 / 影评人 /
 *  穿帮 — pixel-font figure + status beacon; clicking scrolls the pane to the
 *  gate's card ([data-vdk-anchor]), disabled when no card is on the board.
 *  Read-only consumer of the SP-B gate store: never resolves anything. */

type RunGateState = ReturnType<typeof useRunGateFor>['state']

export type TriptychTarget = 'continuity' | 'critic' | 'conflict'

export interface TriptychCell {
  key: TriptychTarget
  label: string
  /** Pixel-font figure on the LED face ('—' when nothing to show). */
  value: string
  /** Status word under the figure; null hides the status row. */
  sub: string | null
  tone: 'blocked' | 'live' | 'watch' | 'idle'
  enabled: boolean
}

function continuityPendingCount(pending: unknown): number {
  if (pending == null) return 0
  return Array.isArray(pending) ? pending.length : 1
}

/** Pure cell derivation — split out for tests. */
export function triptychCells(
  view: BoardsView,
  state: RunGateState | null,
  live: boolean,
): TriptychCell[] {
  const pendingCount = continuityPendingCount(state?.continuityGate?.pending)
  const continuity: TriptychCell = {
    key: 'continuity',
    label: '连戏',
    value: String(pendingCount),
    sub: pendingCount > 0 ? '阻塞' : null,
    tone: pendingCount > 0 ? 'blocked' : 'idle',
    enabled: pendingCount > 0,
  }

  const auditorRunning =
    live && view.review.blocks.some((b) => b.agent === 'auditor' && b.running)
  const freshScore = [...view.review.audits]
    .filter((c) => !c.stale)
    .sort((a, b) => b.seq - a.seq)[0]?.report.overallScore
  const gateScore = state?.reviseGate?.auditReport.overallScore
  const critic: TriptychCell = state?.reviseGate
    ? {
        key: 'critic',
        label: '影评人',
        value: String(gateScore ?? freshScore ?? '—'),
        sub: '待裁决',
        tone: 'blocked',
        enabled: true,
      }
    : auditorRunning
      ? { key: 'critic', label: '影评人', value: freshScore !== undefined ? String(freshScore) : '··', sub: '进行中', tone: 'live', enabled: false }
      : {
          key: 'critic',
          label: '影评人',
          value: freshScore !== undefined ? String(freshScore) : '—',
          sub: null,
          tone: 'idle',
          enabled: false,
        }

  const conflictCount = state?.storyConflictWarnings?.length ?? 0
  const conflict: TriptychCell = {
    key: 'conflict',
    label: '穿帮',
    value: String(conflictCount),
    sub: conflictCount > 0 ? '待看' : null,
    tone: conflictCount > 0 ? 'watch' : 'idle',
    enabled: conflictCount > 0,
  }

  return [continuity, critic, conflict]
}

function navigate(cellEl: HTMLElement, target: TriptychTarget): void {
  const pane = cellEl.closest('.tx-board-pane') ?? document
  const card = pane.querySelector(`[data-vdk-anchor="${target}"]`)
  card?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
}

export function GateTriptych({ view, state, live }: {
  view: BoardsView
  state: RunGateState | null
  live: boolean
}) {
  const cells = triptychCells(view, state, live)
  // Nothing lit anywhere (no gate, no counts, no score) → no dead screen.
  if (cells.every((c) => c.tone === 'idle') && cells.find((c) => c.key === 'critic')!.value === '—') {
    return null
  }
  return (
    <div className="vdk-lcd-bar vdk-triptych" role="group" aria-label="裁决台">
      {cells.map((cell) => (
        <button
          key={cell.key}
          type="button"
          className={`vdk-trip-cell is-${cell.tone}`}
          disabled={!cell.enabled}
          aria-label={`${cell.label} ${cell.value}${cell.sub ? ` · ${cell.sub}` : ''}`}
          onClick={(e) => navigate(e.currentTarget, cell.key)}
        >
          <span className="vdk-trip-label">{cell.label}</span>
          <span className="vdk-trip-value">{cell.value}</span>
          <span className="vdk-trip-sub">
            {cell.sub && cell.tone !== 'live' && <span className="vdk-trip-dot" aria-hidden="true" />}
            {cell.sub && cell.tone === 'live' ? (
              <>
                <span className="tx-lcd-wave" aria-hidden="true">
                  {[...cell.sub].map((ch, i) => (
                    <span key={i}>{ch}</span>
                  ))}
                </span>
              </>
            ) : (
              cell.sub
            )}
          </span>
        </button>
      ))}
    </div>
  )
}
