import type { AdvisoryChip } from './derive-node-state.js'

interface AdvisoryChipsProps {
  readonly chips: readonly AdvisoryChip[]
  readonly onChipClick?: (chip: AdvisoryChip) => void
  /**
   * Per-chip click predicate. Returns true when clicking that chip
   * would land somewhere useful. When false, the chip stays visible
   * (advisory bar still has to show the missing-prereq state) but
   * renders as a static span so it doesn't ship as a clickable
   * no-op. Defaults to "every chip is clickable when onChipClick is
   * set", preserving Batch 1 behavior.
   */
  readonly isClickable?: (chip: AdvisoryChip) => boolean
}

export function AdvisoryChips({ chips, onChipClick, isClickable }: AdvisoryChipsProps) {
  if (chips.length === 0) return null
  const allDone = chips.every((c) => c.done)

  if (allDone) {
    return (
      <div className="ow-advisory">
        <span className="ow-advisory-done">创作就绪</span>
      </div>
    )
  }

  // Per-chip clickability:
  // - no onChipClick prop → every chip is static (Batch 1 contract).
  // - onChipClick set but isClickable(chip) === false → that chip is
  //   visible as advisory state but renders as a static span so a
  //   user can't click a chip whose target doesn't exist yet.
  return (
    <div className="ow-advisory">
      {chips.map((chip) => {
        const content = (
          <>
            <span aria-hidden="true">{chip.done ? '✓' : '○'}</span>
            <span>{chip.label}</span>
          </>
        )
        const chipClickable = onChipClick != null && (isClickable?.(chip) ?? true)
        const className = `ow-advisory-chip${chip.done ? ' done' : ''}${chipClickable ? '' : ' is-static'}`
        return chipClickable ? (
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
