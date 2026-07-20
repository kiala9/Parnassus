/**
 * P9 Transaction/Rewind — pure planner for reversing dropped-chapter AUTO journals.
 *
 * The planner never writes to a store and never mutates caller-owned entries or
 * journals. It emits OCC-safe update intents against the current live versions.
 */
import {
  CodexAutoJournalEntrySchema,
  CodexEntryPatchSchema,
  CodexEntrySchema,
  CodexMutationIntentSchema,
  type CodexAutoJournalEntry,
  type CodexEntry,
  type CodexEntryPatch,
  type CodexMutationIntent,
} from "@muses/writing-contracts";
import type { z } from "zod";
import { applyCodexEntryPatch } from "./apply-codex-entry-patch.js";
import {
  CodexJournalOrderError,
  compareJournalAppliedOrder,
  compareJournalReverseAppliedOrder,
  parseJournalAppliedAtMs,
} from "./codex-journal-applied-order.js";

export type CodexAutoRewindIntent = Extract<
  CodexMutationIntent,
  { action: "update" }
>;

export interface PlanCodexAutoRewindArgs {
  /** Required book identity — every journal.bookId must equal this exactly. */
  readonly bookId: string;
  readonly targetChapter: number;
  readonly current: readonly CodexEntry[];
  readonly journals: readonly CodexAutoJournalEntry[];
}

export interface CodexAutoRevertedPath {
  readonly journalId: string;
  readonly txId: string;
  readonly entryId: string;
  readonly path: string;
  readonly sourceChapter: number;
}

export type CodexAutoRewindDiagnosticCode =
  | "missing_current_entry"
  | "kind_mismatch"
  | "current_value_diverged"
  | "retained_owner"
  | "blocked_by_later_divergence";

export interface CodexAutoRewindDiagnostic {
  readonly code: CodexAutoRewindDiagnosticCode;
  readonly message: string;
  readonly journalId: string;
  readonly txId: string;
  readonly entryId: string;
  readonly path?: string;
  readonly ownerJournalId?: string;
  readonly blockingJournalId?: string;
  readonly blockingCode?:
    | "current_value_diverged"
    | "retained_owner"
    | "kind_mismatch";
  readonly expectedAfterPresent?: boolean;
  readonly expectedAfter?: unknown;
  readonly actualPresent?: boolean;
  readonly actual?: unknown;
}

export interface CodexAutoRewindPlan {
  readonly intents: readonly CodexAutoRewindIntent[];
  readonly changedIds: readonly string[];
  readonly revertedJournalIds: readonly string[];
  readonly revertedPaths: readonly CodexAutoRevertedPath[];
  readonly skipped: readonly CodexAutoRewindDiagnostic[];
  readonly droppedJournalIds: readonly string[];
}

export class CodexAutoRewindError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "CodexAutoRewindError";
    this.code = code;
  }
}

type ParsedCodexAutoJournalEntry = z.output<
  typeof CodexAutoJournalEntrySchema
>;
type ParsedCodexMutationIntent = ParsedCodexAutoJournalEntry["intents"][number];
type ParsedCodexAutoUpdateIntent = Extract<
  ParsedCodexMutationIntent,
  { action: "update" }
>;

interface ValidatedJournal {
  readonly journal: ParsedCodexAutoJournalEntry;
  readonly sourceChapter: number;
}

interface PathState {
  readonly present: boolean;
  readonly value: unknown;
}

interface RetainedOwner {
  readonly journal: ValidatedJournal;
}

interface BlockedPath {
  readonly journalId: string;
  readonly code: "current_value_diverged" | "retained_owner" | "kind_mismatch";
}

/**
 * Plan the canonical Codex mutations needed to rewind to `targetChapter`.
 * Journals at or before the target remain authoritative and are never reversed.
 */
