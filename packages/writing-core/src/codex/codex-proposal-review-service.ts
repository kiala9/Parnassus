/**
 * Durable proposal-review application service.
 *
 * Planning stays pure in `codex-proposal-review-plan`; this layer resolves
 * historical baselines, applies the resulting Codex batch through the
 * reversible book-local kernel, and only then advances proposal status.
 * Ordinary proposal-write failures roll the canonical Codex batch back.
 * Process-crash recovery belongs to the P9 book transaction manifest stage.
 */
import {
  CodexChangeProposalSchema,
  CodexEntryPatchSchema,
  CodexEntryInputSchema,
  type CodexChangeProposal,
  type CodexEntry,
  type CodexEntryInput,
  type CodexMutationIntent,
} from "@muses/writing-contracts";
import { applyCodexEntryPatch } from "./apply-codex-entry-patch.js";
import {
  planCodexProposalDecision,
  type CodexProposalFieldEdit,
  type CodexProposalFieldRow,
  type CodexProposalReviewConflict,
} from "./codex-proposal-review-plan.js";
import { CodexProposalStore } from "./codex-proposal-store.js";
import { CodexStore } from "./fs-codex-store.js";

const PROPOSAL_STATUSES = new Set<CodexChangeProposal["status"]>([
  "pending",
  "applied",
  "rejected",
  "conflict",
  "superseded",
]);

export interface CodexProposalReviewDetail {
  readonly proposal: CodexChangeProposal;
  readonly rows: readonly CodexProposalFieldRow[];
  readonly conflicts: readonly CodexProposalReviewConflict[];
}

export interface CodexProposalDecisionResult {
  readonly outcome: "applied" | "noop" | "conflict";
  readonly proposal: CodexChangeProposal;
  readonly changedIds: readonly string[];
  readonly rows: readonly CodexProposalFieldRow[];
  readonly conflicts: readonly CodexProposalReviewConflict[];
}

export class CodexProposalReviewServiceError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "CodexProposalReviewServiceError";
    this.code = code;
  }
}

