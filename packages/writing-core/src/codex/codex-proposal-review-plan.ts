/**
 * P9 proposal review — pure multi-intent acceptance planner.
 * Expands Architect multi-op proposals into field rows, three-way compares
 * each path (via planCodexProposalFieldResolution), then merges apply ops
 * into one update intent per entry for a single batch write.
 * No IO. Does not mutate resolution module.
 */
import {
  CodexChangeProposalSchema,
  CodexEntrySchema,
  CodexMutationIntentSchema,
  type CodexChangeProposal,
  type CodexEntry,
  type CodexKind,
  type CodexMutationIntent,
} from "@muses/writing-contracts";
import {
  planCodexProposalFieldResolution,
  CodexProposalResolutionError,
} from "./codex-proposal-resolution.js";

export type CodexProposalReviewStatus = "applied" | "noop" | "conflict";

export type CodexProposalFieldEdit = {
  readonly intentIndex: number;
  readonly field: string;
  readonly kind: "set" | "unset";
  readonly value?: unknown;
};

export type CodexProposalFieldRow = {
  readonly intentIndex: number;
  readonly field: string;
  readonly base: unknown;
  readonly current: unknown;
  readonly proposed: unknown;
  readonly evidence: string;
  readonly outcome: "apply" | "noop" | "conflict";
};

export type CodexProposalReviewConflict = {
  readonly intentIndex: number;
  readonly field: string;
  readonly reason: string;
  readonly base: unknown;
  readonly current: unknown;
  readonly proposed: unknown;
};

export interface PlanCodexProposalDecisionArgs {
  readonly proposal: CodexChangeProposal;
  /** Live canonical entries at accept time. */
  readonly currentEntries: readonly CodexEntry[];
  /**
   * Baseline entry snapshots keyed by intent index (same order as
   * proposal.intents). Required for update/archive; unused for create.
   */
  readonly baseByIntentIndex: ReadonlyArray<CodexEntry | null | undefined>;
  /** Optional author edits applied before three-way compare. */
  readonly edits?: readonly CodexProposalFieldEdit[];
}

export interface CodexProposalDecisionPlan {
  readonly status: CodexProposalReviewStatus;
  /** Empty when status is noop or conflict. Schema-parsed. */
  readonly intents: readonly CodexMutationIntent[];
  readonly fieldRows: readonly CodexProposalFieldRow[];
  readonly conflicts: readonly CodexProposalReviewConflict[];
}

export class CodexProposalReviewPlanError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "CodexProposalReviewPlanError";
    this.code = code;
  }
}

/**
 * Plan accept/reject materialization for one pending/conflict proposal.
 */