export function planCodexAutoRewind(
  args: PlanCodexAutoRewindArgs,
): CodexAutoRewindPlan {
  const bookId = validateBookId(args.bookId);
  validateTargetChapter(args.targetChapter);

  const { originalById, workingById } = indexCurrentEntries(args.current);
  const validatedJournals = validateJournals(args.journals, bookId);
  const dropped = validatedJournals
    .filter(({ sourceChapter }) => sourceChapter > args.targetChapter)
    .sort(compareReverseChronological);
  const retained = validatedJournals.filter(
    ({ sourceChapter }) => sourceChapter <= args.targetChapter,
  );

  assertNoParentChildPathOverlap(dropped);
  assertNoDroppedRetainedPathOverlap(dropped, retained);
  const retainedOwners = indexRetainedOwners(retained);

  const droppedJournalIds = dropped.map(({ journal }) => journal.id);
  const revertedJournalIds: string[] = [];
  const revertedJournalIdSet = new Set<string>();
  const revertedPaths: CodexAutoRevertedPath[] = [];
  const skipped: CodexAutoRewindDiagnostic[] = [];
  const touchedPathsById = new Map<string, Set<string>>();
  const blockedPathsById = new Map<string, Map<string, BlockedPath>>();

  for (const validated of dropped) {
    const { journal, sourceChapter } = validated;
    const beforeById = indexJournalEntries(journal.before);
    const afterById = indexJournalEntries(journal.after);
    const updateIntents = journal.intents
      .filter(isParsedUpdateIntent)
      .slice()
      .sort((a, b) => compareText(a.id, b.id));

    for (const originalIntent of updateIntents) {
      let working = workingById.get(originalIntent.id);
      if (!working) {
        skipped.push({
          code: "missing_current_entry",
          message: `Current Codex entry ${originalIntent.id} is missing; rewind will not recreate it`,
          journalId: journal.id,
          txId: journal.txId,
          entryId: originalIntent.id,
        });
        continue;
      }

      const before = beforeById.get(originalIntent.id)!;
      const after = afterById.get(originalIntent.id)!;
      const paths = [...new Set(originalIntent.patch.ops.map((op) => op.field))]
        .sort(compareText);

      const unblockedPaths: string[] = [];
      for (const path of paths) {
        const blocked = blockedPathsById.get(originalIntent.id)?.get(path);
        if (blocked) {
          skipped.push({
            code: "blocked_by_later_divergence",
            message: `Older journal ${journal.id} cannot reclaim ${originalIntent.id}:${path}; later journal ${blocked.journalId} was preserved (${blocked.code})`,
            journalId: journal.id,
            txId: journal.txId,
            entryId: originalIntent.id,
            path,
            blockingJournalId: blocked.journalId,
            blockingCode: blocked.code,
          });
          continue;
        }
        unblockedPaths.push(path);
      }
      if (unblockedPaths.length === 0) continue;

      if (
        working.kind !== originalIntent.kind
        || working.kind !== before.kind
        || working.kind !== after.kind
        || before.kind !== after.kind
        || originalIntent.kind !== before.kind
      ) {
        skipped.push({
          code: "kind_mismatch",
          message:
            `Current/journal kind mismatch for ${originalIntent.id}`
            + ` (current=${working.kind}, intent=${originalIntent.kind},`
            + ` before=${before.kind}, after=${after.kind}); skipping rewind`,
          journalId: journal.id,
          txId: journal.txId,
          entryId: originalIntent.id,
        });
        for (const path of unblockedPaths) {
          blockOlderJournals(
            blockedPathsById,
            originalIntent.id,
            path,
            { journalId: journal.id, code: "kind_mismatch" },
          );
        }
        continue;
      }

      for (const path of unblockedPaths) {
        const retainedOwner = findLaterRetainedOwner(
          retainedOwners,
          originalIntent.id,
          path,
          validated,
        );
        if (retainedOwner) {
          skipped.push({
            code: "retained_owner",
            message: `Retained journal ${retainedOwner.journal.journal.id} owns ${originalIntent.id}:${path} after dropped journal ${journal.id}`,
            journalId: journal.id,
            txId: journal.txId,
            entryId: originalIntent.id,
            path,
            ownerJournalId: retainedOwner.journal.journal.id,
          });
          blockOlderJournals(
            blockedPathsById,
            originalIntent.id,
            path,
            { journalId: journal.id, code: "retained_owner" },
          );
          continue;
        }

        const actual = getPathState(working, path);
        const expectedAfter = getPathState(after, path);
        if (!samePathState(actual, expectedAfter)) {
          skipped.push({
            code: "current_value_diverged",
            message: `Current value for ${originalIntent.id}:${path} no longer matches journal ${journal.id} AFTER`,
            journalId: journal.id,
            txId: journal.txId,
            entryId: originalIntent.id,
            path,
            expectedAfterPresent: expectedAfter.present,
            expectedAfter: cloneValue(expectedAfter.value),
            actualPresent: actual.present,
            actual: cloneValue(actual.value),
          });
          blockOlderJournals(
            blockedPathsById,
            originalIntent.id,
            path,
            { journalId: journal.id, code: "current_value_diverged" },
          );
          continue;
        }

        const beforeState = getPathState(before, path);
        const restorationPatch = parseRestorationPatch(
          working.kind,
          path,
          beforeState,
          journal.id,
        );
        let applied: ReturnType<typeof applyCodexEntryPatch>;
        try {
          applied = applyCodexEntryPatch(working, restorationPatch);
        } catch (error) {
          throw new CodexAutoRewindError(
            "invalid_restoration_op",
            `Cannot restore ${originalIntent.id}:${path} from journal ${journal.id}: ${errorMessage(error)}`,
          );
        }

        if (!applied.changed) continue;

        working = applied.entry;
        workingById.set(originalIntent.id, working);
        getOrCreateSet(touchedPathsById, originalIntent.id).add(path);
        revertedPaths.push({
          journalId: journal.id,
          txId: journal.txId,
          entryId: originalIntent.id,
          path,
          sourceChapter,
        });
        if (!revertedJournalIdSet.has(journal.id)) {
          revertedJournalIdSet.add(journal.id);
          revertedJournalIds.push(journal.id);
        }
      }
    }
  }

  const intents = buildCollapsedIntents(
    args.targetChapter,
    originalById,
    workingById,
    touchedPathsById,
    revertedPaths,
  );

  return {
    intents,
    changedIds: intents.map((intent) => intent.id),
    revertedJournalIds,
    revertedPaths,
    skipped,
    droppedJournalIds,
  };
}

