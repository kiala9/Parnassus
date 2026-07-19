/**
 * P9·Architect-c — pure V2 foundation finalization planning.
 * No filesystem writes. Ops are applyBatchForSeed-compatible.
 */
import type {
  ArchitectCodexEntries,
  CodexEntry,
  CodexEntryInput,
  FoundationDraftV2,
  Hook,
} from "@muses/writing-contracts";
import { parsePendingHooksTable } from "../architect/pending-hooks-parser.js";

/** Prior finalization receipt: entry id → version at last successful apply. */
export type ArchitectEntryVersionsReceipt = Readonly<Record<string, number>>;

export type ArchitectFinalizationConflictCode =
  | "duplicate_desired_id"
  | "secret_not_approved"
  | "preexisting_id"
  | "manual_preserve"
  | "version_mismatch"
  | "missing_current"
  | "kind_mismatch"
  | "archive_blocked";

export interface ArchitectFinalizationConflict {
  readonly code: ArchitectFinalizationConflictCode;
  readonly message: string;
  readonly entryId?: string;
}

/** applyBatchForSeed-compatible op. */
export interface ArchitectFinalizationOp {
  readonly input: CodexEntryInput;
  readonly expectedVersion: number | null;
  readonly source?: "architect";
}

export interface ArchitectFinalizationPlan {
  readonly ops: readonly ArchitectFinalizationOp[];
  readonly conflicts: readonly ArchitectFinalizationConflict[];
  /** Desired managed ids (from new draft output + planned archives). */
  readonly managedIds: readonly string[];
  readonly desired: readonly CodexEntryInput[];
}

export class ArchitectFinalizationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ArchitectFinalizationError";
    this.code = code;
  }
}

function hookToCodexInput(hook: Hook): CodexEntryInput {
  return {
    id: `codex:hook:${hook.id}`,
    kind: "hook",
    name: hook.description.trim().slice(0, 40) || hook.id,
    source: "architect",
    sourceChapter: 0,
    description: hook.description,
    notes: hook.notes,
    data: {
      description: hook.description,
      type: hook.type,
      startChapter: hook.startChapter,
      lastAdvancedChapter: hook.lastAdvancedChapter,
      expectedPayoff: hook.expectedPayoff,
      payoffTiming: hook.payoffTiming,
      coreHook: hook.coreHook,
      promoted: hook.promoted,
      dependsOn: hook.dependsOn,
      notes: hook.notes,
      hookStatus: hook.status,
    },
  };
}

/**
 * Convert Architect V2 codex_entries + canonical pending_hooks into
 * CodexEntryInput[] with stable ids, source architect, sourceChapter 0.
 */
export function buildArchitectV2DesiredEntries(
  draft: FoundationDraftV2,
): CodexEntryInput[] {
  const desired = collectArchitectV2Entries(draft);
  assertDesiredIntegrity(desired, true);
  return desired;
}

/** Chapter >=1 proposals may carry an unapproved secret for author review. */
export function buildArchitectV2ProposalEntries(
  draft: FoundationDraftV2,
): CodexEntryInput[] {
  const desired = collectArchitectV2Entries(draft);
  assertDesiredIntegrity(desired, false);
  return desired;
}

function collectArchitectV2Entries(
  draft: FoundationDraftV2,
): CodexEntryInput[] {
  const fromCodex: CodexEntryInput[] = (
    draft.codex_entries as ArchitectCodexEntries
  ).map((entry) => ({
    ...entry,
    source: "architect" as const,
    sourceChapter: 0,
  }));

  const hooks = parsePendingHooksTable(draft.pending_hooks);
  const fromHooks = hooks.map(hookToCodexInput);

  const desired = [...fromCodex, ...fromHooks];
  return desired;
}

function assertDesiredIntegrity(
  desired: readonly CodexEntryInput[],
  requireSecretApproval: boolean,
): void {
  const seen = new Set<string>();
  for (const entry of desired) {
    const id = entry.id;
    if (!id) {
      throw new ArchitectFinalizationError(
        "missing_id",
        "desired entry missing required id",
      );
    }
    if (seen.has(id)) {
      throw new ArchitectFinalizationError(
        "duplicate_desired_id",
        `duplicate desired id ${id}`,
      );
    }
    seen.add(id);

    if (requireSecretApproval && entry.kind === "secret") {
      const approved = entry.data.authorApproved === true;
      const schedule = (entry.data.revealSchedule ?? "").trim();
      if (!approved || schedule.length === 0) {
        throw new ArchitectFinalizationError(
          "secret_not_approved",
          `secret ${id} requires authorApproved=true and non-blank revealSchedule`,
        );
      }
    }
  }
}

function isFirstFinal(
  previous: ArchitectEntryVersionsReceipt | null | undefined,
): boolean {
  if (previous == null) return true;
  return Object.keys(previous).length === 0;
}

