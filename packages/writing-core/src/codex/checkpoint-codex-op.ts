import {
  CodexOpSchema,
  type CheckpointCodexOp,
  type CodexEntry,
  type CodexOp,
} from "@muses/writing-contracts";

/**
 * Checkpoint readers accept pre-P9 versionless ops so old runs can reopen and
 * be inspected. They must never be rebased onto the current canonical version:
 * without the original baseline there is no valid OCC comparison. A retry must
 * regenerate such a proposal before approval.
 */
export function requireOccCodexOpsForApproval(
  ops: readonly CheckpointCodexOp[],
): CodexOp[] {
  return ops.map((op) => {
    if (!("expectedVersion" in op)) {
      throw Object.assign(
        new Error(
          "pre-P9 versionless Codex checkpoint requires proposal regeneration before approval",
        ),
        { code: "version_mismatch" as const },
      );
    }
    return CodexOpSchema.parse(op);
  });
}

/**
 * Read-only OCC preflight for a checkpoint batch. Approval calls this before
 * entering the durable `applying` phase, so a stale but otherwise valid
 * checkpoint remains at the retryable decision gate with zero writes.
 */
export function assertCheckpointCodexOpsCurrent(
  ops: readonly CodexOp[],
  entries: readonly CodexEntry[],
): void {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const seen = new Set<string>();
  for (const op of ops) {
    if (op.type === "upsert") {
      const id = op.entry.id;
      if (id !== undefined && byId.has(id)) {
        throw occError(`upsert id ${id} already exists`);
      }
      if (id !== undefined) {
        if (seen.has(id)) throw occError(`duplicate target ${id}`);
        seen.add(id);
      }
      continue;
    }

    if (seen.has(op.id)) throw occError(`duplicate target ${op.id}`);
    seen.add(op.id);
    const current = byId.get(op.id);
    if (!current) throw occError(`missing target ${op.id}`);
    if (current.version !== op.expectedVersion) {
      throw occError(
        `${op.id} expected ${op.expectedVersion} actual ${current.version}`,
      );
    }
    if (op.type === "patch" && current.kind !== op.patch.kind) {
      throw occError(
        `${op.id} kind ${op.patch.kind} does not match ${current.kind}`,
      );
    }
  }
}

function occError(message: string): Error {
  return Object.assign(new Error(`version_mismatch: ${message}`), {
    code: "version_mismatch" as const,
  });
}
