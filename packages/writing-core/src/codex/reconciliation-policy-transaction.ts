/**
 * Reversible ordinary-exception transaction for RECON-POLICY AUTO updates.
 * Crash recovery is owned by the later book transaction manifest kernel.
 */
import {
  CodexEntryPatchSchema,
  CodexMutationIntentSchema,
  type CodexEntry,
  type CodexEntryInput,
  type CodexMutationIntent,
} from "@muses/writing-contracts";
import { applyCodexEntryPatch } from "./apply-codex-entry-patch.js";
import type { CodexStore } from "./fs-codex-store.js";
import { classifyReconcilerIntent } from "./reconciliation-policy.js";

type AutoUpdateIntent = Extract<CodexMutationIntent, { action: "update" }>;

export interface ReconciliationAutoTransactionResult {
  readonly changedIds: readonly string[];
  readonly intents: readonly AutoUpdateIntent[];
  readonly before: readonly CodexEntry[];
  readonly after: readonly CodexEntry[];
  /** Idempotent in-process rollback for a later ordinary failure. */
  readonly undo: () => void;
}

export class ReconciliationAutoTransactionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ReconciliationAutoTransactionError";
    this.code = code;
  }
}

export function applyReconciliationAutoTransaction(
  store: CodexStore,
  inputs: readonly CodexMutationIntent[],
): ReconciliationAutoTransactionResult {
  if (inputs.length === 0) {
    return { changedIds: [], intents: [], before: [], after: [], undo: () => undefined };
  }

  const currentById = new Map(store.list().map((entry) => [entry.id, entry]));
  const seen = new Set<string>();
  const intents: AutoUpdateIntent[] = [];
  const beforeById = new Map<string, CodexEntry>();
  const ops: Array<{
    input: CodexEntryInput;
    expectedVersion: number;
    source: CodexEntry["source"];
  }> = [];

  for (let index = 0; index < inputs.length; index++) {
    const parsed = CodexMutationIntentSchema.safeParse(inputs[index]);
    if (!parsed.success || parsed.data.action !== "update") {
      throw new ReconciliationAutoTransactionError(
        "invalid_auto_intent",
        parsed.success
          ? `AUTO intent at ${index} must be update`
          : parsed.error.message,
      );
    }
    const intent = parsed.data as AutoUpdateIntent;
    if (seen.has(intent.id)) {
      throw new ReconciliationAutoTransactionError(
        "duplicate_auto_id",
        `duplicate AUTO target ${intent.id}`,
      );
    }
    seen.add(intent.id);
    const current = currentById.get(intent.id);
    if (!current) {
      throw new ReconciliationAutoTransactionError(
        "missing_auto_target",
        `missing AUTO target ${intent.id}`,
      );
    }
    for (const op of intent.patch.ops) {
      const classified = classifyReconcilerIntent({
        intent: {
          ...intent,
          patch: { kind: intent.kind, ops: [op] } as AutoUpdateIntent["patch"],
        },
        baseEntry: current,
      });
      if (classified.decision !== "AUTO") {
        throw new ReconciliationAutoTransactionError(
          "non_auto_intent",
          `${intent.id}:${op.field} classified ${classified.decision}: ${classified.reason}`,
        );
      }
    }
    const patch = CodexEntryPatchSchema.parse(intent.patch);
    const preview = applyCodexEntryPatch(current, patch);
    if (!preview.changed) {
      continue;
    }
    intents.push(intent);
    beforeById.set(intent.id, structuredClone(current));
    ops.push({
      input: {
        ...(preview.entry as unknown as CodexEntryInput),
        id: intent.id,
      },
      expectedVersion: intent.expectedVersion,
      source: current.source,
    });
  }

  const applied = store.applyBatchForSeed(ops);
  const changedIdSet = new Set(applied.changedIds);
  const changedIds = [...changedIdSet].sort(compareRaw);
  const changedIntents = intents.filter((intent) => changedIdSet.has(intent.id));
  const before = changedIds.map((id) => structuredClone(beforeById.get(id)!));
  const after = changedIds.map((id) => {
    const entry = store.get(id);
    if (!entry) {
      throw new ReconciliationAutoTransactionError(
        "missing_applied_target",
        `AUTO target ${id} disappeared after apply`,
      );
    }
    return entry;
  });

  let undone = false;
  return {
    changedIds,
    intents: changedIntents,
    before,
    after,
    undo: () => {
      if (undone) return;
      applied.undo();
      undone = true;
    },
  };
}

function compareRaw(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
