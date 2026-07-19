/**
 * P9·RECON-POLICY — pure deterministic classifier for CodexMutationIntent.
 * No I/O. Decisions: AUTO | PROPOSE | AUTHOR_LOCK | REJECT (+ reason).
 */
import type {
  CodexEntry,
  CodexKind,
  CodexMutationIntent,
} from "@muses/writing-contracts";

export type ReconcilerPolicyDecision =
  | "AUTO"
  | "PROPOSE"
  | "AUTHOR_LOCK"
  | "REJECT";

export interface ClassifyReconcilerIntentResult {
  readonly decision: ReconcilerPolicyDecision;
  readonly reason: string;
}

export interface ClassifyReconcilerIntentArgs {
  readonly intent: CodexMutationIntent;
  /**
   * Current canonical entry — required for update/archive classification and
   * monotonic checks. Ignored for create.
   */
  readonly baseEntry?: CodexEntry | null;
}

/** Forward hookStatus ranks (deferred is not AUTO-forward). */
const HOOK_STATUS_RANK: Record<string, number> = {
  planted: 0,
  progressing: 1,
  pressured: 2,
  near_payoff: 3,
  resolved: 4,
};

/**
 * Classify one CodexMutationIntent for AUTO / PROPOSE / AUTHOR_LOCK / REJECT.
 */
export function classifyReconcilerIntent(
  args: ClassifyReconcilerIntentArgs,
): ClassifyReconcilerIntentResult {
  const { intent, baseEntry } = args;

  const evidenceGate = checkEvidence(intent);
  if (evidenceGate) return evidenceGate;

  if (intent.action === "create") {
    return classifyCreate(intent);
  }

  if (intent.action === "archive") {
    return classifyArchive(intent, baseEntry);
  }

  return classifyUpdate(intent, baseEntry);
}

// ── gates ──────────────────────────────────────────────────────────────

function checkEvidence(
  intent: CodexMutationIntent,
): ClassifyReconcilerIntentResult | null {
  const note = intent.evidence?.note?.trim() ?? "";
  if (note.length === 0) {
    return { decision: "REJECT", reason: "missing_evidence: empty note" };
  }
  const refs = intent.evidence?.refs ?? [];
  if (refs.length === 0) {
    return { decision: "REJECT", reason: "missing_evidence: empty refs" };
  }
  if (refs.some((r) => typeof r !== "string" || r.trim().length === 0)) {
    return { decision: "REJECT", reason: "missing_evidence: blank ref" };
  }
  return null;
}

function requireBaseVersion(
  intent: Extract<CodexMutationIntent, { action: "update" | "archive" }>,
): ClassifyReconcilerIntentResult | null {
  if (
    intent.baseVersion === undefined
    || intent.baseVersion === null
    || !Number.isInteger(intent.baseVersion)
    || intent.baseVersion < 1
  ) {
    return { decision: "REJECT", reason: "missing_baseVersion" };
  }
  return null;
}

function requireBaseEntry(
  intent: Extract<CodexMutationIntent, { action: "update" | "archive" }>,
  baseEntry: CodexEntry | null | undefined,
): ClassifyReconcilerIntentResult | null {
  if (baseEntry == null) {
    return { decision: "REJECT", reason: "missing_baseEntry" };
  }
  if (baseEntry.id !== intent.id) {
    return { decision: "REJECT", reason: "baseEntry_id_mismatch" };
  }
  if (baseEntry.kind !== intent.kind) {
    return { decision: "REJECT", reason: "kind_mismatch_base" };
  }
  if (baseEntry.version !== intent.baseVersion) {
    return {
      decision: "REJECT",
      reason: "baseEntry_version_mismatch",
    };
  }
  if (baseEntry.version !== intent.expectedVersion) {
    return {
      decision: "REJECT",
      reason: "expectedVersion_current_mismatch",
    };
  }
  return null;
}

// ── create / archive ───────────────────────────────────────────────────

function classifyCreate(
  intent: Extract<CodexMutationIntent, { action: "create" }>,
): ClassifyReconcilerIntentResult {
  const kind = intent.entry.kind;
  if (kind === "character" || kind === "hook") {
    return {
      decision: "PROPOSE",
      reason: `create_${kind}_requires_review`,
    };
  }
  return {
    decision: "AUTHOR_LOCK",
    reason: `create_${kind}_author_lock`,
  };
}

function classifyArchive(
  intent: Extract<CodexMutationIntent, { action: "archive" }>,
  baseEntry: CodexEntry | null | undefined,
): ClassifyReconcilerIntentResult {
  const bv = requireBaseVersion(intent);
  if (bv) return bv;
  const be = requireBaseEntry(intent, baseEntry);
  if (be) return be;

  if (
    intent.kind === "secret"
    || intent.kind === "world_rule"
    || intent.kind === "glossary"
  ) {
    return {
      decision: "AUTHOR_LOCK",
      reason: `archive_${intent.kind}_author_lock`,
    };
  }
  return {
    decision: "PROPOSE",
    reason: `archive_${intent.kind}_requires_review`,
  };
}

