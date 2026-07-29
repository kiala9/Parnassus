/**
 * P9 — pure Chapter-0 Architect finalization unit-of-work planner.
 *
 * Zero IO / zero store mutation. Builds coordinator prepareInput covering:
 * Codex entry transitions, chapter-0 snapshot truth (+ text when creating),
 * draft-store final-marker payloads, and the ownership receipt.
 */
import {
  CodexEntrySchema,
  RuntimeStateSchema,
  type CodexEntry,
  type CodexEntryInput,
  type RuntimeState,
} from "@muses/writing-contracts";
import type { ArchitectFinalizationOp } from "./architect-finalization-v2.js";
import type { ArchitectFinalizationReceipt } from "./architect-finalization-receipt.js";
import {
  mergeTransactionFileRecords,
  planChapterSnapshotFileRecords,
  planChapterTruthFileRecord,
  planCodexEntryFileRecords,
  type CodexEntryTransition,
} from "./book-transaction-file-plan.js";
import type {
  BookTransactionPrepareFileInput,
  BookTransactionPrepareInput,
} from "./book-transaction-manifest-store.js";
import type { ChapterSnapshot } from "../snapshot/snapshot-store.js";
import { buildArchitectFinalizationTransactionId } from "./architect-finalization-transaction-id.js";

export class ArchitectFinalizationUowError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ArchitectFinalizationUowError";
    this.code = code;
  }
}

export interface MaterializeArchitectFinalizationTransitionsArgs {
  readonly ops: readonly ArchitectFinalizationOp[];
  readonly current: readonly CodexEntry[];
  /** Frozen ISO timestamp for createdAt/updatedAt. */
  readonly now: string;
}

export interface MaterializeArchitectFinalizationTransitionsResult {
  readonly transitions: readonly CodexEntryTransition[];
  readonly changedIds: readonly string[];
  /** entry id → version after apply (architect-owned only). */
  readonly entryVersions: Readonly<Record<string, number>>;
}

/**
 * Materialize applyBatchForSeed-compatible ops into durable Codex transitions
 * without writing. OCC: create expects missing id; update/archive requires
 * expectedVersion match.
 */
export function materializeArchitectFinalizationTransitions(
  args: MaterializeArchitectFinalizationTransitionsArgs,
): MaterializeArchitectFinalizationTransitionsResult {
  if (typeof args.now !== "string" || args.now.trim().length === 0) {
    throw new ArchitectFinalizationUowError(
      "invalid_now",
      "materializeArchitectFinalizationTransitions: now required",
    );
  }
  const byId = new Map(args.current.map((e) => [e.id, structuredClone(e)]));
  const transitions: CodexEntryTransition[] = [];
  const changedIds: string[] = [];
  const entryVersions: Record<string, number> = {};

  for (let i = 0; i < args.ops.length; i++) {
    const op = args.ops[i]!;
    const id = op.input.id;
    if (typeof id !== "string" || id.length === 0) {
      throw new ArchitectFinalizationUowError(
        "missing_id",
        `ops[${i}]: input.id required for durable finalization`,
      );
    }
    const existing = byId.get(id) ?? null;

    if (op.expectedVersion === null || op.expectedVersion === undefined) {
      if (existing) {
        throw new ArchitectFinalizationUowError(
          "create_exists",
          `ops[${i}]: create id ${id} already exists`,
        );
      }
    } else {
      if (!existing) {
        throw new ArchitectFinalizationUowError(
          "missing_target",
          `ops[${i}]: update/archive id ${id} missing`,
        );
      }
      if (existing.version !== op.expectedVersion) {
        throw new ArchitectFinalizationUowError(
          "version_mismatch",
          `ops[${i}]: id ${id} expectedVersion ${op.expectedVersion} actual ${existing.version}`,
        );
      }
    }

    const source = op.source ?? op.input.source ?? "architect";
    const after = prepareEntry(op.input, existing, source, args.now);
    transitions.push({
      before: existing ? structuredClone(existing) : null,
      after: structuredClone(after),
    });
    byId.set(id, structuredClone(after));
    changedIds.push(id);
    if (after.source === "architect") {
      entryVersions[id] = after.version;
    }
  }

  return {
    transitions,
    changedIds: [...new Set(changedIds)].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0
    ),
    entryVersions,
  };
}