function validateBookId(bookId: string): string {
  if (typeof bookId !== "string" || bookId.trim().length === 0) {
    throw new CodexAutoRewindError(
      "invalid_bookId",
      "bookId is required and must be a non-empty string",
    );
  }
  return bookId;
}

function validateTargetChapter(targetChapter: number): void {
  if (!Number.isInteger(targetChapter) || targetChapter < 0) {
    throw new CodexAutoRewindError(
      "invalid_target_chapter",
      `targetChapter must be a non-negative integer, got ${String(targetChapter)}`,
    );
  }
}

function indexCurrentEntries(entries: readonly CodexEntry[]): {
  originalById: Map<string, CodexEntry>;
  workingById: Map<string, CodexEntry>;
} {
  const originalById = new Map<string, CodexEntry>();
  const workingById = new Map<string, CodexEntry>();

  for (let index = 0; index < entries.length; index++) {
    const parsed = CodexEntrySchema.safeParse(entries[index]);
    if (!parsed.success) {
      throw new CodexAutoRewindError(
        "invalid_current_entry",
        `current[${index}] failed CodexEntrySchema: ${parsed.error.message}`,
      );
    }
    const entry = structuredClone(parsed.data) as CodexEntry;
    if (originalById.has(entry.id)) {
      throw new CodexAutoRewindError(
        "duplicate_current_id",
        `Duplicate current Codex entry id ${entry.id}`,
      );
    }
    originalById.set(entry.id, entry);
    workingById.set(entry.id, structuredClone(entry));
  }

  return { originalById, workingById };
}

