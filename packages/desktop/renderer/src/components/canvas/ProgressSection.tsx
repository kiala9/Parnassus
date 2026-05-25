import { useState } from 'react'
import { IconCheck, IconChevron } from '../icons'

export interface ProgressSectionProps {
  phases: readonly string[]
  currentPhaseIndex: number
  phaseLabels: Record<string, string>
}

export function ProgressSection({
  phases,
  currentPhaseIndex,
  phaseLabels,
}: ProgressSectionProps) {
  const [collapsed, setCollapsed] = useState(false)
  const ratio = `${Math.max(0, currentPhaseIndex + 1)}/${phases.length}`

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
            const isPast = i < currentPhaseIndex
            const isCurrent = i === currentPhaseIndex
            const cls = isPast
              ? 'prs-phase prs-phase-done'
              : isCurrent
                ? 'prs-phase prs-phase-current'
                : 'prs-phase prs-phase-pending'
            return (
              <li key={p} className={cls}>
                <span className="prs-phase-icon">
                  {isPast ? (
                    <IconCheck size={11} />
                  ) : isCurrent ? (
                    <span className="prs-phase-dot" />
                  ) : (
                    <span className="prs-phase-pending-dot" />
                  )}
                </span>
                <span className="prs-phase-label">{phaseLabels[p] ?? p}</span>
                {isCurrent && <span className="prs-phase-pill">进行中</span>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
