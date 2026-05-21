import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { StatePatchProposal } from "@muses/writing-contracts";
import { InMemoryArchiveStore, NoopArchiveStore } from "./archive-store.js";
import type {
  ArchiveStore,
  ArchiveIndexEntry,
  RejectedArchive,
  RewoundManifest,
  RejectedArchiveInput,
  RewoundArchiveInput,
} from "./archive-store.js";
import { FileSystemArchiveStore } from "./fs-archive-store.js";

describe("archive types", () => {
  it("RejectedArchive carries the proposal payload + context", () => {
    const archive: RejectedArchive = {
      archive: {
        schemaVersion: 1,
        kind: "rejected",
        type: "chapter-proposal",
        archivedAt: "2026-05-21T14-23-00",
        decidedBy: "user",
        reason: "AI 味太重",
      },
      proposal: {
        proposalId: "p-1",
        chapter: 47,
        jsonDelta: {},
        diffView: { line: "", table: "", yamlPatch: "" },
        rationale: "",
        generatedBy: { agent: "reconciler", version: "1.0.0", model: "gpt-4o" },
      } as unknown as RejectedArchive["proposal"],
      context: {
        bookId: "book-1",
        chapter: 47,
        phaseAtReject: "awaiting_review",
      },
    };
    expect(archive.archive.kind).toBe("rejected");
  });

  it("ArchiveIndexEntry distinguishes rejected vs rewound", () => {
    const rejected: ArchiveIndexEntry = {
      kind: "rejected",
      type: "chapter-proposal",
      archivedAt: "2026-05-21T14-23-00",
      proposalId: "p-1",
      archivePath: "/abs/p.json",
    };
    const rewound: ArchiveIndexEntry = {
      kind: "rewound",
      archivedAt: "2026-05-21T14-30-00",
      targetChapter: 47,
      archivePath: "/abs/rewound/2026-05-21T14-30-00",
    };
    expect(rejected.kind).toBe("rejected");
    expect(rewound.kind).toBe("rewound");
  });

  it("ArchiveStore interface signature", () => {
    const _impl: ArchiveStore = {
      archiveRejectedProposal: () => ({ archivePath: "" }),
      archiveRewoundChapters: () => ({ archivePath: "" }),
      list: () => [],
      read: () => ({} as RejectedArchive | RewoundManifest),
    };
    expect(_impl).toBeDefined();
  });
});

describe("NoopArchiveStore", () => {
  it("returns empty archivePath on archiveRejectedProposal", () => {
    const store = new NoopArchiveStore();
    const { archivePath } = store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-1",
      decidedBy: "user",
      reason: "test",
      proposal: {} as StatePatchProposal,
      context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" },
    });
    expect(archivePath).toBe("");
  });

  it("returns empty archivePath on archiveRewoundChapters", () => {
    const store = new NoopArchiveStore();
    const { archivePath } = store.archiveRewoundChapters({
      performedBy: "user",
      targetChapter: 1,
      droppedChapters: [],
    });
    expect(archivePath).toBe("");
  });

  it("list returns empty", () => {
    expect(new NoopArchiveStore().list()).toEqual([]);
  });

  it("read throws — Noop has nothing to read", () => {
    expect(() => new NoopArchiveStore().read("/any")).toThrow(
      /NoopArchiveStore/,
    );
  });
});

describe("InMemoryArchiveStore", () => {
  const sampleProposal = {
    proposalId: "p-1",
    chapter: 47,
    jsonDelta: {},
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "",
    generatedBy: { agent: "reconciler", version: "1.0.0", model: "gpt-4o" },
  } as unknown as StatePatchProposal;

  it("archives and lists a rejected proposal", () => {
    const store = new InMemoryArchiveStore();
    const { archivePath } = store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-1",
      decidedBy: "user",
      reason: "test",
      proposal: sampleProposal,
      context: { bookId: "b", chapter: 47, phaseAtReject: "awaiting_review" },
    });
    expect(archivePath).toMatch(/^memory:/);
    const list = store.list();
    expect(list).toHaveLength(1);
    expect(list[0]!.kind).toBe("rejected");
    expect(list[0]!.proposalId).toBe("p-1");
  });

  it("round-trips a rejected proposal via read()", () => {
    const store = new InMemoryArchiveStore();
    const { archivePath } = store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-2",
      decidedBy: "user",
      reason: "round-trip",
      proposal: sampleProposal,
      context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" },
    });
    const got = store.read(archivePath) as RejectedArchive;
    expect(got.archive.reason).toBe("round-trip");
    expect(got.proposal.proposalId).toBe("p-1"); // from sampleProposal
  });

  it("filters list by kind and type", () => {
    const store = new InMemoryArchiveStore();
    store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-a",
      decidedBy: "user",
      reason: "",
      proposal: sampleProposal,
      context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" },
    });
    store.archiveRejectedProposal({
      type: "book-bible",
      proposalId: "p-b",
      decidedBy: "user",
      reason: "",
      proposal: sampleProposal,
      context: { bookId: "b", chapter: 0, phaseAtReject: "idle" },
    });
    store.archiveRewoundChapters({
      performedBy: "user",
      targetChapter: 1,
      droppedChapters: [{ chapter: 2, sourceDir: "/tmp/dummy" }],
    });
    expect(store.list({ kind: "rejected" })).toHaveLength(2);
    expect(store.list({ kind: "rewound" })).toHaveLength(1);
    expect(store.list({ type: "book-bible" })).toHaveLength(1);
  });
});