function validateJournals(
  journals: readonly CodexAutoJournalEntry[],
  bookId: string,
): ValidatedJournal[] {
  const result: ValidatedJournal[] = [];
  const seenIds = new Set<string>();

  for (let index = 0; index < journals.length; index++) {
    const parsed = CodexAutoJournalEntrySchema.safeParse(journals[index]);
    if (!parsed.success) {
      throw new CodexAutoRewindError(
        "corrupt_journal",
        `CodexAutoJournalEntrySchema rejected journals[${index}]: ${parsed.error.message}`,
      );
    }
    const journal: ParsedCodexAutoJournalEntry = parsed.data;
    if (journal.bookId !== bookId) {
      throw new CodexAutoRewindError(
        "cross_book_journal",
        `AUTO journal ${journal.id} has bookId ${journal.bookId}; expected ${bookId}`,
      );
    }
    try {
      parseJournalAppliedAtMs(journal.appliedAt, `journals[${index}].appliedAt`);
    } catch (error) {
      if (error instanceof CodexJournalOrderError) {
        throw new CodexAutoRewindError(
          error.code,
          `AUTO journal ${journal.id}: ${error.message}`,
        );
      }
      throw error;
    }
    if (seenIds.has(journal.id)) {
      throw new CodexAutoRewindError(
        "duplicate_journal_id",
        `Duplicate AUTO journal id ${journal.id}`,
      );
    }
    seenIds.add(journal.id);

    const sourceChapters = new Set(
      journal.intents.map((intent) => intent.sourceChapter),
    );
    if (sourceChapters.size !== 1) {
      throw new CodexAutoRewindError(
        "ambiguous_source_chapter",
        `AUTO journal ${journal.id} must have one sourceChapter shared by all intents`,
      );
    }
    const sourceChapter = sourceChapters.values().next().value;
    if (sourceChapter === undefined) {
      throw new CodexAutoRewindError(
        "ambiguous_source_chapter",
        `AUTO journal ${journal.id} has no sourceChapter`,
      );
    }
    result.push({ journal, sourceChapter });
  }

  return result;
}

function assertNoParentChildPathOverlap(
  journals: readonly ValidatedJournal[],
): void {
  const pathsById = indexJournalPaths(journals);

  for (const [entryId, pathSet] of pathsById) {
    const paths = [...pathSet].sort(compareText);
    for (let left = 0; left < paths.length; left++) {
      for (let right = left + 1; right < paths.length; right++) {
        const a = paths[left]!;
        const b = paths[right]!;
        if (isParentPath(a, b) || isParentPath(b, a)) {
          throw new CodexAutoRewindError(
            "parent_child_path_overlap",
            `AUTO rewind has ambiguous parent/child paths for ${entryId}: ${a} and ${b}`,
          );
        }
      }
    }
  }
}

function assertNoDroppedRetainedPathOverlap(
  dropped: readonly ValidatedJournal[],
  retained: readonly ValidatedJournal[],
): void {
  const droppedPathsById = indexJournalPaths(dropped);
  const retainedPathsById = indexJournalPaths(retained);

  for (const [entryId, droppedPathSet] of droppedPathsById) {
    const retainedPathSet = retainedPathsById.get(entryId);
    if (!retainedPathSet) continue;
    const droppedPaths = [...droppedPathSet].sort(compareText);
    const retainedPaths = [...retainedPathSet].sort(compareText);
    for (const droppedPath of droppedPaths) {
      for (const retainedPath of retainedPaths) {
        if (
          isParentPath(droppedPath, retainedPath)
          || isParentPath(retainedPath, droppedPath)
        ) {
          throw new CodexAutoRewindError(
            "parent_child_path_overlap",
            `AUTO rewind has ambiguous dropped/retained paths for ${entryId}: dropped ${droppedPath} and retained ${retainedPath}`,
          );
        }
      }
    }
  }
}

function indexJournalPaths(
  journals: readonly ValidatedJournal[],
): Map<string, Set<string>> {
  const pathsById = new Map<string, Set<string>>();
  for (const { journal } of journals) {
    for (const intent of journal.intents) {
      if (!isParsedUpdateIntent(intent)) continue;
      const paths = getOrCreateSet(pathsById, intent.id);
      for (const op of intent.patch.ops) paths.add(op.field);
    }
  }
  return pathsById;
}

