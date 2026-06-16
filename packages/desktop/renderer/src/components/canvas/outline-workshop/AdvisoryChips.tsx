import type { AdvisoryChip } from './derive-node-state.js'

interface AdvisoryChipsProps {
  readonly chips: readonly AdvisoryChip[]
  readonly onChipClick?: (chip: AdvisoryChip) => void
}

export function AdvisoryChips({ chips, onChipClick }: AdvisoryChipsProps) {
  if (chips.length === 0) return null
  const allDone = chips.every((c) => c.done)

  if (allDone) {
    return (
      <div className="ow-advisory">
        <span className="ow-advisory-done">创作就绪</span>
      </div>
    )
  }

  return (
    <div className="ow-advisory">
      {chips.map((chip) => (
        <button
          key={chip.id}
          className={`ow-advisory-chip${chip.done ? ' done' : ''}`}
          onClick={() => onChipClick?.(chip)}
          title={chip.label}
        >
          <span aria-hidden="true">{chip.done ? '✓' : '○'}</span>
          <span>{chip.label}</span>
        </button>
      ))}
    </div>
  )
}
