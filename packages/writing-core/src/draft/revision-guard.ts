import type { AuditIssue } from "@muses/writing-contracts";
import { draftRevision, type PinnedDraft } from "./draft-store.js";
import type { DraftAppliedEdit } from "./edit-tool.js";
import {
  changedParagraphsForStructuralTripwire,
  evaluateStructuralTripwire,
} from "./continuity-patch-guard.js";

export interface DraftRevisionGuardInput {
  readonly parent: PinnedDraft;
  readonly finalText: string;
  readonly selectedIssues: readonly AuditIssue[];
  readonly fixedIssueIds: readonly string[];
  readonly appliedEdits: readonly DraftAppliedEdit[];
  readonly mode: "issue-bundle" | "broad-rewrite";
}

export type DraftRevisionGuardErrorCode =
  | "empty_final_text"
  | "no_change_with_fixed_issues"
  | "fixed_issue_not_selected"
  | "fixed_issue_without_edit"
  | "final_text_not_replayable"
  | "revision_chain_broken"
  | "broad_out_of_scope_change"
  | "structural_tripwire";

export interface DraftRevisionGuardError {
  readonly code: DraftRevisionGuardErrorCode;
  readonly issueId?: string;
  readonly detail: string;
}

export type DraftRevisionGuardResult =
  | {
      readonly status: "passed";
      readonly acceptedIssueIds: readonly string[];
      readonly errors: readonly [];
    }
  | {
      readonly status: "failed";
      readonly acceptedIssueIds: readonly string[];
      readonly errors: readonly DraftRevisionGuardError[];
    };

export function evaluateDraftRevisionGuard(input: DraftRevisionGuardInput): DraftRevisionGuardResult {
  const errors: DraftRevisionGuardError[] = [];
  const selectedIssueIds = new Set(input.selectedIssues.map((issue) => issue.id));
  const acceptedIssueIds = input.fixedIssueIds.filter((issueId) =>
    selectedIssueIds.has(issueId) &&
    input.appliedEdits.some((edit) => isEvidenceEditForIssue(edit, issueId))
  );

  if (input.finalText.trim().length === 0) {
    errors.push({
      code: "empty_final_text",
      detail: "final text is empty",
    });
  }
  if (input.fixedIssueIds.length > 0 && input.finalText === input.parent.text) {
    errors.push({
      code: "no_change_with_fixed_issues",
      detail: "fixed issues were claimed without changing the draft",
    });
  }

  for (const issueId of input.fixedIssueIds) {
    if (!selectedIssueIds.has(issueId)) {
      errors.push({
        code: "fixed_issue_not_selected",
        issueId,
        detail: `fixed issue ${issueId} was not selected by the caller`,
      });
    }
    if (!input.appliedEdits.some((edit) => isEvidenceEditForIssue(edit, issueId))) {
      errors.push({
        code: "fixed_issue_without_edit",
        issueId,
        detail: `fixed issue ${issueId} has no applied edit`,
      });
    }
  }

  const chainError = revisionChainError(input.parent, input.finalText, input.appliedEdits);
  if (chainError !== undefined) errors.push(chainError);

  const replayed = replayAppliedEdits(input.parent.text, input.appliedEdits);
  if (replayed !== input.finalText) {
    errors.push({
      code: "final_text_not_replayable",
      detail: "final text does not match parent text replayed with applied edits",
    });
  }

  if (input.mode === "issue-bundle") {
    const broadDamage = broadDamageDetail(input.parent.text, input.finalText, input.appliedEdits);
    if (broadDamage !== undefined) {
      errors.push({
        code: "broad_out_of_scope_change",
        detail: broadDamage,
      });
    }
  }

  const changedParagraphs = changedParagraphsForStructuralTripwire({
    beforeText: input.parent.text,
    afterText: input.finalText,
  });
  const tripwire = evaluateStructuralTripwire({
    beforeText: input.parent.text,
    afterText: input.finalText,
    changedParagraphs,
  });
  if (tripwire !== undefined) {
    errors.push({
      code: "structural_tripwire",
      detail: tripwire,
    });
  }

  if (errors.length === 0) {
    return {
      status: "passed",
      acceptedIssueIds,
      errors: [],
    };
  }
  return {
    status: "failed",
    acceptedIssueIds,
    errors,
  };
}

function isEvidenceEditForIssue(edit: DraftAppliedEdit, issueId: string): boolean {
  return edit.beforeRevision !== edit.afterRevision && edit.operation.issueIds.includes(issueId);
}

function revisionChainError(
  parent: PinnedDraft,
  finalText: string,
  edits: readonly DraftAppliedEdit[],
): DraftRevisionGuardError | undefined {
  let expectedBefore = parent.revision;
  for (const edit of edits) {
    if (edit.beforeRevision !== expectedBefore) {
      return {
        code: "revision_chain_broken",
        detail: `edit ${edit.operation.opId} beforeRevision does not match the previous revision`,
      };
    }
    expectedBefore = edit.afterRevision;
  }
  const last = edits[edits.length - 1];
  if (last !== undefined && draftRevision(finalText) !== last.afterRevision) {
    return {
      code: "revision_chain_broken",
      detail: "final text revision does not match the last applied edit",
    };
  }
  return undefined;
}

function replayAppliedEdits(parentText: string, edits: readonly DraftAppliedEdit[]): string | undefined {
  let text = parentText;
  for (const edit of edits) {
    const { operation } = edit;
    const { charStart, charEnd } = operation.range;
    if (charStart > charEnd || charEnd > text.length) return undefined;
    const oldText = operation.oldText ?? "";
    if (text.slice(charStart, charEnd) !== oldText) return undefined;
    text = text.slice(0, charStart) + (operation.newText ?? "") + text.slice(charEnd);
  }
  return text;
}

function broadDamageDetail(
  parentText: string,
  finalText: string,
  edits: readonly DraftAppliedEdit[],
): string | undefined {
  const parentLength = parentText.length;
  const removedByEdit = edits.map((edit) => edit.operation.oldText?.length ?? 0);
  const addedByEdit = edits.map((edit) => edit.operation.newText?.length ?? 0);
  const totalRemoved = removedByEdit.reduce((sum, removed) => sum + removed, 0);
  const totalAdded = addedByEdit.reduce((sum, added) => sum + added, 0);
  if (
    parentLength >= 80 &&
    removedByEdit.some((removed) => removed > parentLength * 0.35)
  ) {
    return "single edit removed more than 35% of the parent draft";
  }
  if (parentLength >= 80 && totalRemoved > parentLength * 0.45) {
    return "total edits removed more than 45% of the parent draft";
  }
  if (parentLength >= 80 && finalText.length > parentLength * 1.3) {
    return "final text grew above the issue-bundle length upper bound";
  }
  if (parentLength >= 80 && totalAdded > parentLength * 0.45) {
    return "total edits added more than 45% of the parent draft";
  }

  const beforeParagraphCount = paragraphCount(parentText);
  const afterParagraphCount = paragraphCount(finalText);
  if (afterParagraphCount < Math.max(1, Math.ceil(beforeParagraphCount * 0.85))) {
    return "paragraph count dropped below the issue-bundle lower bound";
  }
  if (afterParagraphCount > Math.max(1, Math.floor(beforeParagraphCount * 1.3))) {
    return "paragraph count grew above the issue-bundle upper bound";
  }
  return undefined;
}

function paragraphCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\n\s*\n/g).length;
}
