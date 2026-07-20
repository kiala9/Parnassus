/**
 * Pure Stage A planner for rewind UoW — AUTO reverse only (P9).
 *
 * Composes existing ownership logic (`planCodexAutoRewind`) with OCC mutation
 * planning (`planCodexMutationBatch`). Zero IO. Does not mutate caller inputs.
 * Does not plan proposals, chapter tombstones, or coordinator prepareInput
 * (Stage B).
 */
import type {
  CodexAutoJournalEntry,
  CodexEntry,
  CodexEntrySource,
  CodexMutationIntent,
} from "@muses/writing-contracts";
import {
  planCodexAutoRewind,
  CodexAutoRewindError,
  type CodexAutoRewindDiagnostic,
  type CodexAutoRevertedPath,
} from "./codex-auto-rewind.js";
import {
  planCodexMutationBatch,
  type CodexMutationTransition,
} from "./fs-codex-store.js";

export class RewindCodexChangesPlanError extends Error {
  readonly code: string;
  override readonly cause?: unknown;

  constructor(code: string, message: string, cause?: unknown) {
    super(message);
    this.name = "RewindCodexChangesPlanError";
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

/** Brands authentic Stage A results from this module (forged/cloned rejected). */
const authenticRewindCodexResults = new WeakSet<object>();

/**
 * Membership-only authenticity check for Stage B.
 * Rejects structural clones and hand-forged plain objects.
 */
export function assertAuthenticRewindCodexChangesResult(
  stageA: PlanRewindCodexChangesResult,
): void {
  if (!authenticRewindCodexResults.has(stageA as object)) {
    throw new RewindCodexChangesPlanError(
      "forged_stage_a",
      "assertAuthenticRewindCodexChangesResult: stageA must be an authentic "
        + "planRewindCodexChanges result (forged/cloned objects rejected)",
    );
  }
}

export interface PlanRewindCodexChangesArgs {
  readonly bookId: string;
  readonly txId: string;
  readonly targetChapter: number;
  /** Applied as `now` for planCodexMutationBatch (updatedAt stamps). */
  readonly decidedAt: string;
  readonly currentEntries: readonly CodexEntry[];
  readonly journals: readonly CodexAutoJournalEntry[];
  /** Default source stamp for mutation batch (default: extracted). */
  readonly defaultSource?: CodexEntrySource;
}

export interface PlanRewindCodexChangesResult {
  readonly finalEntries: CodexEntry[];
  readonly transitions: CodexMutationTransition[];
  /** Deterministic unique entry ids changed by the mutation batch. */
  readonly changedIds: string[];
  readonly intents: readonly Extract<CodexMutationIntent, { action: "update" }>[];
  readonly revertedJournalIds: string[];
  readonly droppedJournalIds: string[];
  readonly skipped: CodexAutoRewindDiagnostic[];
  readonly revertedPaths: CodexAutoRevertedPath[];
  /** Bound identity for Stage B. */
  readonly bookId: string;
  readonly txId: string;
  readonly targetChapter: number;
  readonly decidedAt: string;
}

/**
 * Stage A: bind journals → planCodexAutoRewind → planCodexMutationBatch.
 *
 * Fail-closed on foreign journals, invalid bookId/txId/decidedAt, or mutation
 * OCC/schema failure. Ownership (author diverge / retained_owner / kind) is
 * entirely delegated to planCodexAutoRewind — not reimplemented here.
 *
 * All args are snapshotted once at entry (scalars + detached clones of
 * currentEntries/journals) so subsequent getters cannot TOCTOU the plan.
 */
export function planRewindCodexChanges(
  args: PlanRewindCodexChangesArgs,
): PlanRewindCodexChangesResult {
  // ── one-shot snapshot of every arg (no re-getters thereafter) ────────
  const bookIdRaw = args.bookId;
  const txIdRaw = args.txId;
  const targetChapterRaw = args.targetChapter;
  const decidedAtRaw = args.decidedAt;
  const currentEntriesRaw = args.currentEntries;
  const journalsRaw = args.journals;
  const defaultSourceRaw = args.defaultSource;

  const bookId = assertNonEmptyString(bookIdRaw, "bookId", "invalid_bookId");
  const txId = assertSafeTxId(txIdRaw);
  const decidedAt = assertCanonicalIsoTimestamp(decidedAtRaw);
  assertTargetChapter(targetChapterRaw);
  const targetChapter = targetChapterRaw;

  // Detached clones of collections (one pass; length + elements read once).
  const currentEntries = snapshotEntries(currentEntriesRaw, "currentEntries");
  const journals = snapshotJournals(journalsRaw);

  // Strict bookId binding before any reverse planning (fail-closed, all journals).
  assertAllJournalsMatchBook(journals, bookId);

  let rewindPlan;
  try {
    rewindPlan = planCodexAutoRewind({
      bookId,
      targetChapter,
      current: currentEntries,
      journals,
    });
  } catch (error) {
    if (error instanceof CodexAutoRewindError) {
      throw new RewindCodexChangesPlanError(
        error.code,
        `planRewindCodexChanges: planCodexAutoRewind failed: ${error.message}`,
        error,
      );
    }
    throw new RewindCodexChangesPlanError(
      "rewind_plan_failed",
      `planRewindCodexChanges: planCodexAutoRewind threw: ${safeDetail(error)}`,
      error,
    );
  }

  // Update intents only (planCodexAutoRewind already collapses to updates).
  const intents = rewindPlan.intents.map((intent) =>
    structuredClone(intent),
  ) as Array<Extract<CodexMutationIntent, { action: "update" }>>;

  const defaultSource: CodexEntrySource = defaultSourceRaw ?? "extracted";
  const batch = planCodexMutationBatch(
    currentEntries,
    intents,
    defaultSource,
    decidedAt,
  );

  if (!batch.ok) {
    throw new RewindCodexChangesPlanError(
      batch.error.code,
      `planRewindCodexChanges: planCodexMutationBatch failed: ${batch.error.message}`,
      batch.error,
    );
  }

  const result: PlanRewindCodexChangesResult = {
    finalEntries: batch.finalEntries.map((e) => structuredClone(e)),
    transitions: batch.transitions.map((t) => ({
      before: t.before === null ? null : structuredClone(t.before),
      after: structuredClone(t.after),
    })),
    changedIds: uniqueSortedIds(batch.changedIds),
    intents,
    revertedJournalIds: structuredClone([...rewindPlan.revertedJournalIds]),
    droppedJournalIds: structuredClone([...rewindPlan.droppedJournalIds]),
    skipped: structuredClone([...rewindPlan.skipped]),
    revertedPaths: structuredClone([...rewindPlan.revertedPaths]),
    bookId,
    txId,
    targetChapter,
    decidedAt,
  };
  return brandAndFreezeStageA(result);
}

/** One-pass detach of currentEntries (length + each element once). */
function snapshotEntries(
  raw: readonly CodexEntry[],
  field: string,
): CodexEntry[] {
  try {
    if (raw == null || typeof raw !== "object") {
      throw new RewindCodexChangesPlanError(
        "invalid_entries",
        `planRewindCodexChanges: ${field} must be an array-like object`,
      );
    }
    let length: unknown;
    try {
      length = raw.length;
    } catch (error) {
      throw new RewindCodexChangesPlanError(
        "invalid_entries",
        `planRewindCodexChanges: ${field}.length access failed: ${safeDetail(error)}`,
        error,
      );
    }
    if (
      typeof length !== "number"
      || !Number.isSafeInteger(length)
      || length < 0
    ) {
      throw new RewindCodexChangesPlanError(
        "invalid_entries",
        `planRewindCodexChanges: ${field}.length is invalid`,
      );
    }
    const out: CodexEntry[] = [];
    for (let i = 0; i < length; i++) {
      let element: unknown;
      try {
        element = raw[i];
      } catch (error) {
        throw new RewindCodexChangesPlanError(
          "invalid_entries",
          `planRewindCodexChanges: ${field}[${i}] access failed: ${safeDetail(error)}`,
          error,
        );
      }
      try {
        out.push(structuredClone(element) as CodexEntry);
      } catch (error) {
        throw new RewindCodexChangesPlanError(
          "invalid_entries",
          `planRewindCodexChanges: ${field}[${i}] snapshot failed: ${safeDetail(error)}`,
          error,
        );
      }
    }
    return out;
  } catch (error) {
    if (isRewindCodexChangesPlanError(error)) throw error;
    throw new RewindCodexChangesPlanError(
      "invalid_entries",
      `planRewindCodexChanges: ${field} snapshot failed: ${safeDetail(error)}`,
      error,
    );
  }
}

/**
 * One-pass detach of journals. bookId is read once per element and forced
 * onto the clone so a later getter flip cannot change binding.
 */
function snapshotJournals(
  raw: readonly CodexAutoJournalEntry[],
): CodexAutoJournalEntry[] {
  try {
    if (raw == null || typeof raw !== "object") {
      throw new RewindCodexChangesPlanError(
        "invalid_journal",
        "planRewindCodexChanges: journals must be an array-like object",
      );
    }
    let length: unknown;
    try {
      length = raw.length;
    } catch (error) {
      throw new RewindCodexChangesPlanError(
        "invalid_journal",
        `planRewindCodexChanges: journals.length access failed: ${safeDetail(error)}`,
        error,
      );
    }
    if (
      typeof length !== "number"
      || !Number.isSafeInteger(length)
      || length < 0
    ) {
      throw new RewindCodexChangesPlanError(
        "invalid_journal",
        "planRewindCodexChanges: journals.length is invalid",
      );
    }
    const out: CodexAutoJournalEntry[] = [];
    for (let i = 0; i < length; i++) {
      let j: unknown;
      try {
        j = raw[i];
      } catch (error) {
        throw new RewindCodexChangesPlanError(
          "invalid_journal",
          `planRewindCodexChanges: journals[${i}] access failed: ${safeDetail(error)}`,
          error,
        );
      }
      if (j == null || typeof j !== "object") {
        throw new RewindCodexChangesPlanError(
          "invalid_journal",
          `planRewindCodexChanges: journals[${i}] is not an object`,
        );
      }
      let bookIdSnap: unknown;
      try {
        bookIdSnap = (j as { bookId?: unknown }).bookId;
      } catch (error) {
        throw new RewindCodexChangesPlanError(
          "invalid_journal",
          `planRewindCodexChanges: journals[${i}].bookId access failed: ${safeDetail(error)}`,
          error,
        );
      }
      let detached: unknown;
      try {
        detached = structuredClone(j);
      } catch (error) {
        throw new RewindCodexChangesPlanError(
          "invalid_journal",
          `planRewindCodexChanges: journals[${i}] structuredClone failed: ${safeDetail(error)}`,
          error,
        );
      }
      const forced =
        detached !== null && typeof detached === "object"
          ? { ...(detached as object), bookId: bookIdSnap }
          : detached;
      out.push(forced as CodexAutoJournalEntry);
    }
    return out;
  } catch (error) {
    if (isRewindCodexChangesPlanError(error)) throw error;
    throw new RewindCodexChangesPlanError(
      "invalid_journal",
      `planRewindCodexChanges: journals snapshot failed: ${safeDetail(error)}`,
      error,
    );
  }
}

function isRewindCodexChangesPlanError(
  value: unknown,
): value is RewindCodexChangesPlanError {
  try {
    return value instanceof RewindCodexChangesPlanError;
  } catch {
    return false;
  }
}

function brandAndFreezeStageA(
  result: PlanRewindCodexChangesResult,
): PlanRewindCodexChangesResult {
  const frozen = deepFreeze(result);
  authenticRewindCodexResults.add(frozen as object);
  return frozen;
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Object.isFrozen(value)) return value;
  const obj = value as object;
  for (const key of Reflect.ownKeys(obj)) {
    const child = (obj as Record<PropertyKey, unknown>)[key];
    if (child !== null && typeof child === "object") {
      deepFreeze(child);
    }
  }
  return Object.freeze(value);
}

function assertNonEmptyString(
  value: unknown,
  field: string,
  code: string,
): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new RewindCodexChangesPlanError(
      code,
      `planRewindCodexChanges: ${field} must be a non-empty string`,
    );
  }
  return value;
}

