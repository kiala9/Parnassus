/**
 * Narrow post-commit reload helper for approve UoW (P9).
 *
 * After coordinator commit, rehydrate in-memory stores from disk in a fixed
 * order, then return a deep-cloned ChapterSnapshot for the approved chapter.
 *
 * Zero IO of its own — only calls store.reloadFromDisk / get. Does not mutate
 * caller args. Does not attempt fake rollback if a later stage fails after an
 * earlier store already reloaded (disk is already committed).
 */
import { RuntimeStateSchema } from "@muses/writing-contracts";
import type {
  ChapterSnapshot,
  SnapshotStore,
} from "../snapshot/snapshot-store.js";

/** Minimal reload surface — concrete CodexStore / CodexProposalStore satisfy this. */
export interface ReloadFromDiskStore {
  reloadFromDisk(): void;
}

export interface ReloadApproveTransactionStateArgs {
  readonly chapter: number;
  readonly snapshotStore: SnapshotStore;
  /** When provided, must expose reloadFromDisk (missing method → fail-closed). */
  readonly codexStore?: ReloadFromDiskStore | null;
  /** When provided, must expose reloadFromDisk (missing method → fail-closed). */
  readonly codexProposalStore?: ReloadFromDiskStore | null;
}

export type ReloadApproveTransactionStage =
  | "codex_reload"
  | "proposal_reload"
  | "snapshot_reload"
  | "snapshot_get"
  | "snapshot_validate"
  | "snapshot_clone";

export class ReloadApproveTransactionError extends Error {
  readonly code: string;
  readonly stage: ReloadApproveTransactionStage;
  override readonly cause?: unknown;

  constructor(
    stage: ReloadApproveTransactionStage,
    code: string,
    message: string,
    cause?: unknown,
  ) {
    super(message);
    this.name = "ReloadApproveTransactionError";
    this.stage = stage;
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

/**
 * Reload stores then fetch the chapter snapshot as a deep clone.
 *
 * Order (strict):
 * 1. codexStore.reloadFromDisk (if codexStore provided)
 * 2. codexProposalStore.reloadFromDisk (if provided)
 * 3. snapshotStore.reloadFromDisk (required method — no silent skip)
 * 4. snapshotStore.get(chapter) + validate + structuredClone
 *
 * Any throw stops subsequent stages; error is rethrown with stage context.
 * Error formatting never rethrows (including throwing `toString` causes).
 */
export function reloadApproveTransactionState(
  args: ReloadApproveTransactionStateArgs,
): ChapterSnapshot {
  const chapter = assertChapter(args.chapter);

  if (args.codexStore != null) {
    invokeReload(
      "codex_reload",
      "codexStore",
      args.codexStore as object,
    );
  }

  if (args.codexProposalStore != null) {
    invokeReload(
      "proposal_reload",
      "codexProposalStore",
      args.codexProposalStore as object,
    );
  }

  invokeReload(
    "snapshot_reload",
    "snapshotStore",
    args.snapshotStore as object,
  );

  let snapshot: ChapterSnapshot | undefined;
  try {
    snapshot = args.snapshotStore.get(chapter);
  } catch (error) {
    throw wrapStageError(
      "snapshot_get",
      "snapshot_get_threw",
      `reloadApproveTransactionState: snapshotStore.get(${chapter}) threw`,
      error,
    );
  }

  if (snapshot === undefined) {
    throw new ReloadApproveTransactionError(
      "snapshot_get",
      "snapshot_missing",
      `reloadApproveTransactionState: no snapshot for chapter ${chapter} after reload`,
    );
  }

  return validateAndCloneSnapshot(chapter, snapshot);
}

function assertChapter(chapter: unknown): number {
  if (typeof chapter !== "number" || !Number.isSafeInteger(chapter) || chapter < 0) {
    throw new ReloadApproveTransactionError(
      "snapshot_validate",
      "invalid_chapter",
      `reloadApproveTransactionState: chapter must be a non-negative safe integer, got ${safeErrorDetail(chapter)}`,
    );
  }
  return chapter;
}

function invokeReload(
  stage: ReloadApproveTransactionStage,
  label: string,
  store: object,
): void {
  const reload = (store as { reloadFromDisk?: unknown }).reloadFromDisk;
  if (typeof reload !== "function") {
    throw new ReloadApproveTransactionError(
      stage,
      "reload_seam_missing",
      `reloadApproveTransactionState: ${label}.reloadFromDisk is missing (fail-closed)`,
    );
  }
  try {
    (reload as () => void).call(store);
  } catch (error) {
    throw wrapStageError(
      stage,
      "reload_threw",
      `reloadApproveTransactionState: ${label}.reloadFromDisk failed`,
      error,
    );
  }
}

/**
 * Format an unknown thrown value without ever rethrowing.
 * Avoids `String(x)` / default object coercion when `toString` throws.
 */
function safeErrorDetail(error: unknown): string {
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
    if (typeof error === "number" || typeof error === "boolean" || typeof error === "bigint") {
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
    // object / function — never call String(error) (invokes user toString).
    return Object.prototype.toString.call(error);
  } catch {
    return "[unprintable error]";
  }
}

function wrapStageError(
  stage: ReloadApproveTransactionStage,
  code: string,
  prefix: string,
  error: unknown,
): ReloadApproveTransactionError {
  const detail = safeErrorDetail(error);
  return new ReloadApproveTransactionError(
    stage,
    code,
    `${prefix}: ${detail}`,
    error,
  );
}

function validateAndCloneSnapshot(
  expectedChapter: number,
  snapshot: ChapterSnapshot,
): ChapterSnapshot {
  if (snapshot.chapter !== expectedChapter) {
    throw new ReloadApproveTransactionError(
      "snapshot_validate",
      "snapshot_chapter_mismatch",
      `reloadApproveTransactionState: snapshot.chapter ${snapshot.chapter} !== requested ${expectedChapter}`,
    );
  }

  const truthParsed = RuntimeStateSchema.safeParse(snapshot.truth);
  if (!truthParsed.success) {
    throw new ReloadApproveTransactionError(
      "snapshot_validate",
      "invalid_truth",
      `reloadApproveTransactionState: snapshot.truth failed RuntimeStateSchema: ${truthParsed.error.message}`,
    );
  }

  if (typeof snapshot.text !== "string") {
    throw new ReloadApproveTransactionError(
      "snapshot_validate",
      "invalid_snapshot",
      "reloadApproveTransactionState: snapshot.text must be a string",
    );
  }

  // Deep clone so caller cannot alias store-owned memory.
  try {
    return structuredClone(snapshot) as ChapterSnapshot;
  } catch (error) {
    throw wrapStageError(
      "snapshot_clone",
      "clone_failed",
      "reloadApproveTransactionState: structuredClone(snapshot) failed",
      error,
    );
  }
}
