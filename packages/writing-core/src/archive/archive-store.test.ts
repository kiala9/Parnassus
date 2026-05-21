import { describe, expect, it } from "vitest";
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

// Silence "unused type import" lint by referencing the imported types in dead-code type positions.
// These types are exercised by the implementations in later tasks; this test only checks they are exported.
type _AssertRejectedInputExported = RejectedArchiveInput;
type _AssertRewoundInputExported = RewoundArchiveInput;