/**
 * ManifestStore-equivalent txId safety + unpaired surrogate reject
 * (no `/` `\` `..` `:` NUL; no lone UTF-16 surrogates).
 */
function assertSafeTxId(txId: unknown): string {
  if (typeof txId !== "string" || txId.length === 0) {
    throw new RewindCodexChangesPlanError(
      "invalid_txId",
      "planRewindCodexChanges: txId must be a non-empty string",
    );
  }
  if (
    txId.includes("/")
    || txId.includes("\\")
    || txId.includes("..")
    || txId.includes(":")
    || txId.includes("\0")
  ) {
    throw new RewindCodexChangesPlanError(
      "unsafe_txId",
      `planRewindCodexChanges: unsafe txId "${txId}"`,
    );
  }
  assertNoUnpairedSurrogates(txId, "txId", "unsafe_txId");
  return txId;
}

/**
 * Non-empty, no outer whitespace, ISO-8601 UTC (…Z).
 * Rejects calendar overflow that Date.parse silently normalizes
 * (e.g. 2026-02-30 → March). Equivalent forms without `.000` ms are OK
 * if they match `new Date(ms).toISOString()` after ms padding.
 */
function assertCanonicalIsoTimestamp(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new RewindCodexChangesPlanError(
      "invalid_decidedAt",
      "planRewindCodexChanges: decidedAt must be a non-empty ISO timestamp",
    );
  }
  if (value.trim() !== value) {
    throw new RewindCodexChangesPlanError(
      "invalid_decidedAt",
      "planRewindCodexChanges: decidedAt must not have leading/trailing whitespace",
    );
  }
  // Require Zulu ISO shape used by mutation batch updatedAt stamps.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value)) {
    throw new RewindCodexChangesPlanError(
      "invalid_decidedAt",
      `planRewindCodexChanges: decidedAt is not a canonical ISO-8601 UTC timestamp: ${value}`,
    );
  }
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new RewindCodexChangesPlanError(
      "invalid_decidedAt",
      `planRewindCodexChanges: decidedAt failed Date.parse: ${value}`,
    );
  }
  // True calendar check: pad input fractional seconds and compare to toISOString().
  // Date.parse("2026-02-30T00:00:00.000Z") overflows to March; normalized input
  // still says Feb-30 while toISOString says Mar-02 → reject.
  const canonical = new Date(ms).toISOString();
  const normalizedInput = normalizeIsoUtcForCompare(value);
  if (normalizedInput !== canonical) {
    throw new RewindCodexChangesPlanError(
      "invalid_decidedAt",
      `planRewindCodexChanges: decidedAt is not a real calendar instant `
        + `(got ${value}, normalizes to ${canonical})`,
    );
  }
  return value;
}