export function planCodexProposalDecision(
  args: PlanCodexProposalDecisionArgs,
): CodexProposalDecisionPlan {
  const proposal = CodexChangeProposalSchema.parse(args.proposal);
  if (proposal.status !== "pending" && proposal.status !== "conflict") {
    throw new CodexProposalReviewPlanError(
      "invalid_status",
      `proposal status must be pending|conflict, got ${proposal.status}`,
    );
  }
  if (!Array.isArray(proposal.intents) || proposal.intents.length === 0) {
    throw new CodexProposalReviewPlanError(
      "empty_intents",
      "proposal has no intents",
    );
  }

  const currentById = indexCurrent(args.currentEntries);
  const editsByKey = indexEdits(args.edits ?? []);

  // Fail closed: create+update same id, duplicate path targets
  assertNoDuplicateTargets(proposal.intents);

  const fieldRows: CodexProposalFieldRow[] = [];
  const conflicts: CodexProposalReviewConflict[] = [];
  /** Pending apply pieces before merge */
  const applyPieces: ApplyPiece[] = [];
  let anyApply = false;
  let anyConflict = false;

  for (let intentIndex = 0; intentIndex < proposal.intents.length; intentIndex++) {
    const intent = CodexMutationIntentSchema.parse(proposal.intents[intentIndex]!);

    if (intent.action === "create") {
      const r = planCreate(intent, intentIndex, currentById);
      if (r.kind === "conflict") {
        anyConflict = true;
        conflicts.push(r.conflict);
        fieldRows.push(r.row);
      } else if (r.kind === "noop") {
        fieldRows.push(r.row);
      } else {
        anyApply = true;
        applyPieces.push(r.piece);
        fieldRows.push(r.row);
      }
      continue;
    }

    if (intent.action === "archive") {
      const base = requireBase(args.baseByIntentIndex, intentIndex, intent.id);
      const current = currentById.get(intent.id);
      const r = planArchive(intent, intentIndex, base, current);
      if (r.kind === "conflict") {
        anyConflict = true;
        conflicts.push(r.conflict);
        fieldRows.push(r.row);
      } else if (r.kind === "noop") {
        fieldRows.push(r.row);
      } else {
        anyApply = true;
        applyPieces.push(r.piece);
        fieldRows.push(r.row);
      }
      continue;
    }

    // update — expand ops
    const base = requireBase(args.baseByIntentIndex, intentIndex, intent.id);
    const current = currentById.get(intent.id);
    if (!current) {
      anyConflict = true;
      const conflict: CodexProposalReviewConflict = {
        intentIndex,
        field: "$entry",
        reason: "missing_current_for_update",
        base: null,
        current: null,
        proposed: null,
      };
      conflicts.push(conflict);
      continue;
    }

    for (const op of intent.patch.ops) {
      const field = op.field;
      const editKey = `${intentIndex}\0${field}`;
      const edit = editsByKey.get(editKey);

      const singleIntent = {
        ...intent,
        patch: {
          kind: intent.kind,
          ops: [op],
        },
      } as Extract<CodexMutationIntent, { action: "update" }>;

      try {
        const resolution =
          edit !== undefined
            ? planCodexProposalFieldResolution({
                current,
                base,
                intent: singleIntent,
                editedProposed:
                  edit.kind === "unset" ? undefined : edit.value,
              })
            : planCodexProposalFieldResolution({
                current,
                base,
                intent: singleIntent,
              });

        const baseVal = getAt(base, field);
        const currentVal = getAt(current, field);
        let proposedVal: unknown =
          op.op === "set" || op.op === "appendUnique" ? op.value : undefined;
        if (edit !== undefined) {
          proposedVal = edit.kind === "unset" ? undefined : edit.value;
        }

        if (resolution.status === "conflict") {
          anyConflict = true;
          conflicts.push({
            intentIndex,
            field,
            reason: resolution.reason,
            base: resolution.base,
            current: resolution.current,
            proposed: resolution.proposed,
          });
          fieldRows.push({
            intentIndex,
            field,
            base: resolution.base,
            current: resolution.current,
            proposed: resolution.proposed,
            evidence: intent.evidence.note,
            outcome: "conflict",
          });
        } else if (resolution.status === "noop") {
          fieldRows.push({
            intentIndex,
            field,
            base: baseVal,
            current: currentVal,
            proposed: resolution.value,
            evidence: intent.evidence.note,
            outcome: "noop",
          });
        } else {
          anyApply = true;
          applyPieces.push({
            kind: "update",
            intentIndex,
            entryId: intent.id,
            entryKind: intent.kind,
            expectedVersion: resolution.intent.expectedVersion,
            baseVersion: resolution.intent.baseVersion,
            sourceChapter: intent.sourceChapter,
            evidenceNote: intent.evidence.note,
            evidenceRefs: [...(intent.evidence.refs ?? [])],
            ops: [...resolution.intent.patch.ops],
          });
          fieldRows.push({
            intentIndex,
            field,
            base: baseVal,
            current: currentVal,
            proposed: proposedVal,
            evidence: intent.evidence.note,
            outcome: "apply",
          });
        }
      } catch (err) {
        const message =
          err instanceof CodexProposalResolutionError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : String(err);
        anyConflict = true;
        conflicts.push({
          intentIndex,
          field,
          reason: message,
          base: getAt(base, field),
          current: getAt(current, field),
          proposed:
            op.op === "set" || op.op === "appendUnique" ? op.value : null,
        });
        fieldRows.push({
          intentIndex,
          field,
          base: getAt(base, field),
          current: getAt(current, field),
          proposed:
            op.op === "set" || op.op === "appendUnique" ? op.value : null,
          evidence: intent.evidence.note,
          outcome: "conflict",
        });
      }
    }
  }

  // Stable sort rows/conflicts
  fieldRows.sort((a, b) => {
    if (a.intentIndex !== b.intentIndex) return a.intentIndex - b.intentIndex;
    return cmpRaw(a.field, b.field);
  });
  conflicts.sort((a, b) => {
    if (a.intentIndex !== b.intentIndex) return a.intentIndex - b.intentIndex;
    return cmpRaw(a.field, b.field);
  });

  if (anyConflict) {
    return {
      status: "conflict",
      intents: [],
      fieldRows,
      conflicts,
    };
  }

  if (!anyApply) {
    return {
      status: "noop",
      intents: [],
      fieldRows,
      conflicts: [],
    };
  }

  const intents = mergeApplyPieces(applyPieces);
  return {
    status: "applied",
    intents,
    fieldRows,
    conflicts: [],
  };
}

