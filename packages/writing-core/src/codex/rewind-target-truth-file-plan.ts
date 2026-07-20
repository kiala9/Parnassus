/**
 * Pure planner for the target chapter truth record written by a rewind UoW.
 *
 * Rewind may have to clamp `lastValidContinuityAuditChapter` back to the
 * target chapter.  The legacy Pipeline only changed that value in memory;
 * this planner emits the exact `truth.json` payload needed to make the clamp
 * part of the same book transaction as Codex reversal and chapter removal.
 */
import {
  RuntimeStateSchema,
  type RuntimeState,
} from "@muses/writing-contracts";
import { types as nodeUtilTypes } from "node:util";
import type { BookTransactionPrepareFileInput } from "./book-transaction-manifest-store.js";
import {
  assertStagingRelativePath,
  snapshotJsonBytes,
} from "./book-transaction-file-plan.js";

export class RewindTargetTruthFilePlanError extends Error {
  readonly code: string;
  override readonly cause?: unknown;

  constructor(code: string, message: string, cause?: unknown) {
    super(message);
    this.name = "RewindTargetTruthFilePlanError";
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

export interface PlanRewindTargetTruthFileArgs {
  readonly targetChapter: number;
  /** Book-root-relative directory selected by ChapterContentVersionStore. */
  readonly chapterDir: string;
  readonly truth: RuntimeState;
}

export interface RewindTargetTruthFilePlan {
  readonly truth: RuntimeState;
  readonly changed: boolean;
  readonly files: BookTransactionPrepareFileInput[];
}

/**
 * Validate and clone the target truth, then emit one payload record only when
 * the continuity marker needs clamping.  Zero IO; caller inputs are untouched.
 */
export function planRewindTargetTruthFile(
  args: PlanRewindTargetTruthFileArgs,
): RewindTargetTruthFilePlan {
  let targetChapterRaw: unknown;
  let chapterDirRaw: unknown;
  let truthRaw: unknown;
  try {
    targetChapterRaw = args.targetChapter;
    chapterDirRaw = args.chapterDir;
    truthRaw = args.truth;
  } catch (error) {
    throw new RewindTargetTruthFilePlanError(
      "input_access_failed",
      "planRewindTargetTruthFile: failed to snapshot input",
      error,
    );
  }

  if (
    typeof targetChapterRaw !== "number"
    || !Number.isSafeInteger(targetChapterRaw)
    || targetChapterRaw < 0
  ) {
    throw new RewindTargetTruthFilePlanError(
      "invalid_target_chapter",
      "planRewindTargetTruthFile: targetChapter must be a non-negative safe integer",
    );
  }
  const targetChapter = targetChapterRaw;
  const chapterDir = validateChapterDir(chapterDirRaw, targetChapter);

  try {
    const parsed = RuntimeStateSchema.safeParse(truthRaw);
    if (!parsed.success) {
      throw new RewindTargetTruthFilePlanError(
        "invalid_truth",
        `planRewindTargetTruthFile: truth failed RuntimeStateSchema: ${parsed.error.message}`,
        parsed.error,
      );
    }

    // RuntimeState intentionally contains a few opaque record values.  Reject
    // accessors/exotic/non-JSON values there instead of letting repeated reads
    // produce different in-memory truth and durable bytes.
    assertDataOnlyJsonTree(parsed.data, new WeakSet<object>());

    // One JSON round-trip is the canonical snapshot boundary.  Everything
    // below is derived from this detached value; no caller-owned object is
    // read twice.
    const normalizedBytes = snapshotJsonBytes(parsed.data);
    const current = RuntimeStateSchema.parse(
      JSON.parse(normalizedBytes) as unknown,
    ) as RuntimeState;
    const marker = current.lastValidContinuityAuditChapter;
    const changed = marker !== undefined && marker > targetChapter;

    if (!changed) {
      return {
        truth: current,
        changed: false,
        files: [],
      };
    }

    const clamped = {
      ...current,
      lastValidContinuityAuditChapter: targetChapter,
    };
    const content = snapshotJsonBytes(clamped);
    const truth = RuntimeStateSchema.parse(
      JSON.parse(content) as unknown,
    ) as RuntimeState;
    return {
      truth,
      changed: true,
      files: [{
        path: assertStagingRelativePath(`${chapterDir}/truth.json`),
        content,
      }],
    };
  } catch (error) {
    if (isRewindTargetTruthFilePlanError(error)) throw error;
    throw new RewindTargetTruthFilePlanError(
      "truth_snapshot_failed",
      "planRewindTargetTruthFile: truth snapshot failed",
      error,
    );
  }
}

function validateChapterDir(value: unknown, targetChapter: number): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new RewindTargetTruthFilePlanError(
      "invalid_chapter_dir",
      "planRewindTargetTruthFile: chapterDir must be a non-empty string",
    );
  }