/** Pad optional fractional seconds to 3 digits for comparison with toISOString(). */
function normalizeIsoUtcForCompare(iso: string): string {
  const match = iso.match(
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/,
  );
  if (!match) return iso;
  const frac = (match[2] ?? "").padEnd(3, "0").slice(0, 3);
  return `${match[1]}.${frac}Z`;
}

function assertNoUnpairedSurrogates(
  text: string,
  field: string,
  code: string,
): void {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      if (i + 1 >= text.length) {
        throw new RewindCodexChangesPlanError(
          code,
          `planRewindCodexChanges: ${field} contains unpaired high surrogate`,
        );
      }
      const next = text.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) {
        throw new RewindCodexChangesPlanError(
          code,
          `planRewindCodexChanges: ${field} contains unpaired high surrogate`,
        );
      }
      i += 1;
      continue;
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new RewindCodexChangesPlanError(
        code,
        `planRewindCodexChanges: ${field} contains unpaired low surrogate`,
      );
    }
  }
}

function assertTargetChapter(chapter: unknown): void {
  if (typeof chapter !== "number" || !Number.isSafeInteger(chapter) || chapter < 0) {
    throw new RewindCodexChangesPlanError(
      "invalid_target_chapter",
      `planRewindCodexChanges: targetChapter must be a non-negative safe integer, got ${safeDetail(chapter)}`,
    );
  }
}

