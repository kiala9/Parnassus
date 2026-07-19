/**
 * P9 Transaction/Rewind prep — pure AUTO journal construction.
 * No IO / rewind / store. Schema-validated via CodexAutoJournalEntrySchema.
 */
import {
  CodexAutoJournalEntrySchema,
  CodexEntryPatchSchema,
  type CodexAutoJournalEntry,
  type CodexEntry,
  type CodexEntrySource,
  type CodexMutationIntent,
} from "@muses/writing-contracts";
import { createHash } from "node:crypto";
import { applyCodexEntryPatch } from "./apply-codex-entry-patch.js";
import { classifyReconcilerIntent } from "./reconciliation-policy.js";

export type CodexAutoJournalUpdateIntent = Extract<
  CodexMutationIntent,
  { action: "update" }
>;

export interface BuildCodexAutoJournalArgs {
  readonly bookId: string;
  readonly txId: string;
  /** Applied AUTO update intents only (no create/archive). */
  readonly intents: readonly CodexMutationIntent[];
  /** Exact canonical snapshots before apply (1:1 with changed ids). */
  readonly before: readonly CodexEntry[];
  /** Exact canonical snapshots after apply (1:1 with changed ids). */
  readonly after: readonly CodexEntry[];
  readonly appliedAt: string;
  readonly provenance: {
    readonly agent?: string;
    readonly source?: CodexEntrySource;
    readonly note?: string;
  };
  readonly proposalId?: string;
}

export class CodexAutoJournalError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "CodexAutoJournalError";
    this.code = code;
  }
}

/**
 * Build one deterministic, schema-parsed AUTO journal entry.
 *
 * - changedIds: sorted unique ids from before ∩ after ∩ intents
 * - versions.before/after: exact entry.version maps
 * - fail-closed on create/archive intents, cardinality, kind, OCC/version
 *   transitions, or id set mismatches
 */