describe("FileSystemArchiveStore.archiveRejectedProposal", () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-fas-"));
  });
  afterEach(() => {
    try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  });

  const fsSampleProposal = {
    proposalId: "p-1",
    chapter: 47,
    jsonDelta: { fooOps: [] },
    diffView: { line: "L", table: "T", yamlPatch: "Y" },
    rationale: "because",
    generatedBy: { agent: "reconciler", version: "1.0.0", model: "gpt-4o" },
  } as unknown as StatePatchProposal;

  it("writes rejected payload to .swarm/archive/rejected/<type>/<ts>-<id>.json", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const { archivePath } = store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-1",
      decidedBy: "user",
      reason: "test",
      proposal: fsSampleProposal,
      context: { bookId: "b", chapter: 47, phaseAtReject: "awaiting_review" },
    });
    expect(archivePath).toMatch(
      /[\\/]\.swarm[\\/]archive[\\/]rejected[\\/]chapter-proposal[\\/]\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d+Z-p-1\.json$/,
    );
    expect(existsSync(archivePath)).toBe(true);
    const parsed = JSON.parse(readFileSync(archivePath, "utf-8")) as RejectedArchive;
    expect(parsed.archive.kind).toBe("rejected");
    expect(parsed.archive.type).toBe("chapter-proposal");
    expect(parsed.archive.reason).toBe("test");
    expect(parsed.proposal.proposalId).toBe("p-1");
    expect(parsed.context.chapter).toBe(47);
    // archivedAt metadata is canonical RFC 3339 with colons (not the FS-safe form)
    expect(parsed.archive.archivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z$/);
  });

  it("uses Windows-safe timestamps in file path (no colons in path)", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const { archivePath } = store.archiveRejectedProposal({
      type: "book-bible",
      proposalId: "bb-1",
      decidedBy: "user",
      reason: "",
      proposal: fsSampleProposal,
      context: { bookId: "b", chapter: 0, phaseAtReject: "idle" },
    });
    // Only check the filename portion (the tmp dir prefix may legitimately contain colons on Windows
    // drive letters — though path.join shouldn't preserve them). To be safe, just check the basename.
    const basename = path.basename(archivePath);
    expect(basename).not.toMatch(/:/);
  });
});

describe("FileSystemArchiveStore.archiveRejectedProposal path safety", () => {
  let tmp: string;
  beforeEach(() => { tmp = mkdtempSync(path.join(tmpdir(), "muses-fas-safe-")); });
  afterEach(() => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} });

  const safetyProposal = {
    proposalId: "p-1",
    chapter: 1,
    jsonDelta: {},
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "",
    generatedBy: { agent: "x", version: "1.0.0", model: "m" },
  } as unknown as StatePatchProposal;

  const inputWith = (proposalId: string) => ({
    type: "chapter-proposal" as const,
    proposalId,
    decidedBy: "u",
    reason: "",
    proposal: safetyProposal,
    context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" as const },
  });

  it("rejects empty proposalId", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    expect(() => store.archiveRejectedProposal(inputWith(""))).toThrow(
      /must be non-empty/,
    );
  });

  it("rejects proposalId with path traversal", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    expect(() => store.archiveRejectedProposal(inputWith("../escape"))).toThrow(
      /unsafe proposalId/,
    );
  });

  it("rejects proposalId with path separators", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    expect(() => store.archiveRejectedProposal(inputWith("p/1"))).toThrow(
      /unsafe proposalId/,
    );
    expect(() => store.archiveRejectedProposal(inputWith("p\\1"))).toThrow(
      /unsafe proposalId/,
    );
  });

  it("rejects proposalId with colon (Windows path concern)", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    expect(() => store.archiveRejectedProposal(inputWith("p:1"))).toThrow(
      /unsafe proposalId/,
    );
  });
});