function indexRetainedOwners(
  journals: readonly ValidatedJournal[],
): Map<string, Map<string, RetainedOwner[]>> {
  const owners = new Map<string, Map<string, RetainedOwner[]>>();
  for (const validated of journals) {
    for (const intent of validated.journal.intents) {
      if (!isParsedUpdateIntent(intent)) continue;
      let byPath = owners.get(intent.id);
      if (!byPath) {
        byPath = new Map<string, RetainedOwner[]>();
        owners.set(intent.id, byPath);
      }
      for (const path of new Set(intent.patch.ops.map((op) => op.field))) {
        const existing = byPath.get(path) ?? [];
        existing.push({ journal: validated });
        byPath.set(path, existing);
      }
    }
  }
  return owners;
}

function findLaterRetainedOwner(
  owners: ReadonlyMap<string, ReadonlyMap<string, readonly RetainedOwner[]>>,
  entryId: string,
  path: string,
  dropped: ValidatedJournal,
): RetainedOwner | undefined {
  const candidates = owners.get(entryId)?.get(path);
  if (!candidates) return undefined;
  return candidates
    .filter((owner) => compareAppliedOrder(owner.journal, dropped) > 0)
    .slice()
    .sort((a, b) => compareAppliedOrder(b.journal, a.journal))[0];
}

function buildCollapsedIntents(
  targetChapter: number,
  originalById: ReadonlyMap<string, CodexEntry>,
  workingById: ReadonlyMap<string, CodexEntry>,
  touchedPathsById: ReadonlyMap<string, ReadonlySet<string>>,
  revertedPaths: readonly CodexAutoRevertedPath[],
): CodexAutoRewindIntent[] {
  const intents: CodexAutoRewindIntent[] = [];
  const ids = [...touchedPathsById.keys()].sort(compareText);

  for (const id of ids) {
    const original = originalById.get(id)!;
    const working = workingById.get(id)!;
    const touchedPaths = [...touchedPathsById.get(id)!].sort(compareText);
    const rawOps: unknown[] = [];
    const changedPaths: string[] = [];

    for (const path of touchedPaths) {
      const beforeRewind = getPathState(original, path);
      const afterRewind = getPathState(working, path);
      if (samePathState(beforeRewind, afterRewind)) continue;
      rawOps.push(rawRestorationOp(path, afterRewind));
      changedPaths.push(path);
    }
    if (rawOps.length === 0) continue;

    const patchResult = CodexEntryPatchSchema.safeParse({
      kind: original.kind,
      ops: rawOps,
    });
    if (!patchResult.success) {
      throw new CodexAutoRewindError(
        "invalid_restoration_op",
        `Collapsed restoration patch for ${id} is not allowed by CodexEntryPatchSchema: ${patchResult.error.message}`,
      );
    }

    let preview: ReturnType<typeof applyCodexEntryPatch>;
    try {
      preview = applyCodexEntryPatch(original, patchResult.data);
    } catch (error) {
      throw new CodexAutoRewindError(
        "invalid_restoration_op",
        `Collapsed restoration patch for ${id} cannot be applied: ${errorMessage(error)}`,
      );
    }
    if (!preview.changed || !deepEqual(preview.entry, working)) {
      throw new CodexAutoRewindError(
        "invalid_restoration_op",
        `Collapsed restoration patch for ${id} does not reproduce the planned entry`,
      );
    }

    const journalIds = [...new Set(
      revertedPaths
        .filter((item) => item.entryId === id && changedPaths.includes(item.path))
        .map((item) => item.journalId),
    )].sort(compareText);
    const evidenceBase = pathStateRecord(original, changedPaths);
    const evidenceProposed = pathStateRecord(working, changedPaths);
    const parsedIntent = CodexMutationIntentSchema.safeParse({
      action: "update",
      id,
      kind: original.kind,
      expectedVersion: original.version,
      baseVersion: original.version,
      patch: patchResult.data,
      evidence: {
        note: `Rewind Codex AUTO changes after chapter ${targetChapter} (${journalIds.join(", ")})`,
        refs: journalIds.map((journalId) => `codex-auto-journal:${journalId}`),
        field: changedPaths.join(","),
        base: evidenceBase,
        proposed: evidenceProposed,
      },
      sourceChapter: targetChapter,
    });
    if (!parsedIntent.success || parsedIntent.data.action !== "update") {
      throw new CodexAutoRewindError(
        "invalid_rewind_intent",
        parsedIntent.success
          ? `Rewind intent for ${id} was not an update`
          : `CodexMutationIntentSchema rejected rewind intent for ${id}: ${parsedIntent.error.message}`,
      );
    }
    intents.push(parsedIntent.data);
  }

  return intents;
}