export function buildCodexAutoJournal(
  args: BuildCodexAutoJournalArgs,
): CodexAutoJournalEntry {
  const { bookId, txId, appliedAt, provenance } = args;

  if (!bookId?.trim()) {
    throw new CodexAutoJournalError("invalid_bookId", "bookId is required");
  }
  if (!txId?.trim()) {
    throw new CodexAutoJournalError("invalid_txId", "txId is required");
  }
  if (!appliedAt?.trim()) {
    throw new CodexAutoJournalError("invalid_appliedAt", "appliedAt is required");
  }
  const normalizedAgent = provenance?.agent?.trim();
  const normalizedNote = provenance?.note?.trim();
  if (
    !provenance
    || (!normalizedAgent && !provenance.source && !normalizedNote)
  ) {
    throw new CodexAutoJournalError(
      "invalid_provenance",
      "provenance requires at least one of agent/source/note",
    );
  }

  if (!Array.isArray(args.intents) || args.intents.length === 0) {
    throw new CodexAutoJournalError("empty_intents", "at least one update intent required");
  }
  if (!Array.isArray(args.before) || args.before.length === 0) {
    throw new CodexAutoJournalError("empty_before", "before snapshots required");
  }
  if (!Array.isArray(args.after) || args.after.length === 0) {
    throw new CodexAutoJournalError("empty_after", "after snapshots required");
  }

  // Intents: update-only, unique ids
  const intentsById = new Map<string, CodexAutoJournalUpdateIntent>();
  for (let i = 0; i < args.intents.length; i++) {
    const intent = args.intents[i]!;
    if (intent.action !== "update") {
      throw new CodexAutoJournalError(
        "non_update_intent",
        `AUTO journal rejects ${intent.action} intent at index ${i}`,
      );
    }
    if (intentsById.has(intent.id)) {
      throw new CodexAutoJournalError(
        "duplicate_intent",
        `duplicate intent id ${intent.id}`,
      );
    }
    intentsById.set(intent.id, intent);
  }

  const beforeById = indexEntries(args.before, "before");
  const afterById = indexEntries(args.after, "after");

  // Exact same id set across intents / before / after
  const intentIds = [...intentsById.keys()].sort(compareId);
  const beforeIds = [...beforeById.keys()].sort(compareId);
  const afterIds = [...afterById.keys()].sort(compareId);

  if (!sameIdList(intentIds, beforeIds) || !sameIdList(intentIds, afterIds)) {
    throw new CodexAutoJournalError(
      "id_set_mismatch",
      `intent/before/after id sets must match exactly (intents=[${intentIds.join(",")}] before=[${beforeIds.join(",")}] after=[${afterIds.join(",")}])`,
    );
  }

  const changedIds = intentIds; // already sorted + unique

  // OCC / kind / version transition checks
  for (const id of changedIds) {
    const before = beforeById.get(id)!;
    const after = afterById.get(id)!;
    const intent = intentsById.get(id)!;

    if (before.kind !== after.kind) {
      throw new CodexAutoJournalError(
        "kind_mismatch",
        `before/after kind mismatch for ${id}`,
      );
    }
    if (intent.kind !== before.kind) {
      throw new CodexAutoJournalError(
        "intent_kind_mismatch",
        `intent kind must match entry for ${id}`,
      );
    }
    if (intent.expectedVersion !== before.version) {
      throw new CodexAutoJournalError(
        "occ_mismatch",
        `intent.expectedVersion (${intent.expectedVersion}) must equal before.version (${before.version}) for ${id}`,
      );
    }
    if (intent.baseVersion !== before.version) {
      throw new CodexAutoJournalError(
        "base_version_mismatch",
        `intent.baseVersion (${intent.baseVersion}) must equal before.version (${before.version}) for ${id}`,
      );
    }
    if (after.version !== before.version + 1) {
      throw new CodexAutoJournalError(
        "version_transition",
        `after.version for ${id} must be before.version+1 (${before.version}+1), got ${after.version}`,
      );
    }

    for (const op of intent.patch.ops) {
      const singleOpIntent: CodexAutoJournalUpdateIntent = {
        ...intent,
        patch: { kind: intent.kind, ops: [op] } as CodexAutoJournalUpdateIntent["patch"],
      };
      const classification = classifyReconcilerIntent({
        intent: singleOpIntent,
        baseEntry: before,
      });
      if (classification.decision !== "AUTO") {
        throw new CodexAutoJournalError(
          "non_auto_intent",
          `intent ${id} field ${op.field} classified ${classification.decision}: ${classification.reason}`,
        );
      }
    }

    let preview: ReturnType<typeof applyCodexEntryPatch>;
    try {
      const canonicalPatch = CodexEntryPatchSchema.parse(intent.patch);
      preview = applyCodexEntryPatch(before, canonicalPatch);
    } catch (error) {
      throw new CodexAutoJournalError(
        "patch_apply_failed",
        error instanceof Error ? error.message : String(error),
      );
    }
    if (!preview.changed) {
      throw new CodexAutoJournalError(
        "auto_noop",
        `AUTO journal cannot record a no-op for ${id}`,
      );
    }
    const expectedAfter = {
      ...preview.entry,
      version: before.version + 1,
      updatedAt: after.updatedAt,
    } as CodexEntry;
    if (!deepEqual(expectedAfter, after)) {
      throw new CodexAutoJournalError(
        "after_snapshot_mismatch",
        `after snapshot for ${id} does not match the applied AUTO intent`,
      );
    }
  }

  // Deterministic ordered arrays (by changedIds)
  const before = changedIds.map((id) => structuredClone(beforeById.get(id)!));
  const after = changedIds.map((id) => structuredClone(afterById.get(id)!));
  const intents = changedIds.map((id) => structuredClone(intentsById.get(id)!));

  const versions = {
    before: Object.fromEntries(changedIds.map((id) => [id, beforeById.get(id)!.version])),
    after: Object.fromEntries(changedIds.map((id) => [id, afterById.get(id)!.version])),
  };

  const id = stableJournalId(bookId, txId);

  const draft: CodexAutoJournalEntry = {
    id,
    bookId,
    txId,
    ...(args.proposalId !== undefined ? { proposalId: args.proposalId } : {}),
    intents,
    before,
    after,
    versions,
    appliedAt,
    changedIds: [...changedIds],
    provenance: {
      ...(normalizedAgent ? { agent: normalizedAgent } : {}),
      ...(provenance.source !== undefined ? { source: provenance.source } : {}),
      ...(normalizedNote ? { note: normalizedNote } : {}),
    },
  };

  const parsed = CodexAutoJournalEntrySchema.safeParse(draft);
  if (!parsed.success) {
    throw new CodexAutoJournalError(
      "schema",
      `CodexAutoJournalEntrySchema rejected journal: ${parsed.error.message}`,
    );
  }
  return parsed.data as CodexAutoJournalEntry;
}

function indexEntries(
  entries: readonly CodexEntry[],
  label: string,
): Map<string, CodexEntry> {
  const map = new Map<string, CodexEntry>();
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    if (!e?.id) {
      throw new CodexAutoJournalError(
        "invalid_entry",
        `${label}[${i}] missing id`,
      );
    }
    if (map.has(e.id)) {
      throw new CodexAutoJournalError(
        "duplicate_entry",
        `duplicate ${label} entry ${e.id}`,
      );
    }
    map.set(e.id, e);
  }
  return map;
}

function compareId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sameIdList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((id, i) => id === b[i]);
}

/** Deterministic journal id from book + transaction (no clock/random). */
function stableJournalId(bookId: string, txId: string): string {
  const digest = createHash("sha256")
    .update(JSON.stringify(["auto-journal", bookId, txId]))
    .digest("hex")
    .slice(0, 16);
  return `auto-journal:${digest}`;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return false;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((value, index) => deepEqual(value, b[index]));
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const aKeys = Object.keys(a as object).sort(compareId);
  const bKeys = Object.keys(b as object).sort(compareId);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key, index) =>
    key === bKeys[index]
    && deepEqual(
      (a as Record<string, unknown>)[key],
      (b as Record<string, unknown>)[key],
    )
  );
}
