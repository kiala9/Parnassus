import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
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
import { codexEntryFilename } from "./codex-id.js";
import {
  BookTransactionFilePlanError,
  chapterDirRelative,
  codexAutoJournalFileName,
  codexAutoJournalRelativePath,
  codexEntryRelativePath,
  codexHistoryRelativePath,
  codexJsonBytes,
  codexProposalRelativePath,
  journalJsonBytes,
  MAX_PATH_SEGMENT_UTF8_BYTES,
  mergeTransactionFileRecords,
  planChapterSnapshotFileRecords,
  planCodexAutoJournalFileRecords,
  planCodexEntryFileRecords,
  planProposalFileRecords,
  proposalFileName,
  proposalJsonBytes,
  snapshotJsonBytes,
} from "./book-transaction-file-plan.js";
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
  });

  describe("D) chapter snapshot five files", () => {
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
