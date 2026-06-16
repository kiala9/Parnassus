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

  // Without a click handler the chip is a static status indicator, not
  // an actionable target — render as a span so it doesn't suggest a
  // jump-to-fill flow that isn't wired yet (Batch 5 will pass
  // onChipClick).
  return (
    <div className="ow-advisory">
      {chips.map((chip) => {
        const content = (
          <>
            <span aria-hidden="true">{chip.done ? '✓' : '○'}</span>
            <span>{chip.label}</span>
          </>
        )
        const className = `ow-advisory-chip${chip.done ? ' done' : ''}${onChipClick ? '' : ' is-static'}`
        return onChipClick ? (
          <button
            key={chip.id}
            type="button"
            className={className}
            onClick={() => onChipClick(chip)}
            title={chip.label}
          >
            {content}
          </button>
        ) : (
          <span
            key={chip.id}
            className={className}
            title={chip.label}
            role="status"
          >
            {content}
          </span>
        )
      })}
    </div>
  )
}