export class CodexProposalReviewService {
  constructor(
    private readonly codexStore: CodexStore,
    private readonly proposalStore: CodexProposalStore,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  list(status?: CodexChangeProposal["status"]): CodexChangeProposal[] {
    if (status !== undefined && !PROPOSAL_STATUSES.has(status)) {
      throw new CodexProposalReviewServiceError(
        "invalid_status",
        `unknown proposal status ${String(status)}`,
      );
    }
    const proposals = this.proposalStore.list();
    return status === undefined
      ? proposals
      : proposals.filter((proposal) => proposal.status === status);
  }

  read(proposalId: string): CodexProposalReviewDetail | null {
    const proposal = this.proposalStore.read(assertNonEmptyId(proposalId));
    if (!proposal) return null;
    return this.buildDetail(proposal);
  }

  accept(
    proposalId: string,
    edits: readonly CodexProposalFieldEdit[] = [],
  ): CodexProposalDecisionResult {
    const proposal = this.requireProposal(proposalId);

    if (proposal.status === "applied") {
      const detail = this.buildTerminalDetail(proposal);
      return {
        outcome: "noop",
        proposal: detail.proposal,
        changedIds: [],
        rows: detail.rows,
        conflicts: detail.conflicts,
      };
    }
    if (proposal.status !== "pending" && proposal.status !== "conflict") {
      throw new CodexProposalReviewServiceError(
        "invalid_status",
        `proposal ${proposal.id} cannot be accepted from ${proposal.status}`,
      );
    }

    assertEditsTargetProposal(proposal, edits);
    const plan = planCodexProposalDecision({
      proposal,
      currentEntries: this.codexStore.list(),
      baseByIntentIndex: this.resolveBases(proposal),
      ...(edits.length > 0 ? { edits } : {}),
    });

    if (plan.status === "conflict") {
      const decided = this.updateProposalStatus(proposal, "conflict");
      return {
        outcome: "conflict",
        proposal: decided,
        changedIds: [],
        rows: plan.fieldRows,
        conflicts: plan.conflicts,
      };
    }

    if (plan.status === "noop") {
      const decided = this.updateProposalStatus(proposal, "applied");
      return {
        outcome: "noop",
        proposal: decided,
        changedIds: [],
        rows: plan.fieldRows,
        conflicts: [],
      };
    }

    const codexTransaction = this.applyIntents(plan.intents);
    let decided: CodexChangeProposal;
    try {
      decided = this.updateProposalStatus(proposal, "applied");
    } catch (proposalError) {
      try {
        codexTransaction.undo();
      } catch (rollbackError) {
        throw new AggregateError(
          [asError(proposalError), asError(rollbackError)],
          "Codex proposal apply failed and canonical rollback also failed",
        );
      }
      throw proposalError;
    }

    return {
      outcome: "applied",
      proposal: decided,
      changedIds: codexTransaction.changedIds,
      rows: plan.fieldRows,
      conflicts: [],
    };
  }

  reject(proposalId: string, _reason?: string): CodexProposalDecisionResult {
    const proposal = this.requireProposal(proposalId);
    if (proposal.status === "rejected") {
      const detail = this.buildTerminalDetail(proposal);
      return {
        outcome: "noop",
        proposal: detail.proposal,
        changedIds: [],
        rows: detail.rows,
        conflicts: detail.conflicts,
      };
    }
    if (proposal.status !== "pending" && proposal.status !== "conflict") {
      throw new CodexProposalReviewServiceError(
        "invalid_status",
        `proposal ${proposal.id} cannot be rejected from ${proposal.status}`,
      );
    }
    // Reject is an author decision with no canonical mutation. It must remain
    // available even when the proposal's historical baseline is unavailable.
    const detail = this.buildTerminalDetail(proposal);
    const decided = this.updateProposalStatus(proposal, "rejected");
    return {
      outcome: "applied",
      proposal: decided,
      changedIds: [],
      rows: detail.rows,
      conflicts: detail.conflicts,
    };
  }

  private requireProposal(proposalId: string): CodexChangeProposal {
    const id = assertNonEmptyId(proposalId);
    const proposal = this.proposalStore.read(id);
    if (!proposal) {
      throw new CodexProposalReviewServiceError(
        "missing_proposal",
        `proposal ${id} not found`,
      );
    }
    return CodexChangeProposalSchema.parse(proposal);
  }

  private buildDetail(proposal: CodexChangeProposal): CodexProposalReviewDetail {
    if (proposal.status !== "pending" && proposal.status !== "conflict") {
      return this.buildTerminalDetail(proposal);
    }
    const plan = planCodexProposalDecision({
      proposal,
      currentEntries: this.codexStore.list(),
      baseByIntentIndex: this.resolveBases(proposal),
    });
    return {
      proposal: structuredClone(proposal),
      rows: plan.fieldRows.map((row) => structuredClone(row)),
      conflicts: plan.conflicts.map((conflict) => structuredClone(conflict)),
    };
  }

  private buildTerminalDetail(
    proposal: CodexChangeProposal,
  ): CodexProposalReviewDetail {
    return {
      proposal: structuredClone(proposal),
      rows: [],
      conflicts: [],
    };
  }

  private resolveBases(
    proposal: CodexChangeProposal,
  ): ReadonlyArray<CodexEntry | null> {
    return proposal.intents.map((intent) => {
      if (intent.action === "create") return null;
      const base = this.codexStore.readVersion(intent.id, intent.baseVersion);
      if (!base) {
        throw new CodexProposalReviewServiceError(
          "missing_base",
          `proposal ${proposal.id} baseline ${intent.id}@${intent.baseVersion} is unavailable`,
        );
      }
      return base;
    });
  }

  private applyIntents(intents: readonly CodexMutationIntent[]): {
    readonly changedIds: readonly string[];
    readonly undo: () => void;
  } {
    const operations = intents.map((intent) => {
      if (intent.action === "create") {
        const input = CodexEntryInputSchema.parse(intent.entry);
        return {
          input,
          expectedVersion: null,
          ...(input.source !== undefined ? { source: input.source } : {}),
        };
      }

      const current = this.codexStore.get(intent.id);
      if (!current) {
        throw new CodexProposalReviewServiceError(
          "missing_entry",
          `canonical entry ${intent.id} disappeared before proposal apply`,
        );
      }
      if (current.version !== intent.expectedVersion) {
        throw new CodexProposalReviewServiceError(
          "version_mismatch",
          `canonical entry ${intent.id} expected ${intent.expectedVersion}, got ${current.version}`,
        );
      }

      const next = intent.action === "update"
        ? applyCodexEntryPatch(
            current,
            CodexEntryPatchSchema.parse(intent.patch),
          ).entry
        : { ...current, status: "archived" as const };
      return {
        input: entryToInput(next),
        expectedVersion: intent.expectedVersion,
      };
    });

    const applied = this.codexStore.applyBatchForSeed(operations);
    return {
      changedIds: [...applied.changedIds],
      undo: applied.undo,
    };
  }

  private updateProposalStatus(
    proposal: CodexChangeProposal,
    status: "applied" | "rejected" | "conflict",
  ): CodexChangeProposal {
    return this.proposalStore.update(
      CodexChangeProposalSchema.parse({
        ...proposal,
        status,
        decidedAt: this.now(),
      }),
    );
  }
}

function entryToInput(entry: CodexEntry): CodexEntryInput {
  const {
    version: _version,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    ...input
  } = entry;
  return CodexEntryInputSchema.parse(input);
}

function assertNonEmptyId(id: string): string {
  if (typeof id !== "string" || id.trim().length === 0) {
    throw new CodexProposalReviewServiceError(
      "invalid_proposal_id",
      "proposal id must be non-empty",
    );
  }
  return id;
}

function assertEditsTargetProposal(
  proposal: CodexChangeProposal,
  edits: readonly CodexProposalFieldEdit[],
): void {
  const seen = new Set<string>();
  for (const edit of edits) {
    if (!Number.isInteger(edit.intentIndex) || edit.intentIndex < 0) {
      throw new CodexProposalReviewServiceError(
        "invalid_edit",
        `edit intentIndex must be a non-negative integer`,
      );
    }
    if (typeof edit.field !== "string" || edit.field.trim().length === 0) {
      throw new CodexProposalReviewServiceError(
        "invalid_edit",
        "edit field must be non-empty",
      );
    }
    const intent = proposal.intents[edit.intentIndex];
    if (!intent || intent.action !== "update") {
      throw new CodexProposalReviewServiceError(
        "invalid_edit_target",
        `edit ${edit.intentIndex}:${edit.field} does not target an update intent`,
      );
    }
    if (!intent.patch.ops.some((op) => op.field === edit.field)) {
      throw new CodexProposalReviewServiceError(
        "invalid_edit_target",
        `edit ${edit.intentIndex}:${edit.field} does not target a proposed field`,
      );
    }
    const key = JSON.stringify([edit.intentIndex, edit.field]);
    if (seen.has(key)) {
      throw new CodexProposalReviewServiceError(
        "duplicate_edit",
        `duplicate edit ${edit.intentIndex}:${edit.field}`,
      );
    }
    seen.add(key);
  }
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
