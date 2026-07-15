import { computeStructuredSectionAnchor } from '@muses/writing-contracts'
import type {
  BookBibleDraftEditableContent,
  MarkerIssue,
} from '../../../../../shared/ipc-contract'

type EditableField = keyof BookBibleDraftEditableContent

export function mergeAcceptedStreamCandidate(args: {
  readonly field: EditableField
  readonly sectionText: string
  readonly issue: MarkerIssue
  readonly candidate: string
}): string | null {
  const anchor = args.field === 'roles' || args.field === 'bookRules'
    ? computeStructuredSectionAnchor(
        args.issue.evidence,
        args.sectionText,
        args.field,
        args.issue.anchor,
      )
    : args.issue.anchor
  const { charStart, charEnd } = anchor
  if (
    typeof charStart !== 'number' ||
    typeof charEnd !== 'number' ||
    charStart < 0 ||
    charEnd < charStart ||
    charEnd > args.sectionText.length
  ) {
    return null
  }
  return (
    args.sectionText.slice(0, charStart) +
    args.candidate +
    args.sectionText.slice(charEnd)
  )
}