  let normalized: string;
  try {
    normalized = assertStagingRelativePath(value);
  } catch (error) {
    throw new RewindTargetTruthFilePlanError(
      "invalid_chapter_dir",
      "planRewindTargetTruthFile: chapterDir failed staging-path validation",
      error,
    );
  }

  const plain = `.swarm/chapters/${String(targetChapter)}`;
  const padded = `.swarm/chapters/${String(targetChapter).padStart(4, "0")}`;
  if (normalized !== plain && normalized !== padded) {
    throw new RewindTargetTruthFilePlanError(
      "chapter_dir_mismatch",
      `planRewindTargetTruthFile: chapterDir must identify target chapter ${targetChapter}`,
    );
  }
  return normalized;
}

function isRewindTargetTruthFilePlanError(
  value: unknown,
): value is RewindTargetTruthFilePlanError {
  try {
    return value instanceof RewindTargetTruthFilePlanError;
  } catch {
    return false;
  }
}

/** Reject values whose JSON representation can change merely by reading it. */
function assertDataOnlyJsonTree(
  value: unknown,
  ancestors: WeakSet<object>,
): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new RewindTargetTruthFilePlanError(
        "non_json_truth",
        "planRewindTargetTruthFile: truth contains a non-finite number",
      );
    }
    return;
  }
  if (typeof value === "undefined") return;
  if (typeof value !== "object") {
    throw new RewindTargetTruthFilePlanError(
      "non_json_truth",
      "planRewindTargetTruthFile: truth contains a non-JSON value",
    );
  }

  const object = value as object;
  if (nodeUtilTypes.isProxy(object)) {
    throw new RewindTargetTruthFilePlanError(
      "unstable_truth",
      "planRewindTargetTruthFile: truth contains a Proxy",
    );
  }
  if (ancestors.has(object)) {
    throw new RewindTargetTruthFilePlanError(
      "cyclic_truth",
      "planRewindTargetTruthFile: truth contains a cycle",
    );
  }

  const prototype = Object.getPrototypeOf(object) as unknown;
  if (
    prototype !== Object.prototype
    && prototype !== Array.prototype
    && prototype !== null
  ) {
    throw new RewindTargetTruthFilePlanError(
      "non_json_truth",
      "planRewindTargetTruthFile: truth contains an exotic object",
    );
  }

  ancestors.add(object);
  try {
    const descriptors = Object.getOwnPropertyDescriptors(object);
    if (Object.getOwnPropertySymbols(object).length > 0) {
      throw new RewindTargetTruthFilePlanError(
        "non_json_truth",
        "planRewindTargetTruthFile: truth contains symbol keys",
      );
    }
    for (const descriptor of Object.values(descriptors)) {
      if (descriptor.get !== undefined || descriptor.set !== undefined) {
        throw new RewindTargetTruthFilePlanError(
          "unstable_truth",
          "planRewindTargetTruthFile: truth contains an accessor",
        );
      }
      assertDataOnlyJsonTree(descriptor.value, ancestors);
    }
  } finally {
    ancestors.delete(object);
  }
}
