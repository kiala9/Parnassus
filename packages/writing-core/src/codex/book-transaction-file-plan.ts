/**
 * Pure file-record planners for BookTransactionManifestStore UoW (P9 Slice 1).
 *
 * Zero IO / zero store mutation. Outputs book-root-relative
 * BookTransactionPrepareFileInput[] with bytes matching current store
 * serialization parity (JSON newline rules, path shapes, filename helpers).
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  CodexAutoJournalEntrySchema,
  CodexChangeProposalSchema,
  CodexEntrySchema,
  LlmCallEventSchema,
  RuntimeStateSchema,
  type CodexAutoJournalEntry,
  type CodexChangeProposal,
  type CodexEntry,
} from "@muses/writing-contracts";
import {
  assertNoUnpairedSurrogatesInLogicalId,
  codexEntryFilename,
  CodexIdError,
  MAX_FILENAME_COMPONENT_UTF16,
  truncateFilenameComponentUtf16Safe,
} from "./codex-id.js";
import type { BookTransactionPrepareFileInput } from "./book-transaction-manifest-store.js";
import {
  normalizeBookRelativeTargetPath,
  portablePathKey,
} from "./book-transaction-manifest-store.js";
import type { ChapterSnapshot } from "../snapshot/snapshot-store.js";
import type { ChapterContentVersionBasis } from "../snapshot/chapter-content-version-store.js";

// ── filename helpers (parity with stores; exported for tests) ──────────

const WIN_RESERVED = /[<>:"/\\|?*\x00-\x1f]/g;

/**
 * Max UTF-8 byte length of a single path component for portable staging
 * (common filesystem NAME_MAX / Windows component limit). Fail closed in
 * the planner so long Codex ids never wait for a mid-stage FS error.
 */
export const MAX_PATH_SEGMENT_UTF8_BYTES = 255;

export class BookTransactionFilePlanError extends Error {
  readonly code: string;
  override readonly cause?: unknown;

