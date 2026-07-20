/**
 * Pure Stage B planner for rewind UoW (P9).
 *
 * Composes Stage A codex reverse results with proposal supersede writes,
 * AUTO journal tombstones, optional archive / target-truth payloads, and
 * dropped chapter directory tombstones into a single
 * BookTransactionPrepareInput. Zero IO. Does not mutate caller inputs.
 *
 * Merge group order (deterministic): entry → proposal → journal tombstones →
 * archive payloads → target truth → chapter directory tombstones. Archive
 * bytes therefore commit before source chapter deletion.
 *
 * Does not touch Pipeline / ManifestStore / Coordinator (caller executes).
 * Empty merged files ⇒ kind:"noop" (legal rewind-to-current); non-empty ⇒
 * transaction.
 */
import type {
  CodexChangeProposal,
  CodexEntry,
  CodexMutationIntent,
} from "@muses/writing-contracts";
import { CodexChangeProposalSchema } from "@muses/writing-contracts";
import type {
  CodexAutoRewindDiagnostic,
  CodexAutoRevertedPath,
} from "./codex-auto-rewind.js";
import { planCodexProposalRewind } from "./codex-proposal-rewind.js";
import {
  mergeTransactionFileRecords,
  planCodexAutoJournalTombstoneRecords,
  planCodexEntryFileRecords,
  planDroppedChapterTombstoneRecords,
  planProposalFileRecords,
} from "./book-transaction-file-plan.js";
import type {
  BookTransactionPrepareFileInput,
  BookTransactionPrepareInput,
} from "./book-transaction-manifest-store.js";
import { assertNoAncestorDescendantPathCollisions } from "./book-transaction-manifest-store.js";
import {
  assertAuthenticRewindCodexChangesResult,
  type PlanRewindCodexChangesResult,
} from "./rewind-codex-changes.js";
import type { CodexMutationTransition } from "./fs-codex-store.js";

const authenticRewindUnitOfWorkErrors = new WeakSet<object>();

export class RewindUnitOfWorkPlanError extends Error {
  readonly code: string;
  override readonly cause?: unknown;

