import type { SectionRevisionChange } from '../../../../../shared/ipc-contract'

/**
 * Validate that each change hunk matches the baseline string at [from, to).
 * Mirrors the CM6 rewrite guard in SectionAnnotationEditor.
 */
export function changesMatchBaseline(
  value: string,
  changes: readonly SectionRevisionChange[],
): boolean {
  let previousTo = 0
  return changes.every((change, index) => {
    const { from, to, oldText } = change
    if (
      !Number.isInteger(from)
      || !Number.isInteger(to)
      || from < 0
      || to < from
      || to > value.length
      || (index > 0 && from < previousTo)
    ) {
      return false
    }
    previousTo = to
    return from === to
      ? oldText.length === 0
      : value.slice(from, to) === oldText
  })
}

/**
 * Apply baseline-localised change hunks to produce the full revised source.
 * Returns null when the hunks do not match the baseline (fail closed).
 */
export function applySectionRevisionChanges(
  baseline: string,
  changes: readonly SectionRevisionChange[],
): string | null {
  if (changes.length === 0) return baseline
  if (!changesMatchBaseline(baseline, changes)) return null
  let result = baseline
  for (let index = changes.length - 1; index >= 0; index -= 1) {
    const change = changes[index]!
    result = `${result.slice(0, change.from)}${change.newText}${result.slice(change.to)}`
  }
  return result
}