// ── create / archive ───────────────────────────────────────────────────

type ApplyPiece =
  | {
      kind: "update";
      intentIndex: number;
      entryId: string;
      entryKind: CodexKind;
      expectedVersion: number;
      baseVersion: number;
      sourceChapter: number;
      evidenceNote: string;
      evidenceRefs: string[];
      ops: readonly unknown[];
    }
  | {
      kind: "create";
      intent: CodexMutationIntent;
    }
  | {
      kind: "archive";
      intent: CodexMutationIntent;
    };

function planCreate(
  intent: Extract<CodexMutationIntent, { action: "create" }>,
  intentIndex: number,
  currentById: Map<string, CodexEntry>,
):
  | { kind: "apply"; piece: ApplyPiece; row: CodexProposalFieldRow }
  | { kind: "noop"; row: CodexProposalFieldRow }
  | { kind: "conflict"; conflict: CodexProposalReviewConflict; row: CodexProposalFieldRow } {
  const entryId = intent.entry.id;
  if (!entryId || entryId.trim().length === 0) {
    const conflict = {
      intentIndex,
      field: "id",
      reason: "create_requires_id",
      base: null,
      current: null,
      proposed: intent.entry,
    };
    return {
      kind: "conflict",
      conflict,
      row: {
        intentIndex,
        field: "id",
        base: null,
        current: null,
        proposed: intent.entry,
        evidence: intent.evidence.note,
        outcome: "conflict",
      },
    };
  }
  if (currentById.has(entryId)) {
    const conflict = {
      intentIndex,
      field: "$entry",
      reason: "create_id_already_exists",
      base: null,
      current: currentById.get(entryId)!.id,
      proposed: entryId,
    };
    return {
      kind: "conflict",
      conflict,
      row: {
        intentIndex,
        field: "$entry",
        base: null,
        current: entryId,
        proposed: entryId,
        evidence: intent.evidence.note,
        outcome: "conflict",
      },
    };
  }

  // Accept create → force status active on entry
  const accepted = CodexMutationIntentSchema.parse({
    ...intent,
    entry: {
      ...intent.entry,
      status: "active",
    },
  });

  return {
    kind: "apply",
    piece: { kind: "create", intent: accepted },
    row: {
      intentIndex,
      field: "$create",
      base: null,
      current: null,
      proposed: accepted.action === "create" ? accepted.entry : null,
      evidence: intent.evidence.note,
      outcome: "apply",
    },
  };
}

function planArchive(
  intent: Extract<CodexMutationIntent, { action: "archive" }>,
  intentIndex: number,
  base: CodexEntry,
  current: CodexEntry | undefined,
):
  | { kind: "apply"; piece: ApplyPiece; row: CodexProposalFieldRow }
  | { kind: "noop"; row: CodexProposalFieldRow }
  | { kind: "conflict"; conflict: CodexProposalReviewConflict; row: CodexProposalFieldRow } {
  if (!current) {
    const conflict = {
      intentIndex,
      field: "status",
      reason: "archive_missing_current",
      base: base.version,
      current: null,
      proposed: "archived",
    };
    return {
      kind: "conflict",
      conflict,
      row: {
        intentIndex,
        field: "status",
        base: base.status,
        current: null,
        proposed: "archived",
        evidence: intent.evidence.note,
        outcome: "conflict",
      },
    };
  }
  if (current.status === "archived") {
    return {
      kind: "noop",
      row: {
        intentIndex,
        field: "status",
        base: base.status,
        current: current.status,
        proposed: "archived",
        evidence: intent.evidence.note,
        outcome: "noop",
      },
    };
  }
  // archive only when current.version == baseVersion (no unrelated bumps)
  if (current.version !== intent.baseVersion || current.version !== base.version) {
    const conflict = {
      intentIndex,
      field: "status",
      reason: "archive_requires_exact_base_version",
      base: base.version,
      current: current.version,
      proposed: "archived",
    };
    return {
      kind: "conflict",
      conflict,
      row: {
        intentIndex,
        field: "status",
        base: base.status,
        current: current.status,
        proposed: "archived",
        evidence: intent.evidence.note,
        outcome: "conflict",
      },
    };
  }

  const accepted = CodexMutationIntentSchema.parse({
    ...intent,
    expectedVersion: current.version,
  });

  return {
    kind: "apply",
    piece: { kind: "archive", intent: accepted },
    row: {
      intentIndex,
      field: "status",
      base: base.status,
      current: current.status,
      proposed: "archived",
      evidence: intent.evidence.note,
      outcome: "apply",
    },
  };
}