function assertAllJournalsMatchBook(
  journals: readonly CodexAutoJournalEntry[],
  bookId: string,
): void {
  for (let i = 0; i < journals.length; i++) {
    const journal = journals[i];
    if (journal == null || typeof journal !== "object") {
      throw new RewindCodexChangesPlanError(
        "invalid_journal",
        `planRewindCodexChanges: journals[${i}] is not an object`,
      );
    }
    const jid = (journal as { bookId?: unknown }).bookId;
    if (jid !== bookId) {
      throw new RewindCodexChangesPlanError(
        "cross_book_journal",
        `planRewindCodexChanges: journals[${i}] bookId ${safeDetail(jid)} !== ${bookId}`,
      );
    }
  }
}

function uniqueSortedIds(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Never rethrow from error formatting (hostile toString / getters). */
function safeDetail(error: unknown): string {
  try {
    if (error instanceof Error) {
      try {
        const msg = error.message;
        return typeof msg === "string" ? msg : "Error";
      } catch {
        return "Error";
      }
    }
    if (typeof error === "string") return error;
    if (
      typeof error === "number"
      || typeof error === "boolean"
      || typeof error === "bigint"
    ) {
      return String(error);
    }
    if (error === null) return "null";
    if (error === undefined) return "undefined";
    if (typeof error === "symbol") {
      try {
        return error.toString();
      } catch {
        return "symbol";
      }
    }
    return Object.prototype.toString.call(error);
  } catch {
    return "[unprintable error]";
  }
}
