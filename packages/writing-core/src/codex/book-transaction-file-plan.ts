/**
 * Pure file-record planners for BookTransactionManifestStore UoW (P9 Slice 1).
 *
 * Zero IO / zero store mutation. Outputs book-root-relative
 * BookTransactionPrepareFileInput[] with bytes matching current store
 * serialization parity (JSON newline rules, path shapes, filename helpers).
 */
import { createHash } from "node:crypto";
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
import { codexEntryFilename } from "./codex-id.js";
import type { BookTransactionPrepareFileInput } from "./book-transaction-manifest-store.js";
import {
  normalizeBookRelativeTargetPath,
  portablePathKey,
} from "./book-transaction-manifest-store.js";
import type { ChapterSnapshot } from "../snapshot/snapshot-store.js";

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
  constructor(code: string, message: string) {
    super(message);
    this.name = "BookTransactionFilePlanError";
    this.code = code;
  }
}

/**
 * Must match CodexProposalStore private `proposalFileName` algorithm exactly.
 */
export function proposalFileName(id: string): string {
  const safe =
    id.replace(WIN_RESERVED, "-").replace(/[. ]+$/g, "-").slice(0, 120)
    || "proposal";
  const hash = createHash("sha1").update(id).digest("hex").slice(0, 12);
  return `${safe}-${hash}.json`;
}

/**
 * Windows-safe stable filename for AUTO journal ids under
 * `.swarm/codex-auto-journals/`.
 */
export function codexAutoJournalFileName(journalId: string): string {
  const safe =
    journalId.replace(WIN_RESERVED, "-").replace(/[. ]+$/g, "-").slice(0, 120)
    || "journal";
  const hash = createHash("sha1").update(journalId).digest("hex").slice(0, 12);
  return `${safe}-${hash}.json`;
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
  if (!Number.isInteger(chapter) || chapter < 0) {
    throw new Error(
      `book-transaction-file-plan: chapter must be non-negative integer, got ${String(chapter)}`,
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
 */
export function planCodexEntryFileRecords(
  transitions: readonly CodexEntryTransition[],
): BookTransactionPrepareFileInput[] {
  const out: BookTransactionPrepareFileInput[] = [];
  for (let i = 0; i < transitions.length; i++) {
    const t = transitions[i]!;
    const after = CodexEntrySchema.parse(t.after);
    if (t.before != null) {
      const before = CodexEntrySchema.parse(t.before);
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
      out.push({
        path: withSafePath(codexHistoryRelativePath(before.id, before.version)),
        content: codexJsonBytes(before),
      });
    } else if (after.version !== 1) {
      throw new BookTransactionFilePlanError(
        "codex_create_version",
        `planCodexEntryFileRecords[${i}]: create requires after.version === 1 (got ${after.version})`,
      );
    }
    out.push({
      path: withSafePath(codexEntryRelativePath(after.id)),
      content: codexJsonBytes(after),
    });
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

// ── D) Chapter snapshot (five files) ───────────────────────────────────

/**
 * Plan FileSystemSnapshotStore.commit five-file set for one chapter.
 * Serialization matches fs-snapshot-store.ts commit() exactly
 * (no chapterSeam branch — plain text.md write).
 *
 * Validates truth via RuntimeStateSchema (and each trace via LlmCallEventSchema)
 * before emitting any records — illegal inputs yield zero records + throw.
 */
export function planChapterSnapshotFileRecords(
  snapshot: ChapterSnapshot,
): BookTransactionPrepareFileInput[] {
  if (!Number.isInteger(snapshot.chapter) || snapshot.chapter < 0) {
    throw new BookTransactionFilePlanError(
      "invalid_chapter",
      `planChapterSnapshotFileRecords: invalid chapter ${String(snapshot.chapter)}`,
    );
  }
  // Fail closed before any records are built.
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
  if (
    snapshot.promptVersions === null
    || typeof snapshot.promptVersions !== "object"
    || Array.isArray(snapshot.promptVersions)
  ) {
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
    const t = LlmCallEventSchema.safeParse(snapshot.traces[i]);
    if (!t.success) {
      throw new BookTransactionFilePlanError(
        "invalid_traces",
        `planChapterSnapshotFileRecords: traces[${i}] failed LlmCallEventSchema: ${t.error.message}`,
      );
    }
  }

  const dir = chapterDirRelative(snapshot.chapter);
  const title =
    snapshot.title !== undefined && snapshot.title.trim().length > 0
      ? snapshot.title.trim()
      : undefined;
  const meta = {
    chapter: snapshot.chapter,
    ...(title !== undefined ? { title } : {}),
    committedAt: snapshot.committedAt,
    promptVersions: snapshot.promptVersions,
  };
  const trace = snapshot.traces.map((e) => JSON.stringify(e)).join("\n");
  const traceBody = trace.length > 0 ? `${trace}\n` : "";

  return [
    { path: withSafePath(`${dir}/text.md`), content: snapshot.text },
    {
      path: withSafePath(`${dir}/truth.json`),
      content: snapshotJsonBytes(truthParsed.data),
    },
    {
      path: withSafePath(`${dir}/extractor.json`),
      content: snapshotJsonBytes(snapshot.candidates ?? null),
    },
    { path: withSafePath(`${dir}/llm-trace.jsonl`), content: traceBody },
    {
      path: withSafePath(`${dir}/meta.json`),
      content: snapshotJsonBytes(meta),
    },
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
          ? { path, tombstone: true }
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