// ── merge apply pieces ─────────────────────────────────────────────────

function mergeApplyPieces(
  pieces: readonly ApplyPiece[],
): CodexMutationIntent[] {
  const creates: CodexMutationIntent[] = [];
  const archives: CodexMutationIntent[] = [];
  const updateBuckets = new Map<
    string,
    {
      entryId: string;
      entryKind: string;
      expectedVersion: number;
      baseVersion: number;
      sourceChapter: number;
      notes: string[];
      refs: string[];
      ops: Array<{ op: string; field: string; value?: unknown }>;
      paths: Set<string>;
    }
  >();

  for (const piece of pieces) {
    if (piece.kind === "create") {
      creates.push(piece.intent);
      continue;
    }
    if (piece.kind === "archive") {
      archives.push(piece.intent);
      continue;
    }
    let bucket = updateBuckets.get(piece.entryId);
    if (!bucket) {
      bucket = {
        entryId: piece.entryId,
        entryKind: piece.entryKind as string,
        expectedVersion: piece.expectedVersion,
        baseVersion: piece.baseVersion,
        sourceChapter: piece.sourceChapter,
        notes: [],
        refs: [],
        ops: [],
        paths: new Set(),
      };
      updateBuckets.set(piece.entryId, bucket);
    } else if (
      bucket.expectedVersion !== piece.expectedVersion
      || bucket.entryKind !== piece.entryKind
    ) {
      throw new CodexProposalReviewPlanError(
        "merge_occ_mismatch",
        `cannot merge updates for ${piece.entryId}: OCC/kind mismatch`,
      );
    }
    bucket.notes.push(piece.evidenceNote);
    for (const r of piece.evidenceRefs) {
      if (!bucket.refs.includes(r)) bucket.refs.push(r);
    }
    for (const op of piece.ops as Array<{ op: string; field: string; value?: unknown }>) {
      if (bucket.paths.has(op.field)) {
        throw new CodexProposalReviewPlanError(
          "duplicate_path_merge",
          `duplicate path ${op.field} while merging ${piece.entryId}`,
        );
      }
      bucket.paths.add(op.field);
      bucket.ops.push(op);
    }
  }

  const updates: CodexMutationIntent[] = [];
  for (const bucket of [...updateBuckets.values()].sort((a, b) =>
    cmpRaw(a.entryId, b.entryId),
  )) {
    bucket.ops.sort((a, b) => cmpRaw(a.field, b.field));
    updates.push(
      CodexMutationIntentSchema.parse({
        action: "update",
        id: bucket.entryId,
        kind: bucket.entryKind,
        expectedVersion: bucket.expectedVersion,
        baseVersion: bucket.baseVersion,
        patch: {
          kind: bucket.entryKind,
          ops: bucket.ops,
        },
        evidence: {
          note: dedupeJoin(bucket.notes, " | ") || "review-accept",
          refs: [...bucket.refs].sort(cmpRaw),
        },
        sourceChapter: bucket.sourceChapter,
      }),
    );
  }

  // Stable order: creates, updates, archives by id
  creates.sort((a, b) => {
    const idA = a.action === "create" ? (a.entry.id ?? a.entry.name) : "";
    const idB = b.action === "create" ? (b.entry.id ?? b.entry.name) : "";
    return cmpRaw(idA, idB);
  });
  archives.sort((a, b) =>
    cmpRaw(
      a.action === "archive" ? a.id : "",
      b.action === "archive" ? b.id : "",
    ),
  );

  return [...creates, ...updates, ...archives];
}