// ── update ─────────────────────────────────────────────────────────────

function classifyUpdate(
  intent: Extract<CodexMutationIntent, { action: "update" }>,
  baseEntry: CodexEntry | null | undefined,
): ClassifyReconcilerIntentResult {
  const bv = requireBaseVersion(intent);
  if (bv) return bv;
  const be = requireBaseEntry(intent, baseEntry);
  if (be) return be;

  // baseEntry is non-null after gate
  const base = baseEntry as CodexEntry;

  if (intent.patch.kind !== intent.kind) {
    return { decision: "REJECT", reason: "patch_kind_mismatch" };
  }

  if (intent.kind === "secret") {
    return { decision: "AUTHOR_LOCK", reason: "secret_author_lock" };
  }
  if (intent.kind === "world_rule") {
    return { decision: "AUTHOR_LOCK", reason: "world_rule_author_lock" };
  }
  if (intent.kind === "glossary") {
    return { decision: "AUTHOR_LOCK", reason: "glossary_author_lock" };
  }

  const ops = intent.patch.ops;
  if (!ops || ops.length !== 1) {
    return {
      decision: "REJECT",
      reason: ops?.length === 0
        ? "empty_patch_ops"
        : "reconciler_requires_single_field_op",
    };
  }

  const op = ops[0]!;
  return classifyFieldOp({
    kind: intent.kind,
    field: op.field,
    op: op.op,
    value: op.op === "set" || op.op === "appendUnique" ? op.value : undefined,
    baseEntry: base,
    sourceChapter: intent.sourceChapter,
  });
}

interface FieldOpArgs {
  readonly kind: CodexKind;
  readonly field: string;
  readonly op: string;
  readonly value: unknown;
  readonly baseEntry: CodexEntry;
  readonly sourceChapter: number;
}

function classifyFieldOp(args: FieldOpArgs): ClassifyReconcilerIntentResult {
  const { kind, field, op, value, baseEntry, sourceChapter } = args;

  // AUTHOR_LOCK fields (any kind)
  if (
    field === "revealChapter"
    || field === "visibilityRange"
    || field === "data.unknownInfo"
    || field.startsWith("data.unknownInfo.")
  ) {
    return { decision: "AUTHOR_LOCK", reason: `author_lock_field:${field}` };
  }

  // System envelope — always AUTHOR_LOCK (including Hook entry status)
  if (
    field === "status"
    || field === "id"
    || field === "kind"
    || field === "version"
    || field === "source"
    || field === "sourceChapter"
    || field === "createdAt"
    || field === "updatedAt"
    || field === "links"
    || field === "legacyKeys"
  ) {
    return { decision: "AUTHOR_LOCK", reason: `system_envelope:${field}` };
  }

  if (kind === "character") {
    return classifyCharacterField(field, op, value, baseEntry);
  }
  if (kind === "hook") {
    return classifyHookField(field, op, value, baseEntry, sourceChapter);
  }
  if (kind === "cheat") {
    return classifyCheatField(field, op, value, baseEntry);
  }

  return { decision: "REJECT", reason: `unclassified_kind_field:${kind}:${field}` };
}

function classifyCharacterField(
  field: string,
  op: string,
  value: unknown,
  baseEntry: CodexEntry,
): ClassifyReconcilerIntentResult {
  if (field === "data.currentLocation" || field === "data.currentState") {
    if (baseEntry.kind !== "character") {
      return { decision: "REJECT", reason: "location_state_requires_character_base" };
    }
    if (op !== "set") {
      return { decision: "REJECT", reason: `unsupported_op:${field}:${op}` };
    }
    return { decision: "AUTO", reason: `auto_shallow:${field}` };
  }

  if (field === "data.knownInfo") {
    if (op === "appendUnique") {
      return { decision: "AUTO", reason: "auto_knownInfo_append" };
    }
    // set / unset / other → REJECT (not pure monotonic append)
    return { decision: "REJECT", reason: `knownInfo_op_rejected:${op}` };
  }

  if (field === "data.growthArc.currentStage") {
    if (op !== "set") {
      return { decision: "REJECT", reason: `unsupported_op:${field}:${op}` };
    }
    if (
      baseEntry.kind === "character"
      && baseEntry.data.growthArc != null
    ) {
      return { decision: "AUTO", reason: "auto_growth_currentStage" };
    }
    return {
      decision: "PROPOSE",
      reason: "growth_currentStage_without_existing_arc",
    };
  }

  if (
    field === "name"
    || field === "aliases"
    || field === "tags"
    || field === "description"
    || field === "notes"
    || field === "data.role"
    || field === "data.contrastDetail"
    || field === "data.motivation"
    || field === "data.weaknesses"
    || field === "data.blindSpots"
    || field === "data.quirkAllowlist"
    || field === "data.signatureTics"
    || field === "data.voice"
    || field === "data.growthArc"
    || field === "data.behavioralConstraints"
    || field === "data.legacyRoleContent"
  ) {
    return { decision: "PROPOSE", reason: `propose_character_depth:${field}` };
  }

  return { decision: "REJECT", reason: `unclassified_character_field:${field}` };
}