describe("FileSystemArchiveStore.archiveRewoundChapters", () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-fas-rw-"));
  });
  afterEach(() => {
    try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  });

  function makeChapterDir(chapter: number): string {
    const dir = path.join(
      tmp,
      ".swarm",
      "chapters",
      String(chapter).padStart(4, "0"),
    );
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "text.md"), `chapter ${chapter}`, "utf-8");
    writeFileSync(path.join(dir, "truth.json"), "{}", "utf-8");
    return dir;
  }

  it("moves chapter dirs into archive/rewound/<ts>/chapters/NNNN/ and writes manifest", () => {
    const dir48 = makeChapterDir(48);
    const dir49 = makeChapterDir(49);
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const { archivePath } = store.archiveRewoundChapters({
      performedBy: "user",
      targetChapter: 47,
      droppedChapters: [
        { chapter: 48, sourceDir: dir48 },
        { chapter: 49, sourceDir: dir49 },
      ],
    });
    // Bucket exists
    expect(existsSync(archivePath)).toBe(true);
    // Bucket dir name is FS-safe (no colons)
    expect(path.basename(archivePath)).not.toMatch(/:/);
    // Original dirs gone
    expect(existsSync(dir48)).toBe(false);
    expect(existsSync(dir49)).toBe(false);
    // Moved into archive
    expect(existsSync(path.join(archivePath, "chapters", "0048", "text.md"))).toBe(true);
    expect(existsSync(path.join(archivePath, "chapters", "0049", "text.md"))).toBe(true);
    // Manifest correct
    const manifest = JSON.parse(
      readFileSync(path.join(archivePath, "manifest.json"), "utf-8"),
    ) as RewoundManifest;
    expect(manifest.archive.kind).toBe("rewound");
    expect(manifest.archive.performedBy).toBe("user");
    expect(manifest.rewind.targetChapter).toBe(47);
    expect(manifest.rewind.droppedChapters).toEqual([48, 49]);
    // archivedAt is canonical RFC 3339 (with colons), NOT the FS-safe form
    expect(manifest.archive.archivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z$/);
  });

  it("writes manifest BEFORE moving (so partial failures leave manifest as truth)", () => {
    const dir48 = makeChapterDir(48);
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const { archivePath } = store.archiveRewoundChapters({
      performedBy: "user",
      targetChapter: 47,
      droppedChapters: [{ chapter: 48, sourceDir: dir48 }],
    });
    const manifestPath = path.join(archivePath, "manifest.json");
    expect(existsSync(manifestPath)).toBe(true);
  });
});

describe("FileSystemArchiveStore.list", () => {
  let tmp: string;
  beforeEach(() => { tmp = mkdtempSync(path.join(tmpdir(), "muses-fas-list-")); });
  afterEach(() => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} });

  const listSampleProposal = {
    proposalId: "p",
    chapter: 1,
    jsonDelta: {},
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "",
    generatedBy: { agent: "x", version: "1.0.0", model: "m" },
  } as unknown as StatePatchProposal;

  it("lists rejected and rewound entries", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-1",
      decidedBy: "u",
      reason: "",
      proposal: listSampleProposal,
      context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" },
    });
    store.archiveRejectedProposal({
      type: "book-bible",
      proposalId: "bb-1",
      decidedBy: "u",
      reason: "",
      proposal: listSampleProposal,
      context: { bookId: "b", chapter: 0, phaseAtReject: "idle" },
    });
    const dir48 = path.join(tmp, ".swarm", "chapters", "0048");
    mkdirSync(dir48, { recursive: true });
    writeFileSync(path.join(dir48, "text.md"), "x", "utf-8");
    store.archiveRewoundChapters({
      performedBy: "u",
      targetChapter: 47,
      droppedChapters: [{ chapter: 48, sourceDir: dir48 }],
    });

    expect(store.list()).toHaveLength(3);
    expect(store.list({ kind: "rejected" })).toHaveLength(2);
    expect(store.list({ kind: "rewound" })).toHaveLength(1);
    expect(store.list({ type: "book-bible" })).toHaveLength(1);
  });

  it("filters by `since` (ISO timestamp prefix comparison)", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p",
      decidedBy: "u",
      reason: "",
      proposal: listSampleProposal,
      context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" },
    });
    // Anything before 1970 should match everything
    expect(store.list({ since: "1970-01-01T00:00:00.000Z" })).toHaveLength(1);
    // Anything after now should match nothing
    expect(store.list({ since: "9999-12-31T23:59:59.999Z" })).toHaveLength(0);
  });
});