// ── guards ─────────────────────────────────────────────────────────────

function assertNoDuplicateTargets(
  intents: readonly CodexMutationIntent[],
): void {
  const createIds = new Set<string>();
  const updateIds = new Set<string>();
  const archiveIds = new Set<string>();
  const pathKeys = new Set<string>();

  for (let i = 0; i < intents.length; i++) {
    const intent = intents[i]!;
    if (intent.action === "create") {
      const id = intent.entry.id;
      if (id) {
        if (createIds.has(id) || updateIds.has(id) || archiveIds.has(id)) {
          throw new CodexProposalReviewPlanError(
            "duplicate_target",
            `create id ${id} collides with another intent`,
          );
        }
        createIds.add(id);
      }
      continue;
    }
    if (intent.action === "archive") {
      if (createIds.has(intent.id) || updateIds.has(intent.id) || archiveIds.has(intent.id)) {
        throw new CodexProposalReviewPlanError(
          "duplicate_target",
          `archive id ${intent.id} collides with another intent`,
        );
      }
      archiveIds.add(intent.id);
      continue;
    }
    // update
    if (createIds.has(intent.id)) {
      throw new CodexProposalReviewPlanError(
        "create_update_same_id",
        `create+update both target ${intent.id}`,
      );
    }
    updateIds.add(intent.id);
    for (const op of intent.patch.ops) {
      const key = `${intent.id}\0${op.field}`;
      if (pathKeys.has(key)) {
        throw new CodexProposalReviewPlanError(
          "duplicate_path",
          `duplicate path ${op.field} on ${intent.id}`,
        );
      }
      pathKeys.add(key);
    }
  }
}

function indexCurrent(entries: readonly CodexEntry[]): Map<string, CodexEntry> {
  const map = new Map<string, CodexEntry>();
  for (let i = 0; i < entries.length; i++) {
    const parsed = CodexEntrySchema.safeParse(entries[i]);
    if (!parsed.success) {
      throw new CodexProposalReviewPlanError(
        "invalid_current_entry",
        `currentEntries[${i}]: ${parsed.error.message}`,
      );
    }
    if (map.has(parsed.data.id)) {
      throw new CodexProposalReviewPlanError(
        "duplicate_current_id",
        `duplicate current entry ${parsed.data.id}`,
      );
    }
    map.set(parsed.data.id, parsed.data);
  }
  return map;
}

function indexEdits(
  edits: readonly CodexProposalFieldEdit[],
): Map<string, CodexProposalFieldEdit> {
  const map = new Map<string, CodexProposalFieldEdit>();
  for (const e of edits) {
    const key = `${e.intentIndex}\0${e.field}`;
    if (map.has(key)) {
      throw new CodexProposalReviewPlanError(
        "duplicate_edit",
        `duplicate edit for intent ${e.intentIndex} field ${e.field}`,
      );
    }
    map.set(key, e);
  }
  return map;
}

function requireBase(
  bases: ReadonlyArray<CodexEntry | null | undefined>,
  intentIndex: number,
  intentId: string,
): CodexEntry {
  const raw = bases[intentIndex];
  if (raw == null) {
    throw new CodexProposalReviewPlanError(
      "missing_base",
      `baseByIntentIndex[${intentIndex}] missing for ${intentId}`,
    );
  }
  const parsed = CodexEntrySchema.safeParse(raw);
  if (!parsed.success) {
    throw new CodexProposalReviewPlanError(
      "invalid_base",
      `baseByIntentIndex[${intentIndex}]: ${parsed.error.message}`,
    );
  }
  if (parsed.data.id !== intentId) {
    throw new CodexProposalReviewPlanError(
      "base_id_mismatch",
      `base id ${parsed.data.id} !== intent id ${intentId}`,
    );
  }
  return parsed.data;
}

// ── helpers ────────────────────────────────────────────────────────────

function cmpRaw(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function getAt(entry: CodexEntry, field: string): unknown {
  let cur: unknown = entry;
  for (const part of field.split(".").filter(Boolean)) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function dedupeJoin(parts: readonly string[], sep: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const t = p.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out.join(sep);
}
