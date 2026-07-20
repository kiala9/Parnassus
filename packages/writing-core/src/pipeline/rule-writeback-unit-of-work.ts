/**
 * Pure planner for the rule-writeback unit of work.
 *
 * A continuity rule-writeback has two halves that must land together: the rule
 * becomes a canonical Codex world_rule entry, and the runtime records lifecycle
 * (patch `applied`, source masks `expired`). Committing them as two separate
 * durable steps leaves a window where one landed and the other did not, and the
 * runtime-first ordering is unrecoverable — a patch reading `applied` with no
 * rule on disk, with the pending guard then refusing the retry.
 *
 * So both halves go into ONE deterministic transaction manifest, exactly as the
 * approve UoW already does: Codex entry file records and the chapter snapshot
 * truth record are merged into a single `BookTransactionPrepareInput` for the
 * coordinator to commit atomically.
 *
 * This module is pure — no stores, no coordinator, no clock. The caller freezes
 * the returned `prepareInput` and replays those exact bytes on retry.
 */
import { createHash } from "node:crypto";
import type {
  CodexEntry,
  CodexMutationIntent,
  CpfSuppressionMask,
  RuleWritebackPatch,
  RuntimeState,
  RuntimeStateDelta,
} from "@muses/writing-contracts";
import { applyDelta } from "../diff/apply-delta.js";
import {
  planCodexMutationBatch,
  type CodexMutationTransition,
} from "../codex/fs-codex-store.js";
import {
  mergeTransactionFileRecords,
  planCodexEntryFileRecords,
  planChapterSnapshotFileRecords,
  planChapterTruthFileRecord,
} from "../codex/book-transaction-file-plan.js";
import type { BookTransactionPrepareInput } from "../codex/book-transaction-manifest-store.js";
import type { ChapterSnapshot } from "../snapshot/snapshot-store.js";
import type { ChapterContentVersionBasis } from "../snapshot/chapter-content-version-store.js";
import {
  classifyRuleWritebackEntry,
  RULE_WRITEBACK_ENTRY_NAME,
  ruleWritebackEntryId,
  ruleWritebackRuleLine,
} from "../codex/rule-writeback-entry.js";

/**
 * Deterministic, path-safe transaction id. Derived only from book + patch, so a
 * retry resolves to the same transaction and resumes instead of writing a
 * second one. Never random, never derived from mutable content.
 */
export function ruleWritebackTransactionId(bookId: string, patchId: string): string {
  const parts = ["rule-writeback", bookId, patchId]
    .map((part) => `${Buffer.byteLength(part, "utf8")}:${part}`)
    .join("");
  return `rulewb-${createHash("sha256").update(parts, "utf8").digest("hex").slice(0, 32)}`;
}

export class RuleWritebackPlanError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "RuleWritebackPlanError";
  }
}

export interface PlanRuleWritebackUnitOfWorkArgs {
  readonly bookId: string;
  readonly txId: string;
  /** Frozen stamp — the patch's own createdAt, never a fresh clock read. */
  readonly createdAt: string;
  readonly patch: RuleWritebackPatch;
  /** Mask ids to expire; validated by the caller against runtime state. */
  readonly sourceMaskIds: readonly string[];
  readonly chapter: number;
  readonly preState: RuntimeState;
  readonly currentEntries: readonly CodexEntry[];
  /** Existing chapter snapshot, when the chapter already has one. */
  readonly existingSnapshot?: ChapterSnapshot;
  /** Preserves legacy/padded chapter directories for the truth-only write. */
  readonly contentVersionBasis?: ChapterContentVersionBasis;
  /** Required only when there is no existing snapshot. */
  readonly fallbackSnapshot?: ChapterSnapshot;
}

export interface PlanRuleWritebackUnitOfWorkResult {
  readonly prepareInput: BookTransactionPrepareInput;
  readonly postState: RuntimeState;
  readonly entryId: string;
  readonly changedIds: readonly string[];
  readonly transitions: readonly CodexMutationTransition[];
}

/**
 * Lifecycle ONLY. No `bookBiblePatch` — the rule text lives in Codex now, and
 * writing it into bookBible as well would recreate the dual-source fork.
 */
function lifecycleOnlyDelta(
  chapter: number,
  patchId: string,
  sourceMaskIds: readonly string[],
): RuntimeStateDelta {
  return {
    chapter,
    summaryAppends: [],
    summaryConsolidations: [],
    ruleWritebackPatchOps: {
      upsert: [],
      setStatus: [{ id: patchId, status: "applied" }],
    },
    cpfSuppressionMaskOps: {
      upsert: [],
      setStatus: sourceMaskIds.map((maskId) => ({ maskId, status: "expired" })),
    },
    notes: [],
  } as RuntimeStateDelta;
}

/**
 * Reject lifecycle: patch → rejected, source masks flagged so the writeback is
 * not re-proposed. Shaped like the apply delta for readability only — reject
 * does NOT ride the apply transaction: it has no Codex half and is persisted
 * snapshot-only via `Pipeline.persistRuntimeState`.
 *
 * It used to go through applyDecisionDelta,
 * which mutates memory BEFORE committing the snapshot, so a snapshot fault left
 * memory `rejected` while disk stayed `pending` and the pending-only lookup
 * then refused every retry.
 */
export function ruleWritebackRejectDelta(
  chapter: number,
  patchId: string,
  masks: readonly CpfSuppressionMask[],
): RuntimeStateDelta {
  return {
    chapter,
    summaryAppends: [],
    summaryConsolidations: [],
    ruleWritebackPatchOps: {
      upsert: [],
      setStatus: [{ id: patchId, status: "rejected" }],
    },
    cpfSuppressionMaskOps: {
      upsert: masks.map((mask) => ({ ...mask, writebackRejected: true })),
      setStatus: [],
    },
    notes: [],
  } as RuntimeStateDelta;
}