function prepareEntry(
  input: CodexEntryInput,
  existing: CodexEntry | null,
  source: CodexEntry["source"],
  now: string,
): CodexEntry {
  const candidate = {
    ...structuredClone(input),
    id: input.id,
    version: existing ? existing.version + 1 : 1,
    links: input.links ?? [],
    aliases: input.aliases ?? [],
    tags: input.tags ?? [],
    legacyKeys: input.legacyKeys ?? [],
    status: input.status ?? "active",
    source,
    createdAt: existing ? existing.createdAt : now,
    updatedAt: now,
  };
  return CodexEntrySchema.parse(candidate);
}

export interface PlanArchitectFinalizationUnitOfWorkArgs {
  readonly bookId: string;
  readonly draftIndex: number;
  readonly revision: number;
  readonly contentHash: string;
  readonly createdAt: string;
  readonly transitions: readonly CodexEntryTransition[];
  /** Next chapter-0 runtime truth (already computed; no store write). */
  readonly nextTruth: RuntimeState;
  /**
   * Existing chapter-0 snapshot, if any. When absent, plans a minimal
   * chapter dir (text.md + truth). When present, plans truth.json only
   * (parity with commitTruthOnly).
   */
  readonly existingSnapshot: ChapterSnapshot | null | undefined;
  /** Relative path payloads for draft index / draft JSON files. */
  readonly draftFiles: readonly BookTransactionPrepareFileInput[];
  /** Additional atomically-published metadata files (for example book.json). */
  readonly extraFiles?: readonly BookTransactionPrepareFileInput[];
  readonly receipt: ArchitectFinalizationReceipt;
}

export interface PlanArchitectFinalizationUnitOfWorkResult {
  readonly prepareInput: BookTransactionPrepareInput;
  readonly txId: string;
}

/**
 * Compose all durable file records into one prepareInput (no IO).
 */
export function planArchitectFinalizationUnitOfWork(
  args: PlanArchitectFinalizationUnitOfWorkArgs,
): PlanArchitectFinalizationUnitOfWorkResult {
  const truthParsed = RuntimeStateSchema.safeParse(args.nextTruth);
  if (!truthParsed.success) {
    throw new ArchitectFinalizationUowError(
      "invalid_truth",
      `planArchitectFinalizationUnitOfWork: ${truthParsed.error.message}`,
    );
  }

  const txId = buildArchitectFinalizationTransactionId({
    bookId: args.bookId,
    draftIndex: args.draftIndex,
    revision: args.revision,
    contentHash: args.contentHash,
  });

  const codexFiles = planCodexEntryFileRecords(args.transitions);

  let snapshotFiles: BookTransactionPrepareFileInput[];
  if (args.existingSnapshot) {
    const truthArgs: {
      readonly chapter: number;
      readonly truth: unknown;
      readonly chapterDir?: string;
    } = {
      chapter: 0,
      truth: truthParsed.data,
    };
    snapshotFiles = planChapterTruthFileRecord(truthArgs);
  } else {
    const snapshot: ChapterSnapshot = {
      chapter: 0,
      text: "",
      truth: truthParsed.data,
      candidates: undefined,
      traces: [],
      committedAt: args.createdAt,
      promptVersions: {},
    };
    snapshotFiles = planChapterSnapshotFileRecords(snapshot);
  }

  const receiptFile: BookTransactionPrepareFileInput = {
    path: ".swarm/architect-finalization/receipt.json",
    content: `${JSON.stringify(args.receipt, null, 2)}\n`,
  };

  const files = mergeTransactionFileRecords([
    codexFiles,
    snapshotFiles,
    [...args.draftFiles],
    [...(args.extraFiles ?? [])],
    [receiptFile],
  ]);

  const prepareInput: BookTransactionPrepareInput = {
    id: txId,
    bookId: args.bookId,
    createdAt: args.createdAt,
    intents: [],
    files,
  };

  return { prepareInput, txId };
}