function parseRestorationPatch(
  kind: CodexEntry["kind"],
  path: string,
  state: PathState,
  journalId: string,
): CodexEntryPatch {
  const parsed = CodexEntryPatchSchema.safeParse({
    kind,
    ops: [rawRestorationOp(path, state)],
  });
  if (!parsed.success) {
    throw new CodexAutoRewindError(
      "invalid_restoration_op",
      `Journal ${journalId} cannot restore ${path}: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

function rawRestorationOp(path: string, state: PathState): unknown {
  return state.present
    ? { op: "set", field: path, value: cloneValue(state.value) }
    : { op: "unset", field: path };
}

function indexJournalEntries(
  entries: readonly CodexEntry[],
): Map<string, CodexEntry> {
  return new Map(entries.map((entry) => [entry.id, entry]));
}

function getPathState(root: object, path: string): PathState {
  const parts = path.split(".");
  let current: unknown = root;
  for (const part of parts) {
    if (current === null || typeof current !== "object" || Array.isArray(current)) {
      return { present: false, value: undefined };
    }
    const record = current as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(record, part)) {
      return { present: false, value: undefined };
    }
    current = record[part];
  }
  return { present: true, value: current };
}

function samePathState(a: PathState, b: PathState): boolean {
  return a.present === b.present && deepEqual(a.value, b.value);
}

function pathStateRecord(
  entry: CodexEntry,
  paths: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(paths.map((path) => {
    const state = getPathState(entry, path);
    return [
      path,
      state.present
        ? { present: true, value: cloneValue(state.value) }
        : { present: false },
    ];
  }));
}

/**
 * Reverse chronological for *undo* order: later-applied journals first.
 * Matches store source-of-truth: epoch appliedAt → journal id (not txId;
 * not sourceChapter-first — sourceChapter only decides dropped vs retained).
 */
function compareReverseChronological(
  a: ValidatedJournal,
  b: ValidatedJournal,
): number {
  return compareJournalReverseAppliedOrder(
    { appliedAt: a.journal.appliedAt, id: a.journal.id },
    { appliedAt: b.journal.appliedAt, id: b.journal.id },
  );
}

/** Positive means a is later than b by actual-applied order. */
function compareAppliedOrder(a: ValidatedJournal, b: ValidatedJournal): number {
  return compareJournalAppliedOrder(
    { appliedAt: a.journal.appliedAt, id: a.journal.id },
    { appliedAt: b.journal.appliedAt, id: b.journal.id },
  );
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isParentPath(parent: string, child: string): boolean {
  return child.startsWith(`${parent}.`);
}

function isParsedUpdateIntent(
  intent: ParsedCodexMutationIntent,
): intent is ParsedCodexAutoUpdateIntent {
  return intent.action === "update";
}

function getOrCreateSet(
  map: Map<string, Set<string>>,
  key: string,
): Set<string> {
  let result = map.get(key);
  if (!result) {
    result = new Set<string>();
    map.set(key, result);
  }
  return result;
}

function blockOlderJournals(
  blockedPathsById: Map<string, Map<string, BlockedPath>>,
  entryId: string,
  path: string,
  blocked: BlockedPath,
): void {
  let paths = blockedPathsById.get(entryId);
  if (!paths) {
    paths = new Map<string, BlockedPath>();
    blockedPathsById.set(entryId, paths);
  }
  if (!paths.has(path)) paths.set(path, blocked);
}

function cloneValue<T>(value: T): T {
  return value === undefined ? value : structuredClone(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return false;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length
      && a.every((value, index) => deepEqual(value, b[index]));
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const aKeys = Object.keys(a as object).sort(compareText);
  const bKeys = Object.keys(b as object).sort(compareText);
  return aKeys.length === bKeys.length
    && aKeys.every((key, index) =>
      key === bKeys[index]
      && deepEqual(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
      )
    );
}