function classifyHookField(
  field: string,
  op: string,
  value: unknown,
  baseEntry: CodexEntry,
  sourceChapter: number,
): ClassifyReconcilerIntentResult {
  if (baseEntry.kind !== "hook") {
    return { decision: "REJECT", reason: "hook_field_requires_hook_base" };
  }

  if (field === "data.lastAdvancedChapter") {
    if (op !== "set") {
      return { decision: "REJECT", reason: `unsupported_op:${field}:${op}` };
    }
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      return { decision: "REJECT", reason: "hook_lastAdvancedChapter_invalid" };
    }
    const prev = baseEntry.data.lastAdvancedChapter ?? 0;
    if (value <= prev) {
      return {
        decision: "REJECT",
        reason: "hook_lastAdvancedChapter_not_monotonic",
      };
    }
    // Optional floor: do not advance into the future beyond this chapter batch
    if (value > sourceChapter) {
      return {
        decision: "REJECT",
        reason: "hook_lastAdvancedChapter_beyond_sourceChapter",
      };
    }
    return { decision: "AUTO", reason: "auto_hook_lastAdvancedChapter" };
  }

  if (field === "data.hookStatus") {
    if (op !== "set") {
      return { decision: "REJECT", reason: `unsupported_op:${field}:${op}` };
    }
    if (typeof value !== "string") {
      return { decision: "REJECT", reason: "hookStatus_invalid" };
    }
    if (value === "deferred") {
      // Not a forward progress path for AUTO
      return { decision: "REJECT", reason: "hookStatus_deferred_not_auto" };
    }
    const nextRank = HOOK_STATUS_RANK[value];
    if (nextRank === undefined) {
      return { decision: "REJECT", reason: "hookStatus_unknown" };
    }
    const prevStatus = baseEntry.data.hookStatus ?? "planted";
    if (prevStatus === "deferred") {
      // Leaving deferred is not a simple forward AUTO step
      return { decision: "REJECT", reason: "hookStatus_from_deferred_reject" };
    }
    if (prevStatus === "resolved" && value !== "resolved") {
      return { decision: "REJECT", reason: "hookStatus_resolved_regression" };
    }
    const prevRank = HOOK_STATUS_RANK[prevStatus] ?? 0;
    if (nextRank <= prevRank) {
      return { decision: "REJECT", reason: "hookStatus_not_forward" };
    }
    return { decision: "AUTO", reason: "auto_hookStatus_forward" };
  }

  if (field === "data.notes" || field === "notes") {
    if (op !== "set") {
      return { decision: "REJECT", reason: `hook_notes_op_rejected:${op}` };
    }
    return { decision: "AUTO", reason: `auto_hook_notes:${field}` };
  }

  // Definition / payoff / dependencies → PROPOSE
  if (
    field === "name"
    || field === "aliases"
    || field === "tags"
    || field === "description"
    || field === "data.description"
    || field === "data.type"
    || field === "data.startChapter"
    || field === "data.expectedPayoff"
    || field === "data.payoffTiming"
    || field === "data.promoted"
    || field === "data.coreHook"
    || field === "data.dependsOn"
  ) {
    return { decision: "PROPOSE", reason: `propose_hook_definition:${field}` };
  }

  return { decision: "REJECT", reason: `unclassified_hook_field:${field}` };
}

function classifyCheatField(
  field: string,
  op: string,
  value: unknown,
  baseEntry: CodexEntry,
): ClassifyReconcilerIntentResult {
  if (field === "data.currentLevel") {
    if (op !== "set") {
      return { decision: "REJECT", reason: `unsupported_op:${field}:${op}` };
    }
    if (baseEntry.kind !== "cheat") {
      return { decision: "REJECT", reason: "cheat_currentLevel_requires_base" };
    }
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      return { decision: "REJECT", reason: "cheat_currentLevel_invalid" };
    }
    const prev = baseEntry.data.currentLevel ?? 0;
    const max = baseEntry.data.maxLevel;
    if (value <= prev) {
      return {
        decision: "REJECT",
        reason: "cheat_currentLevel_not_monotonic",
      };
    }
    if (value > max) {
      return {
        decision: "REJECT",
        reason: "cheat_currentLevel_exceeds_max",
      };
    }
    return { decision: "AUTO", reason: "auto_cheat_currentLevel" };
  }

  // Free-text progress is not in the AUTO matrix → REJECT
  if (field === "data.progress") {
    return { decision: "REJECT", reason: "cheat_data_progress_rejected" };
  }

  if (
    field === "name"
    || field === "aliases"
    || field === "tags"
    || field === "description"
    || field === "notes"
    || field === "data.cheatType"
    || field === "data.maxLevel"
    || field === "data.abilities"
    || field === "data.usageConstraints"
    || field === "data.sideEffects"
  ) {
    return { decision: "AUTHOR_LOCK", reason: `cheat_definition_lock:${field}` };
  }

  return { decision: "REJECT", reason: `unclassified_cheat_field:${field}` };
}