/**
 * Plan create / update / archive ops against current store + optional prior receipt.
 * Pure — does not write.
 */
export function planArchitectV2Finalization(
  draft: FoundationDraftV2,
  current: readonly CodexEntry[],
  previousEntryVersions?: ArchitectEntryVersionsReceipt | null,
): ArchitectFinalizationPlan {
  const desired = buildArchitectV2DesiredEntries(draft);
  return planArchitectDesiredEntries(
    desired,
    current,
    previousEntryVersions,
  );
}

/**
 * Shared chapter-zero OCC planner used by both V1 migration and V2 finalization.
 * The desired inputs must already be the complete Architect-owned projection.
 */
export function planArchitectDesiredEntries(
  desired: readonly CodexEntryInput[],
  current: readonly CodexEntry[],
  previousEntryVersions?: ArchitectEntryVersionsReceipt | null,
): ArchitectFinalizationPlan {
  assertDesiredIntegrity(desired, true);
  const byId = new Map(current.map((e) => [e.id, e]));
  const desiredIds = new Set(
    desired.map((e) => e.id!).filter((id): id is string => Boolean(id)),
  );
  const ops: ArchitectFinalizationOp[] = [];
  const conflicts: ArchitectFinalizationConflict[] = [];
  const managedIds = new Set<string>(desiredIds);
  const first = isFirstFinal(previousEntryVersions);
  const receipt = previousEntryVersions ?? {};

  for (const input of desired) {
    const id = input.id!;
    const existing = byId.get(id);

    if (!existing) {
      ops.push({
        input,
        expectedVersion: null,
        source: "architect",
      });
      continue;
    }

    if (first) {
      conflicts.push({
        code: "preexisting_id",
        message: `first finalization: id ${id} already exists in store`,
        entryId: id,
      });
      continue;
    }

    // Regeneration path
    if (existing.kind !== input.kind) {
      conflicts.push({
        code: "kind_mismatch",
        message: `kind mismatch for ${id}: desired ${input.kind}, store ${existing.kind}`,
        entryId: id,
      });
      continue;
    }

    const priorVersion = receipt[id];
    if (priorVersion === undefined) {
      // Present in store but not in receipt — treat as unmanaged / collision
      conflicts.push({
        code: "preexisting_id",
        message: `id ${id} exists but is not in prior receipt`,
        entryId: id,
      });
      continue;
    }

    if (existing.source !== "architect") {
      conflicts.push({
        code: "manual_preserve",
        message: `preserving non-architect entry ${id} (source=${existing.source})`,
        entryId: id,
      });
      continue;
    }

    if (existing.version !== priorVersion) {
      conflicts.push({
        code: "version_mismatch",
        message: `version mismatch for ${id}: receipt ${priorVersion}, store ${existing.version}`,
        entryId: id,
      });
      continue;
    }

    // Matching architect + version → update
    ops.push({
      input: {
        ...input,
        source: "architect",
        sourceChapter: existing.sourceChapter ?? 0,
      },
      expectedVersion: existing.version,
      source: "architect",
    });
  }

  // Removed from new output but present in prior receipt → archive if still owned
  if (!first) {
    for (const [id, priorVersion] of Object.entries(receipt)) {
      if (desiredIds.has(id)) continue;
      managedIds.add(id);
      const existing = byId.get(id);
      if (!existing) {
        conflicts.push({
          code: "missing_current",
          message: `prior receipt id ${id} missing from store; cannot archive`,
          entryId: id,
        });
        continue;
      }
      if (existing.source !== "architect") {
        conflicts.push({
          code: "archive_blocked",
          message: `cannot archive ${id}: source is ${existing.source}, not architect`,
          entryId: id,
        });
        continue;
      }
      if (existing.version !== priorVersion) {
        conflicts.push({
          code: "archive_blocked",
          message: `cannot archive ${id}: version mismatch receipt ${priorVersion} vs store ${existing.version}`,
          entryId: id,
        });
        continue;
      }

      // Archive: same kind payload with status archived
      const archiveInput: CodexEntryInput = {
        id: existing.id,
        kind: existing.kind,
        name: existing.name,
        status: "archived",
        source: "architect",
        sourceChapter: existing.sourceChapter ?? 0,
        aliases: existing.aliases,
        tags: existing.tags,
        description: existing.description,
        notes: existing.notes,
        revealChapter: existing.revealChapter,
        visibilityRange: existing.visibilityRange,
        links: existing.links,
        legacyKeys: existing.legacyKeys,
        data: existing.data,
      } as CodexEntryInput;

      ops.push({
        input: archiveInput,
        expectedVersion: existing.version,
        source: "architect",
      });
    }
  }

  return {
    ops,
    conflicts,
    managedIds: [...managedIds],
    desired,
  };
}
