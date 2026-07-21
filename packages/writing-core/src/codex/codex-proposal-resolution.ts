/**
 * P9·RECON-POLICY — pure field-level three-way proposal acceptance planner.
 * No IO. Decides apply / noop / conflict for a single-field update intent
 * against base snapshot + current canonical entry.
 */
import {
  CodexEntryPatchSchema,
  CodexEntrySchema,
  CodexMutationIntentSchema,
  type CodexEntry,
  type CodexMutationIntent,
} from "@muses/writing-contracts";
import { applyCodexEntryPatch } from "./apply-codex-entry-patch.js";

export type CodexProposalUpdateIntent = Extract<
  CodexMutationIntent,
  { action: "update" }
>;

export type CodexProposalFieldResolution =
  | {
      readonly status: "apply";
      /** Update intent with expectedVersion = current.version (OCC). */
      readonly intent: CodexProposalUpdateIntent;
      /** True when current.version !== original intent.expectedVersion. */
      readonly rebased: boolean;
    }
  | {
      readonly status: "noop";
      readonly reason: string;
      readonly path: string;
      readonly value: unknown;
    }
  | {
      readonly status: "conflict";
      readonly reason: string;
      readonly path: string;
      readonly base: unknown;
      readonly current: unknown;
      readonly proposed: unknown;
    };

export interface PlanCodexProposalFieldResolutionArgs {
  /** Canonical entry at accept time. */
  readonly current: CodexEntry;
  /**
   * Entry snapshot (or equivalent) at proposal `baseVersion`.
   * Used only to read the baseline field value for three-way compare.
   */
  readonly base: CodexEntry;
  /** Pending update intent from the proposal (single field op). */
  readonly intent: CodexProposalUpdateIntent;
  /**
   * Edit-then-accept: override the proposed final field value. Presence of the
   * property (including explicit undefined) selects this author-confirmed path.
   */
  readonly editedProposed?: unknown;
}

export class CodexProposalResolutionError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "CodexProposalResolutionError";
    this.code = code;
  }
}

/**
 * Field-level three-way acceptance:
 * - current == proposed → noop (already applied; no version bump intent)
 * - current == base (path unchanged) → apply, rebase expectedVersion to current.version
 * - current != base AND current != proposed → conflict (divergent edit)
 * - appendUnique may rebase only when current is a safe push-extension of base
 *   (base is an order-preserving prefix; suffix items unique). Deletion / reorder /
 *   replace on the same path is divergent_path_edit
 * - edit-then-accept is based on current and therefore intentionally bypasses
 *   the old baseline comparison while retaining OCC on current.version
 *
 * Fail-closed on missing/malformed base/current/path/intent shape.
 */
