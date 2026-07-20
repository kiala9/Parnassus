/**
 * Durable transaction seam for author-originated canonical Codex mutations.
 *
 * Planning is side-effect free. Changed transitions are committed as one book
 * transaction, and the caller's in-memory Codex holder is refreshed only after
 * coordinator success. Execute failures therefore leave the holder untouched
 * so the same frozen input and transaction id can be resumed idempotently.
 */
import type {
  CodexBatchError,
  CodexBatchErrorCode,
  CodexEntry,
  CodexMutationIntent,
} from "@muses/writing-contracts";
import { planCodexEntryFileRecords } from "./book-transaction-file-plan.js";
import type {
  BookTransactionManifestStore,
  BookTransactionPrepareInput,
} from "./book-transaction-manifest-store.js";
import type {
  BookTransactionCoordinator,
  BookTransactionCoordinatorResult,
} from "./book-transaction-coordinator.js";
import {
  type CodexStore,
  planCodexMutationBatch,
} from "./fs-codex-store.js";

export interface ExecuteAuthorCodexTransactionInput {
  readonly bookId: string;
  /** Caller-owned stable id; reuse it with the same frozen input after a fault. */
  readonly transactionId: string;
  /** Frozen timestamp used for both Codex entry stamps and transaction creation. */
  readonly now: string;
  readonly intents: readonly CodexMutationIntent[];
  readonly codexStore: Pick<
    CodexStore,
    "list" | "readVersion" | "reloadFromDisk"
  >;
  /** Retained store identity used by the coordinator; enables resume preflight. */
  readonly manifestStore: Pick<BookTransactionManifestStore, "readManifest">;
  readonly coordinator: Pick<BookTransactionCoordinator, "execute">;
}

export interface ExecuteAuthorCodexTransactionResult {
  readonly changedIds: readonly string[];
  /**
   * Complete current Codex snapshot. For a committed change this is freshly
   * reloaded disk truth; for a no-op it is the planner-validated input snapshot.
   */
  readonly entries: readonly CodexEntry[];
  readonly transaction: BookTransactionCoordinatorResult | null;
}

/** Stable typed surface for schema/OCC/full-batch planning failures. */
export class AuthorCodexTransactionError extends Error {
  readonly code: CodexBatchErrorCode;
  readonly batchError: CodexBatchError;

  constructor(batchError: CodexBatchError) {
    super(
      `executeAuthorCodexTransaction: ${batchError.code}: ${batchError.message}`,
    );
    this.name = "AuthorCodexTransactionError";
    this.code = batchError.code;
    this.batchError = structuredClone(batchError);
  }
}

function assertNonBlankString(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(
      `executeAuthorCodexTransaction: ${field} must be a non-empty string`,
    );
  }
}

/** Keep no-op validation aligned with BookTransactionCoordinator.execute. */
function assertSafeTransactionId(id: unknown): asserts id is string {
  if (
    typeof id !== "string"
    || id.length === 0
    || id.includes("/")
    || id.includes("\\")
    || id.includes("..")
    || id.includes(":")
    || id.includes("\0")
  ) {
    throw new Error(
      `executeAuthorCodexTransaction: unsafe transaction id ${String(id)}`,
    );
  }
}

function cloneEntries(entries: readonly CodexEntry[]): CodexEntry[] {
  return entries.map((entry) => structuredClone(entry));
}

function cloneTransaction(
  transaction: BookTransactionCoordinatorResult,
): BookTransactionCoordinatorResult {
  return {
    manifest: structuredClone(transaction.manifest),
    resumed: transaction.resumed,
  };
}

/**
 * Anonymous create ids are randomized by planCodexMutationBatch and therefore
 * cannot reproduce the same file payload after process restart. Durable author
 * transactions require callers to freeze that id in the intent up front.
 */
function assertDurableCreateIds(
  intents: readonly CodexMutationIntent[],
): void {
  for (let index = 0; index < intents.length; index++) {
    const intent = intents[index]!;
    if (
      intent.action === "create"
      && (typeof intent.entry.id !== "string" || intent.entry.id.length === 0)
    ) {
      throw new AuthorCodexTransactionError({
        code: "schema",
        message:
          `intents[${index}] create requires an explicit id for durable retry`,
      });
    }
  }
}

/**
 * Rebuild the exact pre-transaction Codex snapshot for an existing durable id.
 * Creates did not exist yet; update/archive baselines are retained as canonical
 * history by planCodexEntryFileRecords. Replanning from this snapshot recreates
 * the original checksummed payload, which lets the coordinator perform its
 * normal full identity comparison and idempotent resume.
 */
function replayBaseEntries(
  input: ExecuteAuthorCodexTransactionInput,
  currentEntries: readonly CodexEntry[],
): CodexEntry[] {
  const currentValidation = planCodexMutationBatch(
    currentEntries,
    [],
    "manual",
    input.now,
  );
  if (!currentValidation.ok) {
    throw new AuthorCodexTransactionError(currentValidation.error);
  }

  const byId = new Map(
    currentValidation.finalEntries.map((entry) => [
      entry.id,
      structuredClone(entry),
    ]),
  );
  for (const intent of input.intents) {
    if (intent.action === "create") {
      byId.delete(intent.entry.id!);
      continue;
    }
    const before = input.codexStore.readVersion(
      intent.id,
      intent.expectedVersion,
    );
    if (before !== null) {
      byId.set(before.id, structuredClone(before));
    }
  }
  return [...byId.values()].map((entry) => structuredClone(entry));
}

/** Execute one all-or-nothing author Codex mutation transaction. */
export function executeAuthorCodexTransaction(
  input: ExecuteAuthorCodexTransactionInput,
): ExecuteAuthorCodexTransactionResult {
  assertNonBlankString(input.bookId, "bookId");
  assertSafeTransactionId(input.transactionId);
  assertNonBlankString(input.now, "now");
  if (!Array.isArray(input.intents) || input.intents.length === 0) {
    throw new Error(
      "executeAuthorCodexTransaction: intents must be a non-empty array",
    );
  }
  assertDurableCreateIds(input.intents);

  const currentEntries = input.codexStore.list();
  const existingManifest = input.manifestStore.readManifest(input.transactionId);
  const planEntries = existingManifest === null
    ? currentEntries
    : replayBaseEntries(input, currentEntries);
  const plan = planCodexMutationBatch(
    planEntries,
    input.intents,
    "manual",
    input.now,
  );
  if (!plan.ok) {
    throw new AuthorCodexTransactionError(plan.error);
  }

  if (plan.transitions.length === 0 && existingManifest === null) {
    return {
      changedIds: [],
      entries: cloneEntries(plan.finalEntries),
      transaction: null,
    };
  }

  const prepareInput: BookTransactionPrepareInput = {
    id: input.transactionId,
    bookId: input.bookId,
    createdAt: input.now,
    intents: input.intents.map((intent) => structuredClone(intent)),
    files: planCodexEntryFileRecords(plan.transitions),
  };

  // Deliberately no finally reload: a coordinator fault must leave memory stale
  // and retryable against the exact same frozen plan.
  const transaction = input.coordinator.execute(prepareInput);
  input.codexStore.reloadFromDisk();

  return {
    changedIds: [...plan.changedIds],
    entries: cloneEntries(input.codexStore.list()),
    transaction: cloneTransaction(transaction),
  };
}
