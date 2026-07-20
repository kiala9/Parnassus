import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CodexAutoJournalEntrySchema,
  CodexChangeProposalSchema,
  CodexEntrySchema,
  emptyRuntimeState,
  type CodexChangeProposal,
  type CodexEntry,
  type RuntimeState,
} from "@muses/writing-contracts";
import { buildCodexAutoJournal } from "./codex-auto-journal.js";
import { BookTransactionCoordinator } from "./book-transaction-coordinator.js";
import { BookTransactionManifestStore } from "./book-transaction-manifest-store.js";
import { CodexIdError, codexEntryFilename } from "./codex-id.js";
import {
  BookTransactionFilePlanError,
  chapterDirRelative,
  codexAutoJournalFileName,
  codexAutoJournalRelativePath,
  codexEntryRelativePath,
  codexHistoryRelativePath,
  codexJsonBytes,
  codexProposalRelativePath,
  contentVersionJsonBytes,
  journalJsonBytes,
  MAX_PATH_SEGMENT_UTF8_BYTES,
  mergeTransactionFileRecords,
  planChapterContentVersionFileRecords,
  planChapterSnapshotAuxiliaryFileRecords,
  planChapterSnapshotFileRecords,
  planCodexAutoJournalFileRecords,
  planCodexAutoJournalTombstoneRecords,
  planCodexEntryFileRecords,
  planDroppedChapterTombstoneRecords,
  planProposalFileRecords,
  proposalFileName,
  proposalJsonBytes,
  snapshotJsonBytes,
} from "./book-transaction-file-plan.js";
import type { ChapterContentVersionBasis } from "../snapshot/chapter-content-version-store.js";
import type { ChapterSnapshot } from "../snapshot/snapshot-store.js";
import type { LlmCallEvent } from "@muses/writing-contracts";

const TS = "2026-01-01T00:00:00.000Z";

function character(id: string, version: number, location: string): CodexEntry {
  return CodexEntrySchema.parse({
    id,
    kind: "character",
    name: "林秋",
    version,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    sourceChapter: 0,
    legacyKeys: [],
    createdAt: TS,
    updatedAt: TS,
    data: {
      role: "protagonist",
      knownInfo: [],
      unknownInfo: [],
      behavioralConstraints: [],
      currentLocation: location,
      currentState: "正常",
    },
  });
}

function minimalProposal(id: string, bookId = "book:1"): CodexChangeProposal {
  return CodexChangeProposalSchema.parse({
    id,
    bookId,
    status: "pending",
    createdAt: TS,
    intents: [
      {
        action: "create",
        expectedVersion: null,
        entry: {
          kind: "glossary",
          name: "g",
          data: { fields: {} },
        },
        evidence: { note: "tx" },
        sourceChapter: 0,
      },
    ],
    fieldDeltas: [],
    generatedBy: { agent: "reconciler" },
  });
}

function contentBasis(
  chapter: number,
  currentText: string | null,
  currentVersion: number | null,
  chapterDir = chapterDirRelative(chapter),
): ChapterContentVersionBasis {
  return { chapter, chapterDir, currentText, currentVersion };
}

function minimalSnapshot(chapter: number, text: string): ChapterSnapshot {
  return {
    chapter,
    text,
    truth: { ...emptyRuntimeState(), worldClock: { currentChapter: chapter } },
    candidates: null,
    traces: [],
    committedAt: TS,
    promptVersions: {},
  };
}