  constructor(code: string, message: string, cause?: unknown) {
    super(message);
    this.name = "RewindUnitOfWorkPlanError";
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

function makeRewindUnitOfWorkPlanError(
  code: string,
  message: string,
  cause?: unknown,
): RewindUnitOfWorkPlanError {
  const error = new RewindUnitOfWorkPlanError(code, message, cause);
  authenticRewindUnitOfWorkErrors.add(error);
  return Object.freeze(error);
}

/**
 * Never-throw membership check for catch branches.
 * Bare `instanceof RewindUnitOfWorkPlanError` can rethrow via hostile
 * Proxy `getPrototypeOf` traps and drop the original cause.
 */
export function isRewindUnitOfWorkPlanError(
  value: unknown,
): value is RewindUnitOfWorkPlanError {
  try {
    return (
      value !== null
      && (typeof value === "object" || typeof value === "function")
      && authenticRewindUnitOfWorkErrors.has(value as object)
    );
  } catch {
    return false;
  }
}

/** Never-throw `instanceof Error` (hostile Proxy getPrototypeOf safe). */
function isErrorLike(value: unknown): value is Error {
  try {
    return value instanceof Error;
  } catch {
    return false;
  }
}

export interface PlanRewindUnitOfWorkArgs {
  readonly bookId: string;
  readonly txId: string;
  readonly targetChapter: number;
  readonly decidedAt: string;
  readonly stageA: PlanRewindCodexChangesResult;
  readonly currentProposals: readonly CodexChangeProposal[];
  readonly droppedChapters: readonly number[];
  /**
   * Optional archive payload writes (e.g. from captureRewoundArchiveFileRecords).
   * Merged **before** chapter directory tombstones so archive bytes land first.
   */
  readonly archiveFiles?: readonly BookTransactionPrepareFileInput[];
  /**
   * Optional target-chapter truth/snapshot writes (durable clamp etc.).
   * Merged after archive payloads, before chapter directory tombstones.
   */
  readonly targetTruthFiles?: readonly BookTransactionPrepareFileInput[];
}

/** Shared diagnostic / memory-cleanup fields for both result kinds. */
interface PlanRewindUnitOfWorkShared {
  readonly finalEntries: CodexEntry[];
  readonly changedIds: string[];
  readonly transitions: CodexMutationTransition[];
  readonly intents: Array<Extract<CodexMutationIntent, { action: "update" }>>;
  readonly proposalWrites: CodexChangeProposal[];
  readonly skipped: CodexAutoRewindDiagnostic[];
  readonly revertedJournalIds: string[];
  readonly droppedJournalIds: string[];
  readonly revertedPaths: CodexAutoRevertedPath[];
}

/**
 * Empty merged files — legal no-op (e.g. rewind to current chapter).
 * Caller must not invoke Coordinator; may still clear memory + emit rewound.
 */
export interface PlanRewindUnitOfWorkNoopResult extends PlanRewindUnitOfWorkShared {
  readonly kind: "noop";
  readonly prepareInput: null;
  readonly files: readonly [];
}

/** Non-empty files — ready for Coordinator.execute(prepareInput). */
export interface PlanRewindUnitOfWorkTransactionResult
  extends PlanRewindUnitOfWorkShared {
  readonly kind: "transaction";
  readonly prepareInput: BookTransactionPrepareInput;
  readonly files: BookTransactionPrepareFileInput[];
}

export type PlanRewindUnitOfWorkResult =
  | PlanRewindUnitOfWorkNoopResult
  | PlanRewindUnitOfWorkTransactionResult;

/**
 * Stage B: bind identity + proposals + dropped chapters → merge file records.
 *
 * All top-level args are snapshotted once at entry (no getter TOCTOU).
 * currentProposals are schema-parsed + detached once, then book-checked;
 * the proposal planner only consumes that snapshot.
 */
export function planRewindUnitOfWork(
  args: PlanRewindUnitOfWorkArgs,
): PlanRewindUnitOfWorkResult {
  // ── one-shot snapshot of all top-level args (no re-getters) ──────────
  let topLevel: {
    readonly stageA: PlanRewindUnitOfWorkArgs["stageA"];
    readonly bookIdRaw: PlanRewindUnitOfWorkArgs["bookId"];
    readonly txIdRaw: PlanRewindUnitOfWorkArgs["txId"];
    readonly decidedAtRaw: PlanRewindUnitOfWorkArgs["decidedAt"];
    readonly targetChapterRaw: PlanRewindUnitOfWorkArgs["targetChapter"];
    readonly currentProposalsRaw: PlanRewindUnitOfWorkArgs["currentProposals"];
    readonly droppedChaptersRaw: PlanRewindUnitOfWorkArgs["droppedChapters"];
    readonly archiveFilesRaw: PlanRewindUnitOfWorkArgs["archiveFiles"];
    readonly targetTruthFilesRaw: PlanRewindUnitOfWorkArgs["targetTruthFiles"];
  };
  try {
    topLevel = {
      stageA: args.stageA,
      bookIdRaw: args.bookId,
      txIdRaw: args.txId,
      decidedAtRaw: args.decidedAt,
      targetChapterRaw: args.targetChapter,
      currentProposalsRaw: args.currentProposals,
      droppedChaptersRaw: args.droppedChapters,
      archiveFilesRaw: args.archiveFiles,
      targetTruthFilesRaw: args.targetTruthFiles,
    };
  } catch (error) {
    throw wrap("invalid_args", "top-level args snapshot failed", error);
  }
  const {
    stageA,
    bookIdRaw,
    txIdRaw,
    decidedAtRaw,
    targetChapterRaw,
    currentProposalsRaw,
    droppedChaptersRaw,
    archiveFilesRaw,
    targetTruthFilesRaw,
  } = topLevel;

  const bookId = assertNonEmptyString(bookIdRaw, "bookId", "invalid_bookId");
  const txId = assertNonEmptyString(txIdRaw, "txId", "invalid_txId");
  const decidedAt = assertNonEmptyString(
    decidedAtRaw,
    "decidedAt",
    "invalid_decidedAt",
  );
  assertTargetChapter(targetChapterRaw);
  const targetChapter = targetChapterRaw;

  let archiveFilesSnap: BookTransactionPrepareFileInput[];
  try {
    archiveFilesSnap = snapshotPrepareFileInputs(
      archiveFilesRaw,
      "archiveFiles",
    );
  } catch (error) {
    if (isRewindUnitOfWorkPlanError(error)) throw error;
    throw wrap("invalid_archive_files", "archiveFiles snapshot failed", error);
  }

  let targetTruthFilesSnap: BookTransactionPrepareFileInput[];
  try {
    targetTruthFilesSnap = snapshotPrepareFileInputs(
      targetTruthFilesRaw,
      "targetTruthFiles",
    );
  } catch (error) {
    if (isRewindUnitOfWorkPlanError(error)) throw error;
    throw wrap(
      "invalid_target_truth_files",
      "targetTruthFiles snapshot failed",
      error,
    );
  }

  // Authenticity before any clone/use of Stage A (reject forged/structural clones).
  try {
    assertAuthenticRewindCodexChangesResult(stageA);
  } catch (error) {
    throw wrap("forged_stage_a", "stageA authenticity check failed", error);
  }
  assertStageAIdentity(stageA, bookId, txId, decidedAt, targetChapter);

  // Detached proposal snapshot: one schema parse + book-check per element.
  // Subsequent planning only uses this array (bookId getter cannot flip later).
  let proposalSnapshot: CodexChangeProposal[];
  try {
    proposalSnapshot = snapshotProposals(currentProposalsRaw, bookId);
  } catch (error) {
    if (isRewindUnitOfWorkPlanError(error)) throw error;
    throw wrap(
      "invalid_proposal",
      "currentProposals snapshot failed",
      error,
    );
  }

  let droppedChapters: number[];
  try {
    droppedChapters = normalizeDroppedChapters(
      droppedChaptersRaw,
      targetChapter,
    );
  } catch (error) {
    throw wrap(
      "invalid_dropped_chapter",
      "droppedChapters validation failed",
      error,
    );
  }

  // Entry file records from Stage A transitions (may be empty on full skip).
  let entryFiles: BookTransactionPrepareFileInput[];
  try {
    entryFiles = planCodexEntryFileRecords(stageA.transitions);
  } catch (error) {
    throw wrap("entry_plan_failed", "planCodexEntryFileRecords failed", error);
  }

  let proposalWrites: CodexChangeProposal[];
  try {
    const proposalPlan = planCodexProposalRewind({
      targetChapter,
      current: proposalSnapshot,
      decidedAt,
    });
    proposalWrites = proposalPlan.writes.map((w) => structuredClone(w));
  } catch (error) {
    throw wrap(
      "proposal_plan_failed",
      "planCodexProposalRewind failed",
      error,
    );
  }

  let proposalFiles: BookTransactionPrepareFileInput[];
  try {
    proposalFiles = planProposalFileRecords(proposalWrites);
  } catch (error) {
    throw wrap("proposal_files_failed", "planProposalFileRecords failed", error);
  }

  let journalFiles: BookTransactionPrepareFileInput[];
  try {
    journalFiles = planCodexAutoJournalTombstoneRecords(
      stageA.droppedJournalIds,
    );
  } catch (error) {
    throw wrap(
      "journal_tombstone_failed",
      "planCodexAutoJournalTombstoneRecords failed",
      error,
    );
  }

  let chapterFiles: BookTransactionPrepareFileInput[];
  try {
    chapterFiles = planDroppedChapterTombstoneRecords(droppedChapters);
  } catch (error) {
    throw wrap(
      "chapter_tombstone_failed",
      "planDroppedChapterTombstoneRecords failed",
      error,
    );
  }

  // Deterministic group order: entry → proposal → journal tombstones →
  // archive payloads → target truth → chapter directory tombstones.
  // Archive bytes thus commit before source chapter deletion.
  let files: BookTransactionPrepareFileInput[];
  try {
    files = mergeTransactionFileRecords([
      entryFiles,
      proposalFiles,
      journalFiles,
      archiveFilesSnap,
      targetTruthFilesSnap,
      chapterFiles,
    ]);
    assertNoAncestorDescendantPathCollisions(
      files.map((file) => file.path),
      "planRewindUnitOfWork",
    );
  } catch (error) {
    throw wrap("merge_failed", "mergeTransactionFileRecords failed", error);
  }

  const intents = stageA.intents.map((i) => structuredClone(i));
  const shared: PlanRewindUnitOfWorkShared = {
    finalEntries: stageA.finalEntries.map((e) => structuredClone(e)),
    changedIds: [...stageA.changedIds],
    transitions: stageA.transitions.map((t) => ({
      before: t.before === null ? null : structuredClone(t.before),
      after: structuredClone(t.after),
    })),
    intents,
    proposalWrites,
    skipped: structuredClone(stageA.skipped),
    revertedJournalIds: [...stageA.revertedJournalIds],
    droppedJournalIds: [...stageA.droppedJournalIds],
    revertedPaths: structuredClone(stageA.revertedPaths),
  };

  // Legal no-op (rewind-to-current): empty files — do not hand Coordinator empty plan.
  if (files.length === 0) {
    return {
      kind: "noop",
      prepareInput: null,
      files: [],
      ...shared,
    };
  }

  const prepareInput: BookTransactionPrepareInput = {
    id: txId,
    bookId,
    createdAt: decidedAt,
    intents: intents.map((i) => structuredClone(i)),
    files: deepCloneFiles(files),
  };

  return {
    kind: "transaction",
    prepareInput,
    files: deepCloneFiles(files),
    ...shared,
  };
}

/**
 * One-pass snapshot of proposals: read bookId once, schema-parse a detached
 * clone with that snapshotted bookId forced (blocks getter flip TOCTOU).
 */
function snapshotProposals(
  proposals: readonly CodexChangeProposal[],
  bookId: string,
): CodexChangeProposal[] {
  if (proposals == null || typeof proposals !== "object") {
    throw makeRewindUnitOfWorkPlanError(
      "invalid_proposal",
      "planRewindUnitOfWork: currentProposals must be array-like",
    );
  }
  let length: unknown;
  try {
    length = proposals.length;
  } catch (error) {
    throw wrap(
      "invalid_proposal",
      "currentProposals.length access failed",
      error,
    );
  }
  if (
    typeof length !== "number"
    || !Number.isSafeInteger(length)
    || length < 0
  ) {
    throw makeRewindUnitOfWorkPlanError(
      "invalid_proposal",
      `planRewindUnitOfWork: currentProposals.length must be a non-negative safe integer, got ${safeErrorDetail(length)}`,
    );
  }
  const out: CodexChangeProposal[] = [];
  for (let i = 0; i < length; i++) {
    const p = proposals[i];
    if (p == null || typeof p !== "object") {
      throw makeRewindUnitOfWorkPlanError(
        "invalid_proposal",
        `planRewindUnitOfWork: currentProposals[${i}] is not an object`,
      );
    }
    // Read bookId exactly once for this element.
    let pBookId: unknown;
    try {
      pBookId = p.bookId;
    } catch (error) {
      throw wrap(
        "invalid_proposal",
        `currentProposals[${i}].bookId access failed`,
        error,
      );
    }
    if (pBookId !== bookId) {
      throw makeRewindUnitOfWorkPlanError(
        "foreign_proposal",
        `planRewindUnitOfWork: currentProposals[${i}] bookId ${safeErrorDetail(pBookId)} !== ${bookId}`,
      );
    }
    let detached: unknown;
    try {
      detached = structuredClone(p);
    } catch (error) {
      throw wrap(
        "invalid_proposal",
        `currentProposals[${i}] structuredClone failed`,
        error,
      );
    }
    // Force the first-read bookId onto the detached clone (TOCTOU-safe).
    const forced =
      detached !== null && typeof detached === "object"
        ? { ...(detached as object), bookId: pBookId }
        : detached;
    try {
      out.push(CodexChangeProposalSchema.parse(forced));
    } catch (error) {
      throw wrap(
        "invalid_proposal",
        `currentProposals[${i}] schema parse failed`,
        error,
      );
    }
  }
  return out;
}

function assertStageAIdentity(
  stageA: PlanRewindCodexChangesResult,
  bookId: string,
  txId: string,
  decidedAt: string,
  targetChapter: number,
): void {
  if (stageA.bookId !== bookId) {
    throw makeRewindUnitOfWorkPlanError(
      "stage_a_identity_mismatch",
      `planRewindUnitOfWork: stageA.bookId ${stageA.bookId} !== args.bookId ${bookId}`,
    );
  }
  if (stageA.txId !== txId) {
    throw makeRewindUnitOfWorkPlanError(
      "stage_a_identity_mismatch",
      `planRewindUnitOfWork: stageA.txId ${stageA.txId} !== args.txId ${txId}`,
    );
  }
  if (stageA.targetChapter !== targetChapter) {
    throw makeRewindUnitOfWorkPlanError(
      "stage_a_identity_mismatch",
      `planRewindUnitOfWork: stageA.targetChapter ${stageA.targetChapter} !== args.targetChapter ${targetChapter}`,
    );
  }
  if (stageA.decidedAt !== decidedAt) {
    throw makeRewindUnitOfWorkPlanError(
      "stage_a_identity_mismatch",
      `planRewindUnitOfWork: stageA.decidedAt ${stageA.decidedAt} !== args.decidedAt ${decidedAt}`,
    );
  }
}

function normalizeDroppedChapters(
  chapters: readonly number[],
  targetChapter: number,
): number[] {
  if (chapters == null || typeof chapters !== "object") {
    throw makeRewindUnitOfWorkPlanError(
      "invalid_dropped_chapter",
      "planRewindUnitOfWork: droppedChapters must be array-like",
    );
  }
  let length: unknown;
  try {
    length = chapters.length;
  } catch (error) {
    throw wrap(
      "invalid_dropped_chapter",
      "droppedChapters.length access failed",
      error,
    );
  }
  if (
    typeof length !== "number"
    || !Number.isSafeInteger(length)
    || length < 0
  ) {
    throw makeRewindUnitOfWorkPlanError(
      "invalid_dropped_chapter",
      `planRewindUnitOfWork: droppedChapters.length must be a non-negative safe integer, got ${safeErrorDetail(length)}`,
    );
  }
  const seen = new Set<number>();
  const out: number[] = [];
  for (let i = 0; i < length; i++) {
    let ch: unknown;
    try {
      ch = chapters[i];
    } catch (error) {
      throw wrap(
        "invalid_dropped_chapter",
        `droppedChapters[${i}] access failed`,
        error,
      );
    }
    if (typeof ch !== "number" || !Number.isSafeInteger(ch) || ch <= 0) {
      throw makeRewindUnitOfWorkPlanError(
        "invalid_dropped_chapter",
        `planRewindUnitOfWork: droppedChapters[${i}] must be a positive safe integer, got ${safeErrorDetail(ch)}`,
      );
    }
    if (ch <= targetChapter) {
      throw makeRewindUnitOfWorkPlanError(
        "dropped_chapter_not_above_target",
        `planRewindUnitOfWork: droppedChapters[${i}]=${ch} must be > targetChapter ${targetChapter}`,
      );
    }
    if (seen.has(ch)) {
      throw makeRewindUnitOfWorkPlanError(
        "duplicate_dropped_chapter",
        `planRewindUnitOfWork: duplicate dropped chapter ${ch}`,
      );
    }
    seen.add(ch);
    out.push(ch);
  }
  return out;
}

function assertNonEmptyString(
  value: unknown,
  field: string,
  code: string,
): string {
  if (typeof value !== "string" || value.length === 0) {
    throw makeRewindUnitOfWorkPlanError(
      code,
      `planRewindUnitOfWork: ${field} must be a non-empty string`,
    );
  }
  return value;
}

function assertTargetChapter(chapter: unknown): void {
  if (typeof chapter !== "number" || !Number.isSafeInteger(chapter) || chapter < 0) {
    throw makeRewindUnitOfWorkPlanError(
      "invalid_target_chapter",
      `planRewindUnitOfWork: targetChapter must be a non-negative safe integer, got ${safeErrorDetail(chapter)}`,
    );
  }
}

function wrap(
  code: string,
  prefix: string,
  error: unknown,
): RewindUnitOfWorkPlanError {
  if (isRewindUnitOfWorkPlanError(error)) return error;
  const detail = safeErrorDetail(error);
  return makeRewindUnitOfWorkPlanError(
    code,
    `planRewindUnitOfWork: ${prefix}: ${detail}`,
    error,
  );
}

/** Never rethrow while formatting (hostile toString / getters / proxies). */
function safeErrorDetail(error: unknown): string {
  try {
    // No bare instanceof — Proxy getPrototypeOf may throw.
    if (isErrorLike(error)) {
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

function deepCloneFiles(
  files: readonly BookTransactionPrepareFileInput[],
): BookTransactionPrepareFileInput[] {
  return files.map((f) => cloneOnePrepareFile(f));
}

/**
 * Snapshot optional prepare-file arrays (archive / target-truth).
 * Absent → []; present must be array-like with safe integer length ≥ 0.
 * Deep-clones each record (content Uint8Array copied).
 */
function snapshotPrepareFileInputs(
  raw: readonly BookTransactionPrepareFileInput[] | undefined,
  field: string,
): BookTransactionPrepareFileInput[] {
  if (raw === undefined) return [];
  if (raw == null || typeof raw !== "object") {
    throw makeRewindUnitOfWorkPlanError(
      `invalid_${field}`,
      `planRewindUnitOfWork: ${field} must be array-like or omitted`,
    );
  }
  let length: unknown;
  try {
    length = raw.length;
  } catch (error) {
    throw wrap(
      `invalid_${field}`,
      `${field}.length access failed`,
      error,
    );
  }
  if (
    typeof length !== "number"
    || !Number.isSafeInteger(length)
    || length < 0
  ) {
    throw makeRewindUnitOfWorkPlanError(
      `invalid_${field}`,
      `planRewindUnitOfWork: ${field}.length must be a non-negative safe integer, got ${safeErrorDetail(length)}`,
    );
  }
  const out: BookTransactionPrepareFileInput[] = [];
  for (let i = 0; i < length; i++) {
    let item: unknown;
    try {
      item = raw[i];
    } catch (error) {
      throw wrap(
        `invalid_${field}`,
        `${field}[${i}] access failed`,
        error,
      );
    }
    if (item == null || typeof item !== "object") {
      throw makeRewindUnitOfWorkPlanError(
        `invalid_${field}`,
        `planRewindUnitOfWork: ${field}[${i}] must be an object`,
      );
    }
    try {
      out.push(cloneOnePrepareFile(item as BookTransactionPrepareFileInput));
    } catch (error) {
      throw wrap(
        `invalid_${field}`,
        `${field}[${i}] clone failed`,
        error,
      );
    }
  }
  return out;
}

function cloneOnePrepareFile(
  f: BookTransactionPrepareFileInput,
): BookTransactionPrepareFileInput {
  const path = f.path;
  const hasTombstone = "tombstone" in f;
  const tombstone = hasTombstone
    ? (f as { tombstone?: unknown }).tombstone
    : undefined;
  const kind = "tombstoneKind" in f
    ? (f as { tombstoneKind?: unknown }).tombstoneKind
    : undefined;
  if (hasTombstone && tombstone !== true && tombstone !== false) {
    throw makeRewindUnitOfWorkPlanError(
      "invalid_tombstone",
      "prepare file tombstone must be true|false when present",
    );
  }
  if (tombstone === true) {
    if (kind !== undefined && kind !== "file" && kind !== "directory") {
      throw makeRewindUnitOfWorkPlanError(
        "invalid_tombstone_kind",
        "prepare file tombstoneKind must be file|directory",
      );
    }
    const validatedKind: "file" | "directory" | undefined =
      kind === "file" || kind === "directory"
        ? kind
        : undefined;
    return {
      path,
      tombstone: true as const,
      ...(validatedKind !== undefined ? { tombstoneKind: validatedKind } : {}),
    };
  }
  if (kind !== undefined) {
    throw makeRewindUnitOfWorkPlanError(
      "invalid_tombstone_kind",
      "prepare file tombstoneKind is only allowed with tombstone:true",
    );
  }
  const content = (f as { content: string | Uint8Array }).content;
  if (typeof content === "string") {
    return { path, content };
  }
  if (content instanceof Uint8Array) {
    return { path, content: new Uint8Array(content) };
  }
  throw makeRewindUnitOfWorkPlanError(
    "invalid_file_content",
    "prepare file content must be string or Uint8Array",
  );
}