export function planCodexProposalFieldResolution(
  args: PlanCodexProposalFieldResolutionArgs,
): CodexProposalFieldResolution {
  if (args.current == null || typeof args.current !== "object") {
    throw new CodexProposalResolutionError("missing_current", "current entry is required");
  }
  if (args.base == null || typeof args.base !== "object") {
    throw new CodexProposalResolutionError("missing_base", "base entry is required");
  }
  if (!args.intent || args.intent.action !== "update") {
    throw new CodexProposalResolutionError(
      "invalid_intent",
      "only update intents are supported",
    );
  }
  if (!Array.isArray(args.intent.patch?.ops) || args.intent.patch.ops.length !== 1) {
    throw new CodexProposalResolutionError(
      "invalid_ops",
      "resolution requires exactly one patch op",
    );
  }
  const parsedCurrent = CodexEntrySchema.safeParse(args.current);
  if (!parsedCurrent.success) {
    throw new CodexProposalResolutionError("invalid_current", parsedCurrent.error.message);
  }
  const parsedBase = CodexEntrySchema.safeParse(args.base);
  if (!parsedBase.success) {
    throw new CodexProposalResolutionError("invalid_base", parsedBase.error.message);
  }
  const parsedIntent = CodexMutationIntentSchema.safeParse(args.intent);
  if (!parsedIntent.success || parsedIntent.data.action !== "update") {
    throw new CodexProposalResolutionError(
      "invalid_intent",
      parsedIntent.success ? "only update intents are supported" : parsedIntent.error.message,
    );
  }

  const current = parsedCurrent.data;
  const base = parsedBase.data;
  const intent = parsedIntent.data as CodexProposalUpdateIntent;

  if (current.id !== intent.id || base.id !== intent.id) {
    throw new CodexProposalResolutionError(
      "id_mismatch",
      "base/current id must match intent.id",
    );
  }
  if (current.kind !== intent.kind || base.kind !== intent.kind) {
    throw new CodexProposalResolutionError(
      "kind_mismatch",
      "base/current kind must match intent.kind",
    );
  }
  if (base.version !== intent.baseVersion) {
    throw new CodexProposalResolutionError(
      "base_version_mismatch",
      `base.version ${base.version} must equal intent.baseVersion ${intent.baseVersion}`,
    );
  }
  if (current.version < base.version) {
    throw new CodexProposalResolutionError(
      "current_version_before_base",
      "current.version cannot precede the proposal baseline",
    );
  }
  if (intent.patch.kind !== intent.kind) {
    throw new CodexProposalResolutionError(
      "patch_kind_mismatch",
      "patch.kind must match intent.kind",
    );
  }

  const canonicalPatch = CodexEntryPatchSchema.parse(intent.patch);
  const op = canonicalPatch.ops[0]!;
  const path = op.field;
  if (typeof path !== "string" || path.trim().length === 0) {
    throw new CodexProposalResolutionError("missing_path", "patch field path is required");
  }

  const baseValue = getAt(base, path);
  const currentValue = getAt(current, path);
  const hasEditedProposed = Object.prototype.hasOwnProperty.call(args, "editedProposed");

  if (hasEditedProposed) {
    const editedPatch = CodexEntryPatchSchema.safeParse({
      kind: intent.kind,
      ops: [args.editedProposed === undefined
        ? { op: "unset", field: path }
        : { op: "set", field: path, value: args.editedProposed }],
    });
    if (!editedPatch.success) {
      throw new CodexProposalResolutionError("invalid_edited_value", editedPatch.error.message);
    }
    let changed: boolean;
    try {
      changed = applyCodexEntryPatch(current, editedPatch.data).changed;
    } catch (error) {
      throw new CodexProposalResolutionError(
        "invalid_edited_value",
        error instanceof Error ? error.message : String(error),
      );
    }
    if (!changed) {
      return {
        status: "noop",
        reason: "current_equals_edited_proposed",
        path,
        value: currentValue,
      };
    }
    const { proposed: _oldProposed, ...evidenceWithoutProposed } = intent.evidence;
    const editedIntent = parseResolvedIntent({
      ...intent,
      expectedVersion: current.version,
      patch: editedPatch.data,
      evidence: {
        ...evidenceWithoutProposed,
        ...(args.editedProposed !== undefined
          ? { proposed: args.editedProposed }
          : {}),
      },
    });
    return {
      status: "apply",
      intent: editedIntent,
      rebased: current.version !== intent.expectedVersion,
    };
  }

  let proposedValue: unknown;
  let currentAlreadySatisfies = false;
  try {
    const proposedEntry = applyCodexEntryPatch(base, canonicalPatch).entry;
    proposedValue = getAt(proposedEntry, path);
    if (op.op === "appendUnique") {
      currentAlreadySatisfies = !applyCodexEntryPatch(current, canonicalPatch).changed;
    } else {
      currentAlreadySatisfies = deepEqual(currentValue, proposedValue);
    }
  } catch (error) {
    throw new CodexProposalResolutionError(
      "invalid_patch",
      error instanceof Error ? error.message : String(error),
    );
  }

  // Already at proposed → noop (no extra version bump)
  if (currentAlreadySatisfies) {
    return {
      status: "noop",
      reason: "current_equals_proposed",
      path,
      value: currentValue,
    };
  }

  // Divergent same-path edits conflict. appendUnique may continue only when
  // current is a safe push-extension of base (sibling unique appends).
  if (op.op === "appendUnique") {
    if (
      !deepEqual(currentValue, baseValue)
      && !isSafeAppendUniqueExtension(baseValue, currentValue)
    ) {
      return {
        status: "conflict",
        reason: "divergent_path_edit",
        path,
        base: baseValue,
        current: currentValue,
        proposed: proposedValue,
      };
    }
  } else if (
    !deepEqual(currentValue, baseValue)
    && !deepEqual(currentValue, proposedValue)
  ) {
    return {
      status: "conflict",
      reason: "divergent_path_edit",
      path,
      base: baseValue,
      current: currentValue,
      proposed: proposedValue,
    };
  }

  // Path unchanged since base (unrelated version bumps ok) → apply with OCC on current
  // OR current somehow equals base but not proposed (normal apply)
  // OR appendUnique with safe sibling growth and value still absent
  const rebased = current.version !== intent.expectedVersion;
  const nextIntent = parseResolvedIntent({
    ...intent,
    expectedVersion: current.version,
    patch: canonicalPatch,
  });

  return {
    status: "apply",
    intent: nextIntent,
    rebased,
  };
}

/**
 * True when `current` is a push-only extension of `base`: base elements remain
 * in order as a prefix, and every extra current item is unique in current.
 * Deletion, reorder, or in-place replace → false.
 */
function isSafeAppendUniqueExtension(base: unknown, current: unknown): boolean {
  if (!Array.isArray(base) || !Array.isArray(current)) return false;
  if (current.length < base.length) return false;
  for (let i = 0; i < base.length; i += 1) {
    if (!deepEqual(base[i], current[i])) return false;
  }
  for (let i = base.length; i < current.length; i += 1) {
    const item = current[i];
    for (let j = 0; j < i; j += 1) {
      if (deepEqual(current[j], item)) return false;
    }
  }
  return true;
}

function parseResolvedIntent(input: unknown): CodexProposalUpdateIntent {
  const parsed = CodexMutationIntentSchema.safeParse(input);
  if (!parsed.success || parsed.data.action !== "update") {
    throw new CodexProposalResolutionError(
      "invalid_resolved_intent",
      parsed.success ? "resolved intent must be update" : parsed.error.message,
    );
  }
  return parsed.data as CodexProposalUpdateIntent;
}

// ── helpers (local; pure) ──────────────────────────────────────────────

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return false;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a as object).sort();
  const bk = Object.keys(b as object).sort();
  if (ak.length !== bk.length) return false;
  return ak.every(
    (k, i) =>
      k === bk[i]
      && deepEqual(
        (a as Record<string, unknown>)[k],
        (b as Record<string, unknown>)[k],
      ),
  );
}

function pathParts(field: string): string[] {
  return field.split(".").filter(Boolean);
}

function getAt(entry: CodexEntry, field: string): unknown {
  let cur: unknown = entry;
  for (const part of pathParts(field)) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}