function buildCreateIntent(
  patch: RuleWritebackPatch,
  ruleLine: string,
  chapter: number,
): CodexMutationIntent {
  return {
    action: "create",
    expectedVersion: null,
    entry: {
      id: ruleWritebackEntryId(patch.id),
      kind: "world_rule",
      name: RULE_WRITEBACK_ENTRY_NAME,
      // Policy-driven, not authored and not Architect-owned. The migration
      // backfill uses `migrated` instead; the two provenances are distinguished
      // by legacyKeys, not by this field alone.
      source: "reconciler",
      sourceChapter: chapter,
      data: {
        ruleType: "general",
        scope: "universal",
        // Same text in both: structured readers only look at constraints, raw
        // readers only at raw, and keeping them identical makes the canonical
        // check a single comparison.
        constraints: [ruleLine],
        raw: ruleLine,
      },
    },
    evidence: { note: "continuity rule-writeback" },
    sourceChapter: chapter,
  } as CodexMutationIntent;
}

export function planRuleWritebackUnitOfWork(
  args: PlanRuleWritebackUnitOfWorkArgs,
): PlanRuleWritebackUnitOfWorkResult {
  if (!args.bookId) throw new RuleWritebackPlanError("bookId", "bookId required");
  if (!args.txId) throw new RuleWritebackPlanError("txId", "txId required");
  if (!args.createdAt) throw new RuleWritebackPlanError("createdAt", "createdAt required");
  if (!Number.isSafeInteger(args.chapter) || args.chapter < 0) {
    throw new RuleWritebackPlanError("chapter", `invalid chapter ${String(args.chapter)}`);
  }
  if (args.sourceMaskIds.length === 0) {
    throw new RuleWritebackPlanError("masks", `patch ${args.patch.id} has no source masks`);
  }

  const ruleLine = ruleWritebackRuleLine(args.patch);
  const entryId = ruleWritebackEntryId(args.patch.id);

  /**
   * The Codex half may ALREADY be durable while the patch is still pending —
   * a transaction interrupted after its target write and then rolled forward by
   * `recoverAll` leaves the entry on disk, and a fresh process re-planning an
   * unconditional create would hit existing_id and could never converge. So
   * classify first (this runs only after the caller has consulted its frozen
   * cache, so it can never pre-empt an exact resume):
   *   absent              → create + lifecycle, as normal
   *   canonical reconciler → lifecycle-only; the entry we would write is
   *                          already there, byte-identical
   *   migrated / mismatch  → fail closed; never overwrite, never assume
   */
  const existing = args.currentEntries.find((entry) => entry.id === entryId);
  const classification = classifyRuleWritebackEntry(existing, args.patch.id, ruleLine);
  if (classification.kind === "mismatch") {
    throw new RuleWritebackPlanError(
      "entry_conflict",
      `rule-writeback entry ${entryId} is not canonical: ${classification.reason}`,
    );
  }
  if (classification.kind === "canonical" && classification.provenance === "migrated") {
    throw new RuleWritebackPlanError(
      "entry_conflict",
      `rule-writeback entry ${entryId} was created by the migration backfill; `
        + "a live apply must not take it over",
    );
  }
  const needsCodexWrite = classification.kind === "absent";
  const intents = needsCodexWrite
    ? [buildCreateIntent(args.patch, ruleLine, args.chapter)]
    : [];

  const plan = planCodexMutationBatch(
    args.currentEntries,
    intents,
    "reconciler",
    args.createdAt,
  );
  if (!plan.ok) {
    throw new RuleWritebackPlanError(plan.error.code, plan.error.message);
  }

  const postState = applyDelta(
    args.preState,
    lifecycleOnlyDelta(args.chapter, args.patch.id, args.sourceMaskIds),
  );

  const codexFiles = planCodexEntryFileRecords(plan.transitions);

  let snapshotFiles;
  if (args.existingSnapshot) {
    // Only truth changes for an existing chapter.
    snapshotFiles = planChapterTruthFileRecord({
      chapter: args.chapter,
      truth: postState,
      ...(args.contentVersionBasis?.chapterDir !== undefined
        ? { chapterDir: args.contentVersionBasis.chapterDir }
        : {}),
    });
  } else {
    if (!args.fallbackSnapshot) {
      throw new RuleWritebackPlanError(
        "snapshot",
        "fallbackSnapshot required when the chapter has no existing snapshot",
      );
    }
    // No snapshot yet — write a complete one, stamped with the frozen createdAt.
    snapshotFiles = planChapterSnapshotFileRecords({
      ...args.fallbackSnapshot,
      chapter: args.chapter,
      truth: postState,
      committedAt: args.createdAt,
    });
  }

  const prepareInput: BookTransactionPrepareInput = {
    id: args.txId,
    bookId: args.bookId,
    createdAt: args.createdAt,
    intents,
    files: mergeTransactionFileRecords([codexFiles, snapshotFiles]),
  };

  return {
    prepareInput,
    postState,
    entryId,
    // On the lifecycle-only branch the Codex plan has no transitions, but the
    // entry DID become durable-and-consistent as far as any reader is
    // concerned — this call is what finished the interrupted work. Reporting
    // the id keeps the recovery path's broadcast contract intact; without it a
    // client that missed the original event would never be told to reload.
    changedIds: needsCodexWrite ? [...plan.changedIds] : [entryId],
    transitions: plan.transitions,
  };
}
