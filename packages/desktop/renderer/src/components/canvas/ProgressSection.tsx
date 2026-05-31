import { useState } from 'react'
import { IconCheck, IconChevron } from '../icons'

export interface ProgressSectionProps {
  phases: readonly string[]
  currentPhaseIndex: number
  phaseLabels: Record<string, string>
  /**
   * P5-4: per-phase cost attribution. Keys typed loosely (Record<string,
   * number>) here because the phase list passed in is already string-
   * typed by the drawer (PHASES_ORDER is `readonly string[]`). Missing
   * entry → em-dash; 0 → $0.0000; > 0 → $0.0xxx 4-decimal. Omit prop
   * entirely → no cost column at all (back-compat for other callers).
   */
  costByPhase?: Partial<Record<string, number>>
  onPhaseSelect?: (phase: string) => void
  active?: boolean
  /**
   * Only these phases get a clickable jump button; the rest render as plain
   * rows. Gate phases have no transcript anchor to scroll to, so jumping
   * there would silently no-op. Pass the shared CONTENT_PHASES set from
   * run-view.ts. Omit → every row is jumpable (back-compat).
   */
  jumpablePhases?: ReadonlySet<string>
}

function formatPhaseCost(value: number | undefined): string {
  if (value === undefined) return '—'
  return '$' + value.toFixed(4)
}

export function ProgressSection({
  phases,
  currentPhaseIndex,
  phaseLabels,
  costByPhase,
  onPhaseSelect,
  active = true,
  jumpablePhases,
}: ProgressSectionProps) {
  const [collapsed, setCollapsed] = useState(false)
  const ratio = `${Math.max(0, currentPhaseIndex + 1)}/${phases.length}`
  const showCost = costByPhase !== undefined

  return (
    <section className={`prs-section${collapsed ? ' prs-collapsed' : ''}`}>
      <button
        type="button"
        className="prs-header"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
      >
        <span className={`prs-chevron${collapsed ? '' : ' prs-chevron-open'}`}>
          <IconChevron size={14} />
        </span>
        <span className="prs-title">进度</span>
        <span className="prs-ratio">{ratio}</span>
      </button>
      {!collapsed && (
        <ul className="prs-body">
          {phases.map((p, i) => {
            const isPast = active ? i < currentPhaseIndex : i <= currentPhaseIndex
            const isCurrent = active && i === currentPhaseIndex
            const cls = isPast
              ? 'prs-phase prs-phase-done'
              : isCurrent
                ? 'prs-phase prs-phase-current'
                : 'prs-phase prs-phase-pending'
            const label = phaseLabels[p] ?? p
            const row = (
              <>
                <span className="prs-phase-icon">
                  {isPast ? (
                    <IconCheck size={11} />
                  ) : isCurrent ? (
                    <span className="prs-phase-dot" />
                  ) : (
                    <span className="prs-phase-pending-dot" />
                  )}
                </span>
                <span className="prs-phase-label">{label}</span>
                {isCurrent && <span className="prs-phase-pill">进行中</span>}
                {showCost && (
                  <span className="prs-phase-cost">{formatPhaseCost(costByPhase![p])}</span>
                )}
              </>
            )
            const jumpable =
              onPhaseSelect != null && (jumpablePhases == null || jumpablePhases.has(p))
            return (
              <li key={p} className={cls}>
                {jumpable ? (
                  <button
                    type="button"
                    className="prs-phase-jump"
                    aria-label={`跳转到 ${label}`}
                    onClick={() => onPhaseSelect!(p)}
                  >
                    {row}
                  </button>
                ) : row}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