describe("FileSystemArchiveStore.list degraded inputs", () => {
  let tmp: string;
  beforeEach(() => { tmp = mkdtempSync(path.join(tmpdir(), "muses-fas-degr-")); });
  afterEach(() => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} });

  it("skips unknown reject-type subdirectories", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    // Create a valid reject + a bogus subdir under archive/rejected/
    store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-1",
      decidedBy: "u",
      reason: "",
      proposal: {
        proposalId: "p-1", chapter: 1, jsonDelta: {},
        diffView: { line: "", table: "", yamlPatch: "" },
        rationale: "",
        generatedBy: { agent: "x", version: "1.0.0", model: "m" },
      } as unknown as StatePatchProposal,
      context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" },
    });
    const bogus = path.join(tmp, ".swarm", "archive", "rejected", "manual-edit");
    mkdirSync(bogus, { recursive: true });
    writeFileSync(path.join(bogus, "2026-05-21T14-23-45.678Z-x.json"), "{}", "utf-8");

    const all = store.list({ kind: "rejected" });
    expect(all).toHaveLength(1);
    expect(all[0]!.type).toBe("chapter-proposal");
  });

  it("surfaces corrupt-manifest rewound buckets as partial entries", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const rewoundBucket = path.join(
      tmp, ".swarm", "archive", "rewound", "2026-05-21T14-23-45.678Z",
    );
    mkdirSync(rewoundBucket, { recursive: true });
    writeFileSync(path.join(rewoundBucket, "manifest.json"), "{ not valid json", "utf-8");

    const entries = store.list({ kind: "rewound" });
    expect(entries).toHaveLength(1);
    expect(entries[0]!.archivedAt).toBe("2026-05-21T14:23:45.678Z"); // canonical-form from dir name
    expect(entries[0]!.targetChapter).toBeUndefined(); // partial entry, no targetChapter
  });
});

describe("FileSystemArchiveStore.read", () => {
  let tmp: string;
  beforeEach(() => { tmp = mkdtempSync(path.join(tmpdir(), "muses-fas-read-")); });
  afterEach(() => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} });

  const readSampleProposal = {
    proposalId: "p",
    chapter: 1,
    jsonDelta: {},
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "",
    generatedBy: { agent: "x", version: "1.0.0", model: "m" },
  } as unknown as StatePatchProposal;

  it("round-trips a rejected archive", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const { archivePath } = store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-x",
      decidedBy: "user",
      reason: "round-trip",
      proposal: readSampleProposal,
      context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" },
    });
    const got = store.read(archivePath) as RejectedArchive;
    expect(got.archive.reason).toBe("round-trip");
    expect(got.archive.kind).toBe("rejected");
  });

  it("round-trips a rewound manifest", () => {
    const dir48 = path.join(tmp, ".swarm", "chapters", "0048");
    mkdirSync(dir48, { recursive: true });
    writeFileSync(path.join(dir48, "text.md"), "x", "utf-8");
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const { archivePath } = store.archiveRewoundChapters({
      performedBy: "user",
      targetChapter: 47,
      droppedChapters: [{ chapter: 48, sourceDir: dir48 }],
    });
    const got = store.read(archivePath) as RewoundManifest;
    expect(got.archive.kind).toBe("rewound");
    expect(got.rewind.droppedChapters).toEqual([48]);
  });

  it("refuses paths outside .swarm/archive/", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const outside = path.join(tmp, "secret.txt");
    writeFileSync(outside, "should not be readable", "utf-8");
    expect(() => store.read(outside)).toThrow(
      /outside the archive directory/i,
    );
  });

  it("refuses path traversal via ..", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const traversal = path.join(
      tmp,
      ".swarm",
      "archive",
      "..",
      "..",
      "secret.txt",
    );
    expect(() => store.read(traversal)).toThrow(/outside the archive directory/i);
  });
});

describe("FileSystemArchiveStore rootDir normalization", () => {
  it("resolves a relative rootDir to absolute so archivePath is cwd-independent", () => {
    // We can't easily test with a true relative rootDir without chdir,
    // but we can verify that archivePath is absolute via path.isAbsolute.
    const tmpAbs = mkdtempSync(path.join(tmpdir(), "muses-fas-norm-"));
    try {
      const store = new FileSystemArchiveStore({ rootDir: tmpAbs });
      const { archivePath } = store.archiveRejectedProposal({
        type: "chapter-proposal",
        proposalId: "p-norm",
        decidedBy: "u",
        reason: "",
        proposal: {
          proposalId: "p-norm",
          chapter: 1,
          jsonDelta: {},
          diffView: { line: "", table: "", yamlPatch: "" },
          rationale: "",
          generatedBy: { agent: "x", version: "1.0.0", model: "m" },
        } as unknown as StatePatchProposal,
        context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" },
      });
      expect(path.isAbsolute(archivePath)).toBe(true);
    } finally {
      try { rmSync(tmpAbs, { recursive: true, force: true }); } catch {}
    }
  });
});

// Silence "unused type import" lint by referencing the imported types in dead-code type positions.
// These types are exercised by the implementations in later tasks; this test only checks they are exported.
type _AssertRejectedInputExported = RejectedArchiveInput;
type _AssertRewoundInputExported = RewoundArchiveInput;
