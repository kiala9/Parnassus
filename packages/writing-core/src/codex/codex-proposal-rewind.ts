/**
 * P9 Transaction/Rewind — pure planner for pending proposal invalidation.
 *
 * The planner performs no IO and never mutates caller-owned proposals. Callers
 * persist the returned writes after the rest of the rewind plan succeeds.
 */
import {
  CodexChangeProposalSchema,
  type CodexChangeProposal,
} from "@muses/writing-contracts";

export interface PlanCodexProposalRewindArgs {
  readonly targetChapter: number;
  readonly current: readonly CodexChangeProposal[];
  /** Deterministic caller-owned timestamp for newly superseded proposals. */
  readonly decidedAt: string;
}

export interface CodexProposalRewindPlan {
  /** Schema-valid proposal updates, ordered by proposal id. */
  readonly writes: readonly CodexChangeProposal[];
}

export class CodexProposalRewindError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "CodexProposalRewindError";
    this.code = code;
  }
}

/**
 * Supersede pending proposals that belong entirely to chapters dropped by a
 * rewind. A proposal spanning multiple source chapters is rejected rather than
 * partially invalidated or assigned to a guessed chapter.
 */
export function planCodexProposalRewind(
  args: PlanCodexProposalRewindArgs,
): CodexProposalRewindPlan {
  validateTargetChapter(args.targetChapter);

  const proposals = args.current.map((proposal, index) =>
    parseProposal(proposal, index)
  );
  const writes: CodexChangeProposal[] = [];

  for (const proposal of proposals) {
    if (proposal.status !== "pending") continue;

    const sourceChapters = new Set(
      proposal.intents.map((intent) => intent.sourceChapter),
    );
    if (sourceChapters.size !== 1) {
      throw new CodexProposalRewindError(
        "ambiguous_source_chapter",
        `Pending proposal ${proposal.id} spans multiple source chapters (${[
          ...sourceChapters,
        ].sort(compareNumber).join(", ")})`,
      );
    }

    const sourceChapter = sourceChapters.values().next().value;
    if (sourceChapter === undefined || sourceChapter <= args.targetChapter) {
      continue;
    }

    writes.push(CodexChangeProposalSchema.parse({
      ...proposal,
      status: "superseded",
      decidedAt: args.decidedAt,
    }));
  }

  return { writes: writes.sort(compareProposalId) };
}

function validateTargetChapter(targetChapter: number): void {
  if (!Number.isInteger(targetChapter) || targetChapter < 0) {
    throw new CodexProposalRewindError(
      "invalid_target_chapter",
      `targetChapter must be a non-negative integer, got ${String(targetChapter)}`,
    );
  }
}

function parseProposal(
  proposal: CodexChangeProposal,
  index: number,
): CodexChangeProposal {
  try {
    return CodexChangeProposalSchema.parse(proposal);
  } catch (error) {
    throw new CodexProposalRewindError(
      "malformed_proposal",
      `Proposal at index ${index} failed schema validation: ${errorMessage(error)}`,
    );
  }
}

function compareProposalId(
  a: CodexChangeProposal,
  b: CodexChangeProposal,
): number {
  return compareText(a.id, b.id);
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function compareNumber(a: number, b: number): number {
  return a - b;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