  constructor(code: string, message: string, cause?: unknown) {
    super(message);
    this.name = "BookTransactionFilePlanError";
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

/**
 * Must match CodexProposalStore private `proposalFileName` algorithm exactly.
 * Fail-closed on unpaired UTF-16 surrogates (parity with codexEntryFilename).
 */
export function proposalFileName(id: string): string {
  assertLogicalIdForFilename(id, "proposal id");
  const safe =
    truncateFilenameComponentUtf16Safe(
      id.replace(WIN_RESERVED, "-").replace(/[. ]+$/g, "-"),
      MAX_FILENAME_COMPONENT_UTF16,
    ) || "proposal";
  const hash = createHash("sha1").update(id).digest("hex").slice(0, 12);
  return `${safe}-${hash}.json`;
}

/**
 * Windows-safe stable filename for AUTO journal ids under
 * `.swarm/codex-auto-journals/`.
 * Fail-closed on unpaired UTF-16 surrogates.
 */
export function codexAutoJournalFileName(journalId: string): string {
  assertLogicalIdForFilename(journalId, "journal id");
  const safe =
    truncateFilenameComponentUtf16Safe(
      journalId.replace(WIN_RESERVED, "-").replace(/[. ]+$/g, "-"),
      MAX_FILENAME_COMPONENT_UTF16,
    ) || "journal";
  const hash = createHash("sha1").update(journalId).digest("hex").slice(0, 12);
  return `${safe}-${hash}.json`;
}

/**
 * Shared logical-id gate for filename helpers. Rewraps CodexIdError as
 * BookTransactionFilePlanError so planner call sites keep one error type.
 */
function assertLogicalIdForFilename(id: string, label: string): void {
  if (typeof id !== "string" || id.length === 0) {
    throw new BookTransactionFilePlanError(
      "invalid_id",
      `filename helper: ${label} must be a non-empty string`,
    );
  }
  try {
    assertNoUnpairedSurrogatesInLogicalId(id, label);
  } catch (error) {
    if (error instanceof CodexIdError) {
      throw new BookTransactionFilePlanError(
        error.code,
        `filename helper: ${error.message}`,
      );
    }
    throw error;
  }
}

/** Codex entry relative path — parity with CodexStore.codexDir + codexEntryFilename. */
export function codexEntryRelativePath(id: string): string {
  return `.swarm/codex/${codexEntryFilename(id)}`;
}

/**
 * History dir stem = entry basename without .json
 * (parity with CodexStore.historyDir + codexEntryFilename(...).replace(/\.json$/, "")).
 */
export function codexHistoryRelativePath(id: string, version: number): string {
  const stem = codexEntryFilename(id).replace(/\.json$/, "");
  return `.swarm/codex/.history/${stem}/${version}.json`;
}

export function codexProposalRelativePath(id: string): string {
  return `.swarm/codex-proposals/${proposalFileName(id)}`;
}

export function codexAutoJournalRelativePath(journalId: string): string {
  return `.swarm/codex-auto-journals/${codexAutoJournalFileName(journalId)}`;
}

/** Chapter folder pad = 4 (parity with FileSystemSnapshotStore PAD). */
export function chapterDirRelative(chapter: number): string {
  if (!Number.isSafeInteger(chapter) || chapter < 0) {
    throw new Error(
      `book-transaction-file-plan: chapter must be non-negative safe integer, got ${String(chapter)}`,
    );
  }
  return `.swarm/chapters/${String(chapter).padStart(4, "0")}`;
}

// ── path safety ────────────────────────────────────────────────────────

/**
 * Normalize via manifest path rules, then fail-closed if any path segment
 * exceeds MAX_PATH_SEGMENT_UTF8_BYTES (UTF-8).
 */
export function assertStagingRelativePath(raw: string): string {
  const path = normalizeBookRelativeTargetPath(raw);
  for (const seg of path.split("/")) {
    const bytes = Buffer.byteLength(seg, "utf8");
    if (bytes > MAX_PATH_SEGMENT_UTF8_BYTES) {
      throw new BookTransactionFilePlanError(
        "path_segment_too_long",
        `path segment exceeds ${MAX_PATH_SEGMENT_UTF8_BYTES} UTF-8 bytes `
          + `(got ${bytes}): ${seg.slice(0, 48)}…`,
      );
    }
  }
  return path;
}

function withSafePath(path: string): string {
  return assertStagingRelativePath(path);
}

// ── JSON parity ────────────────────────────────────────────────────────

/** Codex entry/history: JSON.stringify(x, null, 2) — NO trailing newline. */
export function codexJsonBytes(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/** Proposal store: `${JSON.stringify(x, null, 2)}\n` — trailing newline. */
export function proposalJsonBytes(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Snapshot JSON files (truth/extractor/meta): no trailing newline. */
export function snapshotJsonBytes(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/** Chapter content-version sidecar: pretty JSON plus trailing LF. */
export function contentVersionJsonBytes(contentVersion: number): string {
  return `${JSON.stringify({ contentVersion }, null, 2)}\n`;
}

/** AUTO journal: pretty JSON + trailing newline (new domain; stable for tests). */
export function journalJsonBytes(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

// ── A) Codex before/after ──────────────────────────────────────────────

export interface CodexEntryTransition {
  /** Previous live entry, if any (written to history at prev.version). */
  readonly before?: CodexEntry | null;
  /** Next canonical entry after the mutation. */
  readonly after: CodexEntry;
}

/**
 * Plan codex canonical entry + optional previous-version history bytes.
 * Paths match CodexStore layout; JSON has no trailing newline.
 *
 * Create (no before): after.version must be 1.
 * Update (before set): same kind; after.version === before.version + 1.
 *
 * Same-id consecutive chains (e.g. v1→v2, v2→v3) are accepted: each
 * `before` becomes a unique history file, and only the **last** transition
 * for that id emits the canonical entry file (so mergeTransactionFileRecords
 * sees no exact-duplicate canonical). Different ids may interleave.
 * Fail-closed on discontinuous chains, duplicate before versions, forks/
 * rollbacks, id/kind mismatches, create not first for an id, and any
 * would-be duplicate canonical path in the planned output.
 *
 * Chain continuation requires **full** canonical equality of
 * `next.before` vs `previous.after` (id/kind/version/data/status/timestamps/
 * source/… via isDeepStrictEqual) — version+kind alone is not enough
 * (blocks v2A→v2B content swap at the same version).
 *
 * Does not mutate `transitions` or its entries.
 */
export function planCodexEntryFileRecords(
  transitions: readonly CodexEntryTransition[],
): BookTransactionPrepareFileInput[] {
  // Pass 1: parse + per-step validation; record last index per id.
  type ParsedStep = {
    readonly index: number;
    readonly id: string;
    readonly before: CodexEntry | null;
    readonly after: CodexEntry;
  };
  const steps: ParsedStep[] = [];
  const lastIndexById = new Map<string, number>();

  for (let i = 0; i < transitions.length; i++) {
    const t = transitions[i]!;
    const after = CodexEntrySchema.parse(t.after);
    let before: CodexEntry | null = null;
    if (t.before != null) {
      before = CodexEntrySchema.parse(t.before);
      if (before.id !== after.id) {
        throw new BookTransactionFilePlanError(
          "codex_id_mismatch",
          `planCodexEntryFileRecords[${i}]: before.id (${before.id}) !== after.id (${after.id})`,
        );
      }
      if (before.kind !== after.kind) {
        throw new BookTransactionFilePlanError(
          "codex_kind_mismatch",
          `planCodexEntryFileRecords[${i}]: kind must not change (${before.kind} → ${after.kind})`,
        );
      }
      if (after.version !== before.version + 1) {
        throw new BookTransactionFilePlanError(
          "codex_version_step",
          `planCodexEntryFileRecords[${i}]: after.version must be before.version+1 `
            + `(got ${before.version} → ${after.version})`,
        );
      }
    } else if (after.version !== 1) {
      throw new BookTransactionFilePlanError(
        "codex_create_version",
        `planCodexEntryFileRecords[${i}]: create requires after.version === 1 (got ${after.version})`,
      );
    }
    steps.push({ index: i, id: after.id, before, after });
    lastIndexById.set(after.id, i);
  }

  // Pass 2: same-id chain continuity (create-only-first, no gaps/forks/rollbacks).
  const chainTailById = new Map<string, CodexEntry>();
  const historyVersionsById = new Map<string, Set<number>>();

  for (const step of steps) {
    const prev = chainTailById.get(step.id);
    if (step.before == null) {
      // Create must be the first step for this id in the batch.
      if (prev !== undefined) {
        throw new BookTransactionFilePlanError(
          "codex_create_not_first",
          `planCodexEntryFileRecords[${step.index}]: create is not first for id ${step.id}`,
        );
      }
    } else {
      // Duplicate before.version first (fork from the same history slot).
      let versions = historyVersionsById.get(step.id);
      if (!versions) {
        versions = new Set();
        historyVersionsById.set(step.id, versions);
      }
      if (versions.has(step.before.version)) {
        throw new BookTransactionFilePlanError(
          "codex_duplicate_before_version",
          `planCodexEntryFileRecords[${step.index}]: duplicate before.version `
            + `${step.before.version} for id ${step.id}`,
        );
      }
      versions.add(step.before.version);

      if (prev !== undefined) {
        // Continuation: next.before must be the full previous after (not only
        // version/kind). Prevents same-version content forks (v2A vs v2B).
        if (!isDeepStrictEqual(step.before, prev)) {
          throw new BookTransactionFilePlanError(
            "codex_chain_discontinuous",
            `planCodexEntryFileRecords[${step.index}]: chain for ${step.id} discontinuous `
              + `(next before is not deep-equal to previous after; `
              + `prev after.version=${prev.version} kind=${prev.kind}, `
              + `next before.version=${step.before.version} kind=${step.before.kind})`,
          );
        }
      }
    }

    chainTailById.set(step.id, step.after);
  }

  // Pass 3: emit history for every before; canonical only on last step per id.
  const out: BookTransactionPrepareFileInput[] = [];
  const plannedPaths = new Set<string>();

  const pushUnique = (
    index: number,
    record: BookTransactionPrepareFileInput,
  ): void => {
    if (plannedPaths.has(record.path)) {
      throw new BookTransactionFilePlanError(
        "codex_duplicate_canonical",
        `planCodexEntryFileRecords[${index}]: duplicate planned path "${record.path}"`,
      );
    }
    plannedPaths.add(record.path);
    out.push(record);
  };

  for (const step of steps) {
    try {
      if (step.before != null) {
        pushUnique(step.index, {
          path: withSafePath(
            codexHistoryRelativePath(step.before.id, step.before.version),
          ),
          content: codexJsonBytes(step.before),
        });
      }
      if (lastIndexById.get(step.id) === step.index) {
        pushUnique(step.index, {
          path: withSafePath(codexEntryRelativePath(step.after.id)),
          content: codexJsonBytes(step.after),
        });
      }
    } catch (error) {
      // One-error-type contract: planner surfaces BookTransactionFilePlanError.
      if (error instanceof BookTransactionFilePlanError) throw error;
      if (error instanceof CodexIdError) {
        throw new BookTransactionFilePlanError(
          error.code === "malformed_unicode" ? "malformed_unicode" : error.code,
          `planCodexEntryFileRecords[${step.index}]: ${error.message}`,
          error,
        );
      }
      throw error;
    }
  }

  return out;
}

// ── B) Final proposal writes (caller already merged inbox) ─────────────

/**
 * Plan proposal file records for a final write set (post inbox plan).
 * Path/filename parity with CodexProposalStore.proposalFileName;
 * body uses trailing newline.
 */
export function planProposalFileRecords(
  proposals: readonly CodexChangeProposal[],
): BookTransactionPrepareFileInput[] {
  return proposals.map((raw, i) => {
    const proposal = CodexChangeProposalSchema.parse(raw);
    if (!proposal.id) {
      throw new BookTransactionFilePlanError(
        "proposal_missing_id",
        `planProposalFileRecords[${i}]: missing id`,
      );
    }
    return {
      path: withSafePath(codexProposalRelativePath(proposal.id)),
      content: proposalJsonBytes(proposal),
    };
  });
}

// ── C) AUTO journal ────────────────────────────────────────────────────

/**
 * Plan one AUTO journal file under `.swarm/codex-auto-journals/`.
 */
export function planCodexAutoJournalFileRecords(
  journal: CodexAutoJournalEntry,
): BookTransactionPrepareFileInput[] {
  const parsed = CodexAutoJournalEntrySchema.parse(journal);
  return [
    {
      path: withSafePath(codexAutoJournalRelativePath(parsed.id)),
      content: journalJsonBytes(parsed),
    },
  ];
}

/**
 * Plan tombstones for dropped chapter directories.
 *
 * Emits **both** padded (`.swarm/chapters/NNNN`) and legacy unpadded
 * (`.swarm/chapters/N`) directory paths per chapter so either layout is
 * removed. When padded and unpadded normalize to the same path (impossible
 * for pad-4 vs bare digits except pathological cases), only one record is
 * kept. Output is sorted by path (UTF-16 order), unique exact paths.
 *
 * Fail-closed on non-positive / non-integer / duplicate chapters.
 * Does not mutate `chapters`.
 */
export function planDroppedChapterTombstoneRecords(
  chapters: readonly number[],
): BookTransactionPrepareFileInput[] {
  const seenChapters = new Set<number>();
  const normalized: number[] = [];
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    if (typeof ch !== "number" || !Number.isSafeInteger(ch) || ch <= 0) {
      throw new BookTransactionFilePlanError(
        "invalid_dropped_chapter",
        `planDroppedChapterTombstoneRecords[${i}]: chapter must be a positive safe integer, got ${String(ch)}`,
      );
    }
    if (seenChapters.has(ch)) {
      throw new BookTransactionFilePlanError(
        "duplicate_dropped_chapter",
        `planDroppedChapterTombstoneRecords[${i}]: duplicate chapter ${ch}`,
      );
    }
    seenChapters.add(ch);
    normalized.push(ch);
  }
  normalized.sort((a, b) => a - b);

  const seenPaths = new Set<string>();
  const out: BookTransactionPrepareFileInput[] = [];
  for (const chapter of normalized) {
    const padded = withSafePath(chapterDirRelative(chapter));
    const legacy = withSafePath(`.swarm/chapters/${String(chapter)}`);
    for (const path of [padded, legacy]) {
      if (seenPaths.has(path)) continue;
      seenPaths.add(path);
      out.push({
        path,
        tombstone: true as const,
        tombstoneKind: "directory" as const,
      });
    }
  }
  out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return out;
}

/**
 * Plan tombstones for AUTO journal files under `.swarm/codex-auto-journals/`.
 *
 * Deterministic: unique non-empty well-formed ids, sorted by UTF-16 code unit
 * order (locale-independent). Fail-closed on empty/non-string/duplicate/
 * unpaired-surrogate ids. Does not mutate `journalIds`.
 */
export function planCodexAutoJournalTombstoneRecords(
  journalIds: readonly string[],
): BookTransactionPrepareFileInput[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (let i = 0; i < journalIds.length; i++) {
    const id = journalIds[i];
    if (typeof id !== "string" || id.length === 0) {
      throw new BookTransactionFilePlanError(
        "invalid_journal_id",
        `planCodexAutoJournalTombstoneRecords[${i}]: journal id must be a non-empty string`,
      );
    }
    try {
      assertNoUnpairedSurrogatesInLogicalId(id, `journalIds[${i}]`);
    } catch (error) {
      if (error instanceof CodexIdError) {
        throw new BookTransactionFilePlanError(
          error.code,
          `planCodexAutoJournalTombstoneRecords[${i}]: ${error.message}`,
        );
      }
      throw error;
    }
    if (seen.has(id)) {
      throw new BookTransactionFilePlanError(
        "duplicate_journal_id",
        `planCodexAutoJournalTombstoneRecords[${i}]: duplicate journal id ${id}`,
      );
    }
    seen.add(id);
    normalized.push(id);
  }
  normalized.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return normalized.map((id) => ({
    path: withSafePath(codexAutoJournalRelativePath(id)),
    tombstone: true as const,
    tombstoneKind: "file" as const,
  }));
}

// ── D) Chapter snapshot + content-version seam ─────────────────────────

export interface ChapterContentVersionFilePlan {
  readonly ref: {
    readonly chapterNumber: number;
    readonly contentVersion: number;
  };
  readonly files: BookTransactionPrepareFileInput[];
}

function selectedChapterDir(
  chapter: number,
  rawDir: unknown,
  context: string,
): string {
  if (typeof rawDir !== "string") {
    throw new BookTransactionFilePlanError(
      "invalid_chapter_dir_basis",
      `${context}: chapterDir must be a string`,
    );
  }
  const paddedDir = chapterDirRelative(chapter);
  const legacyDir = `.swarm/chapters/${String(chapter)}`;
  const dir = assertStagingRelativePath(rawDir);
  if (dir !== paddedDir && dir !== legacyDir) {
    throw new BookTransactionFilePlanError(
      "chapter_dir_basis_mismatch",
      `${context}: chapterDir "${dir}" does not match chapter ${chapter}`,
    );
  }
  return dir;
}

/**
 * Pure parity planner for ChapterContentVersionStore.commitVersion().
 * The read-only basis comes from ChapterContentVersionStore.inspect().
 */
export function planChapterContentVersionFileRecords(
  snapshot: Pick<ChapterSnapshot, "chapter" | "text">,
  basis: Readonly<ChapterContentVersionBasis>,
): ChapterContentVersionFilePlan {
  if (!Number.isSafeInteger(snapshot.chapter) || snapshot.chapter < 0) {
    throw new BookTransactionFilePlanError(
      "invalid_chapter",
      `planChapterContentVersionFileRecords: invalid chapter ${String(snapshot.chapter)}`,
    );
  }
  if (typeof snapshot.text !== "string") {
    throw new BookTransactionFilePlanError(
      "invalid_chapter_text",
      "planChapterContentVersionFileRecords: snapshot.text must be a string",
    );
  }
  if (basis.chapter !== snapshot.chapter) {
    throw new BookTransactionFilePlanError(
      "chapter_basis_mismatch",
      `planChapterContentVersionFileRecords: basis chapter ${String(basis.chapter)} `
        + `does not match snapshot chapter ${String(snapshot.chapter)}`,
    );
  }
  if (
    basis.currentVersion !== null
    && (!Number.isSafeInteger(basis.currentVersion) || basis.currentVersion <= 0)
  ) {
    throw new BookTransactionFilePlanError(
      "invalid_content_version_basis",
      `planChapterContentVersionFileRecords: currentVersion must be a positive safe integer or null`,
    );
  }
  if (basis.currentText !== null && typeof basis.currentText !== "string") {
    throw new BookTransactionFilePlanError(
      "invalid_chapter_text_basis",
      "planChapterContentVersionFileRecords: basis.currentText must be a string or null",
    );
  }
  if (basis.currentText === null && basis.currentVersion !== null) {
    throw new BookTransactionFilePlanError(
      "corrupt_content_version_basis",
      "planChapterContentVersionFileRecords: currentVersion requires currentText",
    );
  }
  const dir = selectedChapterDir(
    snapshot.chapter,
    basis.chapterDir,
    "planChapterContentVersionFileRecords",
  );

  const textRecord = (): BookTransactionPrepareFileInput => ({
    path: withSafePath(`${dir}/text.md`),
    content: snapshot.text,
  });
  const versionRecord = (contentVersion: number): BookTransactionPrepareFileInput => ({
    path: withSafePath(`${dir}/content-version.json`),
    content: contentVersionJsonBytes(contentVersion),
  });
  const ref = (contentVersion: number): ChapterContentVersionFilePlan["ref"] => ({
    chapterNumber: snapshot.chapter,
    contentVersion,
  });

  if (basis.currentText === null) {
    return { ref: ref(1), files: [textRecord(), versionRecord(1)] };
  }

  if (basis.currentVersion !== null) {
    if (basis.currentText === snapshot.text) {
      return { ref: ref(basis.currentVersion), files: [] };
    }
    if (basis.currentVersion >= Number.MAX_SAFE_INTEGER) {
      throw new BookTransactionFilePlanError(
        "content_version_overflow",
        "planChapterContentVersionFileRecords: currentVersion cannot be incremented safely",
      );
    }
    const nextVersion = basis.currentVersion + 1;
    return {
      ref: ref(nextVersion),
      files: [
        {
          path: withSafePath(`${dir}/.history/${basis.currentVersion}/text.md`),
          content: basis.currentText,
        },
        textRecord(),
        versionRecord(nextVersion),
      ],
    };
  }

  if (basis.currentText === snapshot.text) {
    return { ref: ref(1), files: [versionRecord(1)] };
  }
  return {
    ref: ref(2),
    files: [
      {
        path: withSafePath(`${dir}/.history/1/text.md`),
        content: basis.currentText,
      },
      textRecord(),
      versionRecord(2),
    ],
  };
}

function isPlainStringRecord(value: unknown): value is Readonly<Record<string, string>> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (prototype !== Object.prototype && prototype !== null) {
    return false;
  }
  return Object.values(value).every((entry) => typeof entry === "string");
}

function validateChapterSnapshot(snapshot: ChapterSnapshot) {
  if (!Number.isSafeInteger(snapshot.chapter) || snapshot.chapter < 0) {
    throw new BookTransactionFilePlanError(
      "invalid_chapter",
      `planChapterSnapshotFileRecords: invalid chapter ${String(snapshot.chapter)}`,
    );
  }
  if (typeof snapshot.text !== "string") {
    throw new BookTransactionFilePlanError(
      "invalid_chapter_text",
      "planChapterSnapshotFileRecords: text must be a string",
    );
  }
  if (snapshot.title !== undefined && typeof snapshot.title !== "string") {
    throw new BookTransactionFilePlanError(
      "invalid_meta",
      "planChapterSnapshotFileRecords: title must be a string when present",
    );
  }
  const truthParsed = RuntimeStateSchema.safeParse(snapshot.truth);
  if (!truthParsed.success) {
    throw new BookTransactionFilePlanError(
      "invalid_truth",
      `planChapterSnapshotFileRecords: truth failed RuntimeStateSchema: ${truthParsed.error.message}`,
    );
  }
  if (typeof snapshot.committedAt !== "string" || snapshot.committedAt.length === 0) {
    throw new BookTransactionFilePlanError(
      "invalid_meta",
      "planChapterSnapshotFileRecords: committedAt required",
    );
  }
  if (!isPlainStringRecord(snapshot.promptVersions)) {
    throw new BookTransactionFilePlanError(
      "invalid_meta",
      "planChapterSnapshotFileRecords: promptVersions must be a string record",
    );
  }
  if (!Array.isArray(snapshot.traces)) {
    throw new BookTransactionFilePlanError(
      "invalid_traces",
      "planChapterSnapshotFileRecords: traces must be an array",
    );
  }
  for (let i = 0; i < snapshot.traces.length; i++) {
    const trace = LlmCallEventSchema.safeParse(snapshot.traces[i]);
    if (!trace.success) {
      throw new BookTransactionFilePlanError(
        "invalid_traces",
        `planChapterSnapshotFileRecords: traces[${i}] failed LlmCallEventSchema: ${trace.error.message}`,
      );
    }
  }
  const title =
    snapshot.title !== undefined && snapshot.title.trim().length > 0
      ? snapshot.title.trim()
      : undefined;
  const trace = snapshot.traces.map((event) => JSON.stringify(event)).join("\n");
  return {
    truth: truthParsed.data,
    title,
    traceBody: trace.length > 0 ? `${trace}\n` : "",
  };
}

/** Plan the four non-text snapshot artifacts in a caller-selected chapter dir. */
export function planChapterSnapshotAuxiliaryFileRecords(
  snapshot: ChapterSnapshot,
  chapterDir?: string,
): BookTransactionPrepareFileInput[] {
  const validated = validateChapterSnapshot(snapshot);
  const dir = selectedChapterDir(
    snapshot.chapter,
    chapterDir ?? chapterDirRelative(snapshot.chapter),
    "planChapterSnapshotAuxiliaryFileRecords",
  );
  const meta = {
    chapter: snapshot.chapter,
    ...(validated.title !== undefined ? { title: validated.title } : {}),
    committedAt: snapshot.committedAt,
    promptVersions: snapshot.promptVersions,
  };

  return [
    {
      path: withSafePath(`${dir}/truth.json`),
      content: snapshotJsonBytes(validated.truth),
    },
    {
      path: withSafePath(`${dir}/extractor.json`),
      content: snapshotJsonBytes(snapshot.candidates ?? null),
    },
    { path: withSafePath(`${dir}/llm-trace.jsonl`), content: validated.traceBody },
    {
      path: withSafePath(`${dir}/meta.json`),
      content: snapshotJsonBytes(meta),
    },
  ];
}

/**
 * Plan FileSystemSnapshotStore.commit five-file set for one chapter.
 * Serialization matches fs-snapshot-store.ts commit() exactly
 * (no chapterSeam branch — plain text.md write).
 *
 * Validates truth via RuntimeStateSchema (and each trace via LlmCallEventSchema)
 * before emitting any records — illegal inputs yield zero records + throw.
 */
/**
 * Plan the single `truth.json` record for a chapter whose snapshot already
 * exists on disk.
 *
 * Used by the rule-writeback UoW, where the ONLY thing changing about the
 * chapter is runtime lifecycle inside truth. Re-emitting the full auxiliary set
 * would re-serialize `candidates` and the trace body that were just read back
 * out of the store — bytes this caller never computed and has no business
 * rewriting. `chapterDir` is passed through so legacy/padded directory layouts
 * are preserved.
 */
export function planChapterTruthFileRecord(args: {
  readonly chapter: number;
  readonly truth: unknown;
  readonly chapterDir?: string;
}): BookTransactionPrepareFileInput[] {
  if (!Number.isSafeInteger(args.chapter) || args.chapter < 0) {
    throw new BookTransactionFilePlanError(
      "invalid_chapter",
      `planChapterTruthFileRecord: invalid chapter ${String(args.chapter)}`,
    );
  }
  const truthParsed = RuntimeStateSchema.safeParse(args.truth);
  if (!truthParsed.success) {
    throw new BookTransactionFilePlanError(
      "invalid_truth",
      `planChapterTruthFileRecord: truth failed RuntimeStateSchema: ${truthParsed.error.message}`,
    );
  }
  const dir = selectedChapterDir(
    args.chapter,
    args.chapterDir ?? chapterDirRelative(args.chapter),
    "planChapterTruthFileRecord",
  );
  return [
    {
      path: withSafePath(`${dir}/truth.json`),
      content: snapshotJsonBytes(truthParsed.data),
    },
  ];
}

export function planChapterSnapshotFileRecords(
  snapshot: ChapterSnapshot,
): BookTransactionPrepareFileInput[] {
  const auxiliary = planChapterSnapshotAuxiliaryFileRecords(snapshot);
  const dir = chapterDirRelative(snapshot.chapter);
  return [
    { path: withSafePath(`${dir}/text.md`), content: snapshot.text },
    ...auxiliary,
  ];
}

// ── E) Merge with portable/path/tombstone fail-closed ──────────────────

/**
 * Merge multiple plan groups into one prepare file list.
 * Fail-closed on:
 * - invalid / non-relative / illegal / overlong path segments
 * - **any** exact path duplicate (even identical bytes or dual tombstone)
 * - portable (NFC+case-fold+ß) path collisions between distinct paths
 *
 * On failure throws without mutating caller arrays (pure; builds new list).
 */
export function mergeTransactionFileRecords(
  groups: ReadonlyArray<ReadonlyArray<BookTransactionPrepareFileInput>>,
): BookTransactionPrepareFileInput[] {
  type Slot = {
    readonly path: string;
    readonly input: BookTransactionPrepareFileInput;
  };
  const byExact = new Map<string, Slot>();
  const byPortable = new Map<string, string>(); // portable key → first exact path

  for (const group of groups) {
    for (const raw of group) {
      const path = assertStagingRelativePath(raw.path);
      const input: BookTransactionPrepareFileInput =
        "tombstone" in raw && raw.tombstone === true
          ? {
              path,
              tombstone: true as const,
              ...((raw as { tombstoneKind?: "file" | "directory" }).tombstoneKind
                !== undefined
                ? {
                    tombstoneKind: (raw as {
                      tombstoneKind: "file" | "directory";
                    }).tombstoneKind,
                  }
                : {}),
            }
          : {
              path,
              content: (raw as { content: string | Uint8Array }).content,
            };

      if (byExact.has(path)) {
        throw new BookTransactionFilePlanError(
          "exact_duplicate",
          `mergeTransactionFileRecords: exact duplicate path "${path}" (no coalesce)`,
        );
      }

      const pKey = portablePathKey(path);
      const portableHit = byPortable.get(pKey);
      if (portableHit !== undefined && portableHit !== path) {
        throw new BookTransactionFilePlanError(
          "portable_collision",
          `mergeTransactionFileRecords: portable path collision "${portableHit}" vs "${path}"`,
        );
      }

      byExact.set(path, { path, input });
      byPortable.set(pKey, path);
    }
  }

  return [...byExact.values()].map((s) => s.input);
}
