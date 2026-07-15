import { computeStructuredSectionAnchor } from '@muses/writing-contracts'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import type { EditableField } from './draft-edit-reducer'

export function reanchorSectionIssues(
  issues: readonly MarkerIssue[],
  sectionText: string,
  field: EditableField,
): readonly MarkerIssue[] {
  return issues.map((issue) => {
    // Hook/volume navigate via semanticTarget only — never promote a raw
    // range guess that would silently revive range-tool jump/revise paths.
    if (field === 'pendingHooks' || field === 'volumeMap') return issue

    // `none` is an explicit auditor verdict, not merely a stale coordinate.
    // Preserve it so live rendering never promotes an intentionally unplaced
    // issue into a guessed inline card just because its evidence happens to
    // occur in the current section text.
    if (issue.anchor.matchQuality === 'none') return issue

    return {
      ...issue,
      anchor: computeStructuredSectionAnchor(
        issue.evidence,
        sectionText,
        field,
        issue.anchor,
      ),
    }
  })
}
