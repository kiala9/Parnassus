import { diffChars } from 'diff'
import type { SectionRevisionChange } from './ipc-contract'

/**
 * Build non-overlapping baseline-localised change hunks for display only.
 * The coordinator's scratch and ordered DraftAppliedEdit chain remain truth.
 */
export function projectSectionRevisionChanges(
  baseline: string,
  revised: string,
): SectionRevisionChange[] {
  if (baseline === revised) return []

  const changes: SectionRevisionChange[] = []
  let baselineOffset = 0
  let pending: Omit<SectionRevisionChange, 'id'> | null = null

  const flush = (): void => {
    if (!pending) return
    changes.push({ id: `change-${changes.length + 1}`, ...pending })
    pending = null
  }

  for (const part of diffChars(baseline, revised)) {
    if (!part.added && !part.removed) {
      flush()
      baselineOffset += part.value.length
      continue
    }
    if (!pending) {
      pending = {
        from: baselineOffset,
        to: baselineOffset,
        oldText: '',
        newText: '',
      }
    }
    if (part.removed) {
      pending.oldText += part.value
      baselineOffset += part.value.length
      pending.to = baselineOffset
    } else {
      pending.newText += part.value
    }
  }
  flush()
  return changes
}