/** Mirror of CodexProposalStore.proposalFileName — lock algorithm parity. */
function storeProposalFileName(id: string): string {
  const WIN_RESERVED = /[<>:"/\\|?*\x00-\x1f]/g;
  const safe =
    id.replace(WIN_RESERVED, "-").replace(/[. ]+$/g, "-").slice(0, 120)
    || "proposal";
  const hash = createHash("sha1").update(id).digest("hex").slice(0, 12);
  return `${safe}-${hash}.json`;
}

describe("book-transaction-file-plan (pure, zero IO)", () => {
  it("is pure: plan module has no node:fs import; plans run without tmp dirs", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const planSrc = readFileSync(
      join(here, "book-transaction-file-plan.ts"),
      "utf8",
    );
    expect(planSrc).not.toMatch(/from ["']node:fs["']/);
    expect(planSrc).not.toMatch(/require\(["']fs["']\)/);
    // All fixtures planned in-memory only (no mkdtemp / bookRoot).
    const after = character("codex:character:a", 1, "京城");
    const files = planCodexEntryFileRecords([{ after }]);
    expect(files[0]!.path.startsWith(".swarm/")).toBe(true);
    expect(planProposalFileRecords([minimalProposal("prop:pure")])).toHaveLength(
      1,
    );
  });

  describe("A) codex entry + history", () => {
    it("planCodexEntryFileRecords wraps CodexIdError as BookTransactionFilePlanError", () => {
      const badId = "codex:glossary:x\uD800";
      let err: unknown;
      try {
        planCodexEntryFileRecords([
          {
            before: null,
            after: {
              id: badId,
              kind: "glossary",
              name: "g",
              version: 1,
              aliases: [],
              tags: [],
              status: "active",
              links: [],
              source: "manual",
              sourceChapter: 0,
              legacyKeys: [],
              createdAt: TS,
              updatedAt: TS,
              data: { fields: {} },
            },
          },
        ]);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(BookTransactionFilePlanError);
      expect(err).not.toBeInstanceOf(CodexIdError);
      const planErr = err as BookTransactionFilePlanError;
      expect(planErr.code).toBe("malformed_unicode");
      expect(planErr.cause).toBeInstanceOf(CodexIdError);
      // Zero records produced (throw before return).
      expect(planErr.message).toMatch(/planCodexEntryFileRecords/);
    });

    it("proposal/journal filename boundary keeps no unpaired surrogate (parity)", () => {
      const boundary = "a".repeat(119) + "🌙";
      const p = proposalFileName(boundary);
      const j = codexAutoJournalFileName(boundary);
      expect(p).toMatch(/\.json$/);
      expect(j).toMatch(/\.json$/);
      // Stem before hash must not contain lone high surrogate.
      expect(p.slice(0, p.lastIndexOf("-"))).not.toMatch(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/,
      );
      expect(j.slice(0, j.lastIndexOf("-"))).not.toMatch(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/,
      );
    });

    it("plans entry path/filename parity and schema-roundtrippable JSON (no trailing NL)", () => {
      const after = character("codex:character:cn-林秋", 1, "京城");
      const files = planCodexEntryFileRecords([{ after }]);
      expect(files).toHaveLength(1);
      expect(files[0]!.path).toBe(codexEntryRelativePath(after.id));
      expect(files[0]!.path).toBe(
        `.swarm/codex/${codexEntryFilename(after.id)}`,
      );
      expect(files[0]!.path).toMatch(/\.swarm\/codex\//);
      // Chinese id survives sanitization + hash suffix
      expect(codexEntryFilename(after.id)).toMatch(/\.json$/);

      const content = (files[0] as { content: string }).content;
      expect(content.endsWith("\n")).toBe(false);
      expect(content).toBe(codexJsonBytes(after));
      const parsed = CodexEntrySchema.parse(JSON.parse(content));
      expect(parsed.id).toBe(after.id);
      expect(parsed.version).toBe(1);
    });

    it("writes history at previous version path when before is present", () => {
      const before = character("codex:character:h", 3, "旧");
      const after = character("codex:character:h", 4, "新");
      const files = planCodexEntryFileRecords([{ before, after }]);
      expect(files).toHaveLength(2);
      expect(files[0]!.path).toBe(codexHistoryRelativePath(before.id, 3));
      expect(files[0]!.path).toBe(
        `.swarm/codex/.history/${codexEntryFilename(before.id).replace(/\.json$/, "")}/3.json`,
      );
      expect(files[1]!.path).toBe(codexEntryRelativePath(after.id));
      const hist = CodexEntrySchema.parse(
        JSON.parse((files[0] as { content: string }).content),
      );
      expect(hist.version).toBe(3);
      const live = CodexEntrySchema.parse(
        JSON.parse((files[1] as { content: string }).content),
      );
      expect(live.version).toBe(4);
    });

    it("create requires version=1; update requires kind stable and version+1", () => {
      expect(() =>
        planCodexEntryFileRecords([
          { after: character("codex:character:bad", 2, "x") },
        ]),
      ).toThrow(/create requires after\.version === 1/i);

      const before = character("codex:character:u", 1, "a");
      expect(() =>
        planCodexEntryFileRecords([
          {
            before,
            after: character("codex:character:u", 3, "b"), // skips 2
          },
        ]),
      ).toThrow(/before\.version\+1/i);

      const wrongKind = CodexEntrySchema.parse({
        ...character("codex:character:u", 2, "b"),
        kind: "glossary",
        data: { fields: {} },
      });
      expect(() =>
        planCodexEntryFileRecords([{ before, after: wrongKind }]),
      ).toThrow(/kind must not change/i);
    });

    it("fail-closed on 300-char ASCII codex id path segment before staging", () => {
      const longId = `codex:character:${"a".repeat(300)}`;
      const after = character(longId, 1, "x");
      // Filename segment = sanitized id + hash suffix exceeds 255 UTF-8 bytes.
      expect(Buffer.byteLength(codexEntryFilename(longId), "utf8")).toBeGreaterThan(
        MAX_PATH_SEGMENT_UTF8_BYTES,
      );
      expect(() => planCodexEntryFileRecords([{ after }])).toThrow(
        /path segment exceeds|path_segment_too_long/i,
      );
    });

    it("accepts same-id consecutive transition chains with unique histories and one final canonical", () => {
      const v1 = character("codex:character:chain", 1, "一");
      const v2 = character("codex:character:chain", 2, "二");
      const v3 = character("codex:character:chain", 3, "三");
      const transitions = [
        { before: v1, after: v2 },
        { before: v2, after: v3 },
      ] as const;
      const snap = structuredClone(transitions);

      const files = planCodexEntryFileRecords(transitions);

      expect(transitions).toEqual(snap);
      expect(files.map((f) => f.path)).toEqual([
        codexHistoryRelativePath(v1.id, 1),
        codexHistoryRelativePath(v2.id, 2),
        codexEntryRelativePath(v3.id),
      ]);
      expect(
        CodexEntrySchema.parse(JSON.parse((files[0] as { content: string }).content)).version,
      ).toBe(1);
      expect(
        CodexEntrySchema.parse(JSON.parse((files[1] as { content: string }).content)).version,
      ).toBe(2);
      expect(
        CodexEntrySchema.parse(JSON.parse((files[2] as { content: string }).content)).version,
      ).toBe(3);
      // Single-transition byte/order contract still holds for a lone update.
      const single = planCodexEntryFileRecords([{ before: v1, after: v2 }]);
      expect(single.map((f) => f.path)).toEqual([
        codexHistoryRelativePath(v1.id, 1),
        codexEntryRelativePath(v2.id),
      ]);
      expect((single[0] as { content: string }).content).toBe(codexJsonBytes(v1));
      expect((single[1] as { content: string }).content).toBe(codexJsonBytes(v2));
      // Chain output merges without exact-duplicate paths.
      expect(() => mergeTransactionFileRecords([files])).not.toThrow();
    });

    it("allows interleaved different ids; each id still one final canonical", () => {
      const a1 = character("codex:character:a-chain", 1, "a1");
      const a2 = character("codex:character:a-chain", 2, "a2");
      const a3 = character("codex:character:a-chain", 3, "a3");
      const b1 = character("codex:character:b-chain", 1, "b1");
      const files = planCodexEntryFileRecords([
        { before: a1, after: a2 },
        { after: b1 },
        { before: a2, after: a3 },
      ]);
      expect(files.map((f) => f.path)).toEqual([
        codexHistoryRelativePath(a1.id, 1),
        codexEntryRelativePath(b1.id),
        codexHistoryRelativePath(a2.id, 2),
        codexEntryRelativePath(a3.id),
      ]);
      expect(() => mergeTransactionFileRecords([files])).not.toThrow();
    });

    it("create-then-update chain emits history for create result only once as history on step 2", () => {
      const v1 = character("codex:character:create-chain", 1, "new");
      const v2 = character("codex:character:create-chain", 2, "upd");
      const files = planCodexEntryFileRecords([
        { after: v1 },
        { before: v1, after: v2 },
      ]);
      expect(files.map((f) => f.path)).toEqual([
        codexHistoryRelativePath(v1.id, 1),
        codexEntryRelativePath(v2.id),
      ]);
      expect((files[1] as { content: string }).content).toBe(codexJsonBytes(v2));
    });

    it("fail-closed on discontinuous chain, duplicate before version, fork/rollback, create not first", () => {
      const v1 = character("codex:character:bad-chain", 1, "a");
      const v2 = character("codex:character:bad-chain", 2, "b");
      const v3 = character("codex:character:bad-chain", 3, "c");
      const v4 = character("codex:character:bad-chain", 4, "d");

      // Gap: after v2 then before v3+1 without v2→v3 link (before is v3, prev after is v2 — wait continuous)
      // Discontinuous: v1→v2 then v3→v4 (before.version 3 !== prev after 2)
      expect(() =>
        planCodexEntryFileRecords([
          { before: v1, after: v2 },
          { before: v3, after: v4 },
        ]),
      ).toThrowError(
        expect.objectContaining({
          code: "codex_chain_discontinuous",
        }),
      );

      // Duplicate before.version (fork from same version)
      const v2alt = character("codex:character:bad-chain", 2, "b-alt");
      expect(() =>
        planCodexEntryFileRecords([
          { before: v1, after: v2 },
          { before: v1, after: v2alt },
        ]),
      ).toThrowError(
        expect.objectContaining({
          code: "codex_duplicate_before_version",
        }),
      );

      // Rollback: v1→v2 then pretends before is v1 again after already advanced
      // (same as duplicate before). Explicit lower version:
      expect(() =>
        planCodexEntryFileRecords([
          { before: v2, after: v3 },
          { before: v1, after: v2 },
        ]),
      ).toThrowError(
        expect.objectContaining({
          code: "codex_chain_discontinuous",
        }),
      );

      // Create not first for id
      expect(() =>
        planCodexEntryFileRecords([
          { before: v1, after: v2 },
          { after: character("codex:character:bad-chain", 1, "again") },
        ]),
      ).toThrowError(
        expect.objectContaining({
          code: "codex_create_not_first",
        }),
      );
    });

    it("fail-closed on id/kind mismatch still holds inside multi-step batch", () => {
      const a1 = character("codex:character:m1", 1, "a");
      const a2 = character("codex:character:m1", 2, "b");
      const other = character("codex:character:m2", 2, "x");
      expect(() =>
        planCodexEntryFileRecords([
          { before: a1, after: a2 },
          { before: a1, after: other },
        ]),
      ).toThrow(/before\.id|codex_id_mismatch/i);

      const wrongKind = CodexEntrySchema.parse({
        ...character("codex:character:m1", 2, "b"),
        kind: "glossary",
        data: { fields: {} },
      });
      expect(() =>
        planCodexEntryFileRecords([{ before: a1, after: wrongKind }]),
      ).toThrowError(expect.objectContaining({ code: "codex_kind_mismatch" }));
    });

    it("fail-closed when same-version before is not deep-equal to previous after (v2A vs v2B data fork)", () => {
      const id = "codex:character:v2-fork";
      const v1 = character(id, 1, "base");
      const v2A = character(id, 2, "A-city");
      const v2B = character(id, 2, "B-city"); // same id/version/kind, different data
      const v3 = character(id, 3, "C-city");

      // Each transition is valid in isolation (version+1, kind stable).
      expect(() => planCodexEntryFileRecords([{ before: v1, after: v2A }])).not.toThrow();
      expect(() => planCodexEntryFileRecords([{ before: v2B, after: v3 }])).not.toThrow();

      // Chain seam: next.before must deep-equal previous.after — v2B ≠ v2A.
      expect(() =>
        planCodexEntryFileRecords([
          { before: v1, after: v2A },
          { before: v2B, after: v3 },
        ]),
      ).toThrowError(
        expect.objectContaining({
          code: "codex_chain_discontinuous",
          message: expect.stringMatching(/deep-equal|discontinuous/i),
        }),
      );
    });

    it("fail-closed on cross-step kind seam: each step self-valid, seam deep-equal rejects kind swap", () => {
      // Step1: character v1→v2 (self-valid). Step2: forge before as same
      // id/version but kind glossary, then glossary v2→v3 (self-valid).
      // Seam rejects because character v2 is not deep-equal to glossary v2.
      const id = "codex:character:kind-seam";
      const v1 = character(id, 1, "here");
      const v2Char = character(id, 2, "there");
      const v2Glossary = CodexEntrySchema.parse({
        ...v2Char,
        kind: "glossary",
        data: { fields: { note: "forged" } },
      });
      const v3Glossary = CodexEntrySchema.parse({
        ...v2Glossary,
        version: 3,
        data: { fields: { note: "next" } },
      });

      expect(() =>
        planCodexEntryFileRecords([{ before: v1, after: v2Char }]),
      ).not.toThrow();
      expect(() =>
        planCodexEntryFileRecords([{ before: v2Glossary, after: v3Glossary }]),
      ).not.toThrow();

      expect(() =>
        planCodexEntryFileRecords([
          { before: v1, after: v2Char },
          { before: v2Glossary, after: v3Glossary },
        ]),
      ).toThrowError(
        expect.objectContaining({
          code: "codex_chain_discontinuous",
          message: expect.stringMatching(/kind=character.*kind=glossary|deep-equal|discontinuous/i),
        }),
      );
    });
  });

  describe("B) proposal writes", () => {
    it("matches store proposalFileName algorithm and trailing newline JSON", () => {
      const id = "prop:中文-proposal/with:weird*chars";
      expect(proposalFileName(id)).toBe(storeProposalFileName(id));

      const proposal = minimalProposal(id);

      const files = planProposalFileRecords([proposal]);
      expect(files).toHaveLength(1);
      expect(files[0]!.path).toBe(codexProposalRelativePath(id));
      expect(files[0]!.path).toBe(
        `.swarm/codex-proposals/${storeProposalFileName(id)}`,
      );
      const content = (files[0] as { content: string }).content;
      expect(content.endsWith("\n")).toBe(true);
      expect(content).toBe(proposalJsonBytes(proposal));
      expect(CodexChangeProposalSchema.parse(JSON.parse(content)).id).toBe(id);
    });
  });

  describe("C) AUTO journal", () => {
    it("plans Windows-safe hash filename and schema-valid journal bytes", () => {
      const before = character("codex:character:g", 1, "g");
      const after = character("codex:character:g", 2, "g2");
      const journal = buildCodexAutoJournal({
        bookId: "book:1",
        txId: "tx:1",
        intents: [
          {
            action: "update",
            id: before.id,
            kind: "character",
            expectedVersion: 1,
            baseVersion: 1,
            patch: {
              kind: "character",
              ops: [
                { op: "set", field: "data.currentLocation", value: "g2" },
              ],
            },
            evidence: { note: "auto", refs: ["locationChanges/0"] },
            sourceChapter: 3,
          },
        ],
        before: [before],
        after: [after],
        appliedAt: "2026-07-19T15:00:00.000Z",
        provenance: { agent: "reconciler", source: "extracted" },
      });
      expect(CodexAutoJournalEntrySchema.safeParse(journal).success).toBe(true);

      const files = planCodexAutoJournalFileRecords(journal);
      expect(files).toHaveLength(1);
      expect(files[0]!.path).toBe(codexAutoJournalRelativePath(journal.id));
      expect(files[0]!.path.startsWith(".swarm/codex-auto-journals/")).toBe(
        true,
      );
      expect(codexAutoJournalFileName(journal.id)).toMatch(
        /^[A-Za-z0-9._:-]+-[0-9a-f]{12}\.json$/,
      );
      // colon in auto-journal:id is sanitized for Windows
      expect(codexAutoJournalFileName(journal.id)).not.toContain(":");
      const content = (files[0] as { content: string }).content;
      expect(content).toBe(journalJsonBytes(journal));
      expect(
        CodexAutoJournalEntrySchema.parse(JSON.parse(content)).id,
      ).toBe(journal.id);
    });

    it("plans dropped chapter directory tombstones: padded + legacy, sorted, input immutable", () => {
      const chapters = [12, 3, 7] as const;
      const snap = structuredClone(chapters);
      const files = planDroppedChapterTombstoneRecords(chapters);
      expect(chapters).toEqual(snap);
      // Both padded and unpadded dirs; sorted by path string.
      expect(files).toEqual([
        { path: ".swarm/chapters/0003", tombstone: true, tombstoneKind: "directory" },
        { path: ".swarm/chapters/0007", tombstone: true, tombstoneKind: "directory" },
        { path: ".swarm/chapters/0012", tombstone: true, tombstoneKind: "directory" },
        { path: ".swarm/chapters/12", tombstone: true, tombstoneKind: "directory" },
        { path: ".swarm/chapters/3", tombstone: true, tombstoneKind: "directory" },
        { path: ".swarm/chapters/7", tombstone: true, tombstoneKind: "directory" },
      ]);
      expect(files.some((f) => f.path === chapterDirRelative(3))).toBe(true);
      expect(files.some((f) => f.path === ".swarm/chapters/3")).toBe(true);
      // No exact path duplicates
      expect(new Set(files.map((f) => f.path)).size).toBe(files.length);
      expect(() => mergeTransactionFileRecords([files])).not.toThrow();
    });

    it("fail-closed on nonpositive/non-integer/duplicate dropped chapters", () => {
      expect(() => planDroppedChapterTombstoneRecords([0])).toThrowError(
        expect.objectContaining({ code: "invalid_dropped_chapter" }),
      );
      expect(() => planDroppedChapterTombstoneRecords([-1])).toThrowError(
        expect.objectContaining({ code: "invalid_dropped_chapter" }),
      );
      expect(() => planDroppedChapterTombstoneRecords([1.5])).toThrowError(
        expect.objectContaining({ code: "invalid_dropped_chapter" }),
      );
      expect(() => planDroppedChapterTombstoneRecords([2, 2])).toThrowError(
        expect.objectContaining({ code: "duplicate_dropped_chapter" }),
      );
    });

    it("plans AUTO journal tombstones: sorted ids, path parity, input immutable", () => {
      const ids = ["journal:z", "journal:a", "journal:m"] as const;
      const snap = structuredClone(ids);
      const files = planCodexAutoJournalTombstoneRecords(ids);
      expect(ids).toEqual(snap);
      expect(files.map((f) => f.path)).toEqual(
        ["journal:a", "journal:m", "journal:z"].map((id) =>
          codexAutoJournalRelativePath(id),
        ),
      );
      expect(files.every((f) => "tombstone" in f && f.tombstone === true)).toBe(
        true,
      );
      expect(() => mergeTransactionFileRecords([files])).not.toThrow();
    });

    it("fail-closed on empty/duplicate/malformed journal tombstone ids", () => {
      expect(() => planCodexAutoJournalTombstoneRecords([""])).toThrowError(
        expect.objectContaining({ code: "invalid_journal_id" }),
      );
      expect(() =>
        planCodexAutoJournalTombstoneRecords(["a", "a"]),
      ).toThrowError(
        expect.objectContaining({ code: "duplicate_journal_id" }),
      );
      expect(() =>
        planCodexAutoJournalTombstoneRecords(["\uD800"]),
      ).toThrowError(expect.objectContaining({ code: "malformed_unicode" }));
    });

    it("filename helpers + planners reject unpaired surrogates before prepare (no D800↔FFFD fold)", () => {
      const d800 = "codex:glossary:x\uD800";
      const d801 = "codex:glossary:x\uD801";
      const fffd = "codex:glossary:x\uFFFD";
      // Hash would collapse if allowed:
      expect(createHash("sha1").update(d800).digest("hex")).toBe(
        createHash("sha1").update(fffd).digest("hex"),
      );

      expect(() => proposalFileName(d800)).toThrow(/unpaired high surrogate|malformed_unicode/);
      expect(() => codexAutoJournalFileName(d801)).toThrow(/unpaired high surrogate|malformed_unicode/);
      expect(() => codexEntryRelativePath(d800)).toThrow(/unpaired high surrogate|malformed_unicode/);
      // Lone U+FFFD is a real scalar — filename helpers accept it.
      expect(() => proposalFileName(fffd)).not.toThrow();
      expect(() => codexEntryRelativePath(fffd)).not.toThrow();

      // Planner paths fail before any Coordinator prepare.
      expect(() =>
        planProposalFileRecords([
          {
            id: d800,
            bookId: "b",
            status: "pending",
            createdAt: "2026-01-01T00:00:00.000Z",
            intents: [
              {
                action: "create",
                expectedVersion: null,
                entry: { kind: "glossary", name: "g", data: { fields: {} } },
                evidence: { note: "t" },
                sourceChapter: 1,
              },
            ],
          },
        ]),
      ).toThrow(/unpaired|malformed_unicode/);
    });

    it("Coordinator: surrogate id rejected at plan — zero staged/target/committing", () => {
      const root = join(
        tmpdir(),
        `surrogate-tx-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      );
      mkdirSync(root, { recursive: true });
      try {
        const badId = "codex:glossary:bad\uD800";
        let plannedFiles: ReturnType<typeof planCodexEntryFileRecords> | null =
          null;
        try {
          plannedFiles = planCodexEntryFileRecords([
            {
              before: null,
              after: {
                id: badId,
                kind: "glossary",
                name: "g",
                version: 1,
                aliases: [],
                tags: [],
                status: "active",
                links: [],
                source: "manual",
                sourceChapter: 0,
                legacyKeys: [],
                createdAt: "2026-01-01T00:00:00.000Z",
                updatedAt: "2026-01-01T00:00:00.000Z",
                data: { fields: {} },
              },
            },
          ]);
        } catch (error) {
          expect(error).toMatchObject({
            message: expect.stringMatching(/unpaired|malformed_unicode/),
          });
        }
        expect(plannedFiles).toBeNull();

        // No prepare ever ran — transactions spine must stay absent / empty.
        const txRoot = join(root, ".swarm", "transactions");
        expect(existsSync(txRoot) ? readdirSync(txRoot).length : 0).toBe(0);
        expect(existsSync(join(root, ".swarm", "codex"))).toBe(false);

        // Safe plan then coordinator commit still works (control).
        const good = planCodexEntryFileRecords([
          {
            before: null,
            after: {
              id: "codex:glossary:ok",
              kind: "glossary",
              name: "g",
              version: 1,
              aliases: [],
              tags: [],
              status: "active",
              links: [],
              source: "manual",
              sourceChapter: 0,
              legacyKeys: [],
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-01-01T00:00:00.000Z",
              data: { fields: {} },
            },
          },
        ]);
        const store = new BookTransactionManifestStore({ bookRoot: root });
        const coordinator = new BookTransactionCoordinator(store);
        const result = coordinator.execute({
          id: "tx-surrogate-ctrl",
          bookId: "b",
          createdAt: "2026-01-01T00:00:00.000Z",
          intents: [],
          files: good,
        });
        expect(result.manifest.status).toBe("committed");
        expect(store.readManifest("tx-surrogate-ctrl")?.status).toBe(
          "committed",
        );
        // No stuck committing leftover from the failed plan attempt.
        for (const name of readdirSync(txRoot)) {
          if (name.startsWith(".")) continue;
          const m = store.readManifest(name);
          expect(m?.status).not.toBe("committing");
          expect(m?.status).not.toBe("prepared");
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it("merge rejects exact-duplicate chapter/journal tombstones across groups", () => {
      const ch = planDroppedChapterTombstoneRecords([5]);
      expect(() => mergeTransactionFileRecords([ch, ch])).toThrow(
        /exact duplicate/i,
      );
      const j = planCodexAutoJournalTombstoneRecords(["j1"]);
      expect(() => mergeTransactionFileRecords([j, j])).toThrow(
        /exact duplicate/i,
      );
    });
  });

  describe("D) chapter content-version seam", () => {
    it("plans first content including empty text as text.md plus pretty-LF v1 sidecar", () => {
      const plan = planChapterContentVersionFileRecords(
        { chapter: 1, text: "" },
        contentBasis(1, null, null),
      );

      expect(plan.ref).toEqual({ chapterNumber: 1, contentVersion: 1 });
      expect(plan.files).toEqual([
        { path: ".swarm/chapters/0001/text.md", content: "" },
        {
          path: ".swarm/chapters/0001/content-version.json",
          content: '{\n  "contentVersion": 1\n}\n',
        },
      ]);
      expect((plan.files[1] as { content: string }).content).toBe(contentVersionJsonBytes(1));
    });

    it("plans zero files and preserves the ref for unchanged valid-version text", () => {
      const plan = planChapterContentVersionFileRecords(
        { chapter: 7, text: "相同\n正文" },
        contentBasis(7, "相同\n正文", 5),
      );

      expect(plan).toEqual({
        ref: { chapterNumber: 7, contentVersion: 5 },
        files: [],
      });
    });

    it("plans archive + unicode/newline text + incremented sidecar for changed valid content", () => {
      const plan = planChapterContentVersionFileRecords(
        { chapter: 7, text: "新稿 🌙\n尾行\n" },
        contentBasis(7, "旧稿\n", 5),
      );

      expect(plan.ref).toEqual({ chapterNumber: 7, contentVersion: 6 });
      expect(plan.files).toEqual([
        { path: ".swarm/chapters/0007/.history/5/text.md", content: "旧稿\n" },
        { path: ".swarm/chapters/0007/text.md", content: "新稿 🌙\n尾行\n" },
        {
          path: ".swarm/chapters/0007/content-version.json",
          content: contentVersionJsonBytes(6),
        },
      ]);
    });

    it("materializes missing or invalid legacy sidecar as v1 without rewriting same text", () => {
      const plan = planChapterContentVersionFileRecords(
        { chapter: 2, text: "legacy" },
        contentBasis(2, "legacy", null, ".swarm/chapters/2"),
      );

      expect(plan).toEqual({
        ref: { chapterNumber: 2, contentVersion: 1 },
        files: [{
          path: ".swarm/chapters/2/content-version.json",
          content: contentVersionJsonBytes(1),
        }],
      });
    });

    it("materializes legacy v1 then archives it when text changes", () => {
      const plan = planChapterContentVersionFileRecords(
        { chapter: 2, text: "changed" },
        contentBasis(2, "legacy", null, ".swarm/chapters/2"),
      );

      expect(plan.ref).toEqual({ chapterNumber: 2, contentVersion: 2 });
      expect(plan.files).toEqual([
        { path: ".swarm/chapters/2/.history/1/text.md", content: "legacy" },
        { path: ".swarm/chapters/2/text.md", content: "changed" },
        {
          path: ".swarm/chapters/2/content-version.json",
          content: contentVersionJsonBytes(2),
        },
      ]);
    });

    it("emits the archive record even when that history path already exists", () => {
      const plan = planChapterContentVersionFileRecords(
        { chapter: 8, text: "new" },
        contentBasis(8, "old", 3),
      );

      expect(plan.files[0]).toEqual({
        path: ".swarm/chapters/0008/.history/3/text.md",
        content: "old",
      });
    });

    it("composes auxiliary records in the selected directory with no duplicate text.md", () => {
      const scenarios = [
        { basis: contentBasis(2, null, null, ".swarm/chapters/2"), text: "first", count: 6 },
        { basis: contentBasis(2, "same", 2, ".swarm/chapters/2"), text: "same", count: 4 },
        { basis: contentBasis(2, "old", 2, ".swarm/chapters/2"), text: "new", count: 7 },
        { basis: contentBasis(2, "same", null, ".swarm/chapters/2"), text: "same", count: 5 },
      ] as const;

      for (const scenario of scenarios) {
        const snapshot = minimalSnapshot(2, scenario.text);
        const content = planChapterContentVersionFileRecords(snapshot, scenario.basis);
        const auxiliary = planChapterSnapshotAuxiliaryFileRecords(
          snapshot,
          scenario.basis.chapterDir,
        );
        const composed = mergeTransactionFileRecords([content.files, auxiliary]);

        expect(composed).toHaveLength(scenario.count);
        expect(composed.filter(
          (record) => record.path === `${scenario.basis.chapterDir}/text.md`,
        )).toHaveLength(
          content.files.some((record) => record.path === ".swarm/chapters/2/text.md") ? 1 : 0,
        );
        expect(auxiliary).toHaveLength(4);
        expect(auxiliary.every((record) => record.path.startsWith(".swarm/chapters/2/"))).toBe(true);
      }
    });

    it("rejects a chapter-directory basis that does not match the snapshot", () => {
      expect(() => planChapterContentVersionFileRecords(
        { chapter: 1, text: "x" },
        contentBasis(1, null, null, ".swarm/chapters/../../escape"),
      )).toThrow(/relative|chapterDir|traversal/i);
    });

    it("rejects unsafe chapter and content-version integers", () => {
      const unsafe = Number.MAX_SAFE_INTEGER + 1;
      expect(() => planChapterContentVersionFileRecords(
        { chapter: unsafe, text: "x" },
        {
          chapter: unsafe,
          chapterDir: `.swarm/chapters/${unsafe}`,
          currentText: null,
          currentVersion: null,
        },
      )).toThrow(/invalid chapter/i);
      expect(() => chapterDirRelative(unsafe)).toThrow(/safe integer/i);
      expect(() => planChapterContentVersionFileRecords(
        { chapter: 1, text: "x" },
        contentBasis(1, "old", unsafe),
      )).toThrow(/positive safe integer/i);
    });

    it("returns MAX_SAFE_INTEGER unchanged but rejects a required version increment", () => {
      const basis = contentBasis(1, "max", Number.MAX_SAFE_INTEGER);
      expect(planChapterContentVersionFileRecords(
        { chapter: 1, text: "max" },
        basis,
      )).toEqual({
        ref: { chapterNumber: 1, contentVersion: Number.MAX_SAFE_INTEGER },
        files: [],
      });
      expect(() => planChapterContentVersionFileRecords(
        { chapter: 1, text: "changed" },
        basis,
      )).toThrow(/cannot be incremented safely|overflow/i);
    });

    it("rejects malformed snapshot text and basis currentText", () => {
      expect(() => planChapterContentVersionFileRecords(
        { chapter: 1, text: 42 } as unknown as Pick<ChapterSnapshot, "chapter" | "text">,
        contentBasis(1, null, null),
      )).toThrow(/snapshot\.text must be a string/i);
      expect(() => planChapterContentVersionFileRecords(
        { chapter: 1, text: "x" },
        {
          ...contentBasis(1, null, null),
          currentText: 42,
        } as unknown as ChapterContentVersionBasis,
      )).toThrow(/currentText must be a string or null/i);
    });

    it("rejects a positive-version basis with missing current text as corrupt", () => {
      expect(() => planChapterContentVersionFileRecords(
        { chapter: 1, text: "replacement" },
        contentBasis(1, null, 3),
      )).toThrow(/currentVersion requires currentText|corrupt/i);
    });
  });

  describe("D2) chapter snapshot five files", () => {
    const validTrace: LlmCallEvent = {
      type: "llm.call",
      eventId: "t1",
      timestamp: TS,
      bookId: "book-1",
      chapter: 12,
      agent: "writer",
      stage: "writing",
      route: {
        matched: true,
        matchedIndex: 0,
        provider: "mock",
        model: "mock-model",
        temperature: 0.7,
      },
      promptHash: "ph",
      durationMs: 10,
      status: "success",
    };

    it("matches FileSystemSnapshotStore commit layout and serialization", () => {
      const truth: RuntimeState = {
        ...emptyRuntimeState(),
        worldClock: { currentChapter: 12 },
      };
      const snapshot: ChapterSnapshot = {
        chapter: 12,
        title: "腰牌与晨雾",
        text: "第一章正文。",
        truth,
        candidates: { picked: ["x"] },
        traces: [validTrace],
        committedAt: TS,
        promptVersions: { writer: "0.0.1" },
      };

      const files = planChapterSnapshotFileRecords(snapshot);
      expect(files.map((f) => f.path)).toEqual([
        ".swarm/chapters/0012/text.md",
        ".swarm/chapters/0012/truth.json",
        ".swarm/chapters/0012/extractor.json",
        ".swarm/chapters/0012/llm-trace.jsonl",
        ".swarm/chapters/0012/meta.json",
      ]);
      expect(chapterDirRelative(12)).toBe(".swarm/chapters/0012");

      expect((files[0] as { content: string }).content).toBe("第一章正文。");
      expect((files[1] as { content: string }).content).toBe(
        snapshotJsonBytes(truth),
      );
      expect((files[1] as { content: string }).content.endsWith("\n")).toBe(
        false,
      );
      expect(JSON.parse((files[2] as { content: string }).content)).toEqual({
        picked: ["x"],
      });
      const trace = (files[3] as { content: string }).content;
      expect(trace.endsWith("\n")).toBe(true);
      expect(JSON.parse(trace.trim()).eventId).toBe("t1");
      const meta = JSON.parse((files[4] as { content: string }).content) as {
        title?: string;
        chapter: number;
      };
      expect(meta.title).toBe("腰牌与晨雾");
      expect(meta.chapter).toBe(12);
    });

    it("empty traces → empty llm-trace body (no trailing newline)", () => {
      const snapshot: ChapterSnapshot = {
        chapter: 1,
        text: "",
        truth: { ...emptyRuntimeState(), worldClock: { currentChapter: 1 } },
        candidates: null,
        traces: [],
        committedAt: TS,
        promptVersions: {},
      };
      const files = planChapterSnapshotFileRecords(snapshot);
      const trace = files.find((f) => f.path.endsWith("llm-trace.jsonl")) as {
        content: string;
      };
      expect(trace.content).toBe("");
      expect(
        (files.find((f) => f.path.endsWith("extractor.json")) as {
          content: string;
        }).content,
      ).toBe(snapshotJsonBytes(null));
    });

    it("invalid truth yields zero records (fail before emit)", () => {
      expect(() =>
        planChapterSnapshotFileRecords({
          chapter: 1,
          text: "x",
          truth: { not: "a runtime state" } as unknown as RuntimeState,
          candidates: null,
          traces: [],
          committedAt: TS,
          promptVersions: {},
        }),
      ).toThrow(/truth failed RuntimeStateSchema|invalid_truth/i);
    });

    it("rejects an auxiliary directory belonging to another chapter", () => {
      expect(() => planChapterSnapshotAuxiliaryFileRecords(
        minimalSnapshot(2, "x"),
        ".swarm/chapters/0003",
      )).toThrow(/chapterDir.*does not match chapter 2/i);
      expect(() => planChapterSnapshotAuxiliaryFileRecords(
        minimalSnapshot(2, "x"),
        ".swarm/chapters/3",
      )).toThrow(/chapterDir.*does not match chapter 2/i);
    });

    it("rejects malformed text before planning auxiliary records", () => {
      const snapshot = {
        ...minimalSnapshot(1, "x"),
        text: 42,
      } as unknown as ChapterSnapshot;

      expect(() => planChapterSnapshotAuxiliaryFileRecords(snapshot)).toThrow(
        /text must be a string/i,
      );
      expect(() => planChapterSnapshotFileRecords(snapshot)).toThrow(
        /text must be a string/i,
      );
    });

    it("requires promptVersions to be a plain record of string values", () => {
      const nonStringValue = {
        ...minimalSnapshot(1, "x"),
        promptVersions: { writer: 1 },
      } as unknown as ChapterSnapshot;
      const nonPlainRecord = {
        ...minimalSnapshot(1, "x"),
        promptVersions: new Date(),
      } as unknown as ChapterSnapshot;

      expect(() => planChapterSnapshotAuxiliaryFileRecords(nonStringValue)).toThrow(
        /promptVersions must be a string record/i,
      );
      expect(() => planChapterSnapshotAuxiliaryFileRecords(nonPlainRecord)).toThrow(
        /promptVersions must be a string record/i,
      );
    });

    it("rejects unsafe snapshot chapters", () => {
      const snapshot = {
        ...minimalSnapshot(1, "x"),
        chapter: Number.MAX_SAFE_INTEGER + 1,
      };

      expect(() => planChapterSnapshotAuxiliaryFileRecords(snapshot)).toThrow(
        /invalid chapter/i,
      );
      expect(() => planChapterSnapshotFileRecords(snapshot)).toThrow(/invalid chapter/i);
    });
  });

  describe("E) merge fail-closed", () => {
    it("merges disjoint groups", () => {
      const a = planCodexEntryFileRecords([
        { after: character("codex:character:x", 1, "a") },
      ]);
      const b = planProposalFileRecords([minimalProposal("p1", "b")]);
      const merged = mergeTransactionFileRecords([a, b]);
      expect(merged).toHaveLength(2);
    });

    it("rejects any exact duplicate path including identical content and dual tombstone", () => {
      const p = ".swarm/codex/same.json";
      expect(() =>
        mergeTransactionFileRecords([
          [{ path: p, content: "same" }],
          [{ path: p, content: "same" }],
        ]),
      ).toThrow(/exact duplicate/i);
      expect(() =>
        mergeTransactionFileRecords([
          [{ path: p, tombstone: true }],
          [{ path: p, tombstone: true }],
        ]),
      ).toThrow(/exact duplicate/i);
      expect(() =>
        mergeTransactionFileRecords([
          [{ path: p, content: "one" }],
          [{ path: p, content: "two" }],
        ]),
      ).toThrow(BookTransactionFilePlanError);
    });

    it("rejects portable case-fold / ß collisions; inputs unchanged", () => {
      const left = [{ path: "Dir/A.json", content: "1" }] as const;
      const right = [{ path: "dir/a.json", content: "2" }] as const;
      const leftSnap = structuredClone(left);
      const rightSnap = structuredClone(right);
      expect(() => mergeTransactionFileRecords([left, right])).toThrow(
        /portable path collision/i,
      );
      expect(left).toEqual(leftSnap);
      expect(right).toEqual(rightSnap);

      expect(() =>
        mergeTransactionFileRecords([
          [{ path: "\u1e9e.json", content: "1" }],
          [{ path: "SS.json", content: "2" }],
        ]),
      ).toThrow(/portable path collision/i);
    });

    it("rejects illegal absolute paths", () => {
      expect(() =>
        mergeTransactionFileRecords([[{ path: "/etc/passwd", content: "x" }]]),
      ).toThrow(/absolute|relative/i);
    });
  });
});
