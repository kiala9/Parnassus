import { describe, expect, it } from "vitest";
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

// Silence "unused type import" lint by referencing the imported types in dead-code type positions.
// These types are exercised by the implementations in later tasks; this test only checks they are exported.
type _AssertRejectedInputExported = RejectedArchiveInput;
type _AssertRewoundInputExported = RewoundArchiveInput;
