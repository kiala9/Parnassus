import { computeStructuredSectionAnchor } from '@muses/writing-contracts'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import { reanchorSemanticMarkerIssue } from '../../../../../shared/semantic-marker-live-reanchor'
import type { WorkshopSectionId } from '../../../../../shared/bookbible-draft-content'

/**
 * Live-align section issues for rendering.
 * - storyFrame / roles / bookRules: range evidence reanchor
 * - pendingHooks / volumeMap / codexEntries: shared semantic remint (project
 *   reminted issue so rail / hover / Codex panel all see the same provenance)
 */
export function reanchorSectionIssues(
  issues: readonly MarkerIssue[],
  sectionText: string,
  field: WorkshopSectionId,
  markerSourceText: string = sectionText,
): readonly MarkerIssue[] {
  return issues.map((issue) => {
    if (
      field === 'pendingHooks'
      || field === 'volumeMap'
      || field === 'codexEntries'
    ) {
      const live = reanchorSemanticMarkerIssue({
        issue,
        sectionText,
        markerSourceText,
      })
      if (live.status === 'unavailable') return issue
      return live.issue
    }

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
