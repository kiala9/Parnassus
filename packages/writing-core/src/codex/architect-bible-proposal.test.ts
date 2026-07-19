import { describe, expect, it } from "vitest";
import {
  EditProposalSchema,
  type BibleEditSection,
} from "@muses/writing-contracts";
import {
  ArchitectBibleProposalError,
  buildArchitectBibleProposals,
  type ArchitectBibleProjection,
} from "./architect-bible-proposal.js";

const TS = "2026-07-19T12:00:00.000Z";

function bible(
  overrides: Partial<ArchitectBibleProjection> = {},
): ArchitectBibleProjection {
  return {
    storyFrame: "SF-当前",
    volumeMap: "VM-当前",
    roles: "ROLES-当前",
    bookRules: "RULES-当前",
    pendingHooks: "HOOKS-当前",
    ...overrides,
  };
}

describe("buildArchitectBibleProposals", () => {
  it("emits Story Frame + Volume Map full-section replacements with exact source", () => {
    const current = bible({
      storyFrame: "世界骨架·旧",
      volumeMap: "卷纲·旧",
    });
    const desired = bible({
      storyFrame: "世界骨架·新",
      volumeMap: "卷纲·新",
    });

    const proposals = buildArchitectBibleProposals({
      bookId: "book-1",
      chapter: 2,
      baseRevision: 7,
      current,
      desired,
      idPrefix: "p:",
      createdAt: TS,
    });

    expect(proposals).not.toBeNull();
    expect(proposals!.map((p) => p.target)).toEqual([
      { kind: "bible", section: "storyFrame" },
      { kind: "bible", section: "volumeMap" },
    ]);

    for (const proposal of proposals!) {
      const parsed = EditProposalSchema.parse(proposal);
      expect(parsed.status).toBe("pending");
      expect(parsed.baseRef).toEqual({ kind: "bible", revision: 7 });
      expect(parsed.segments).toHaveLength(1);
      const seg = parsed.segments[0]!;
      expect(seg.status).toBe("pending");
      expect(seg.anchor.before).toBe("");
      expect(seg.anchor.after).toBe("");
      const section = (parsed.target as { section: BibleEditSection }).section;
      expect(seg.anchor.oldText).toBe(current[section]);
      expect(seg.newText).toBe(desired[section]);
    }
  });

  it("covers Codex-projected roles / bookRules / pendingHooks changes", () => {
    const current = bible({
      roles: "---ROLE---\nname: 沈\n---CONTENT---\nold\n",
      bookRules: "genreLock:\n  primary: 旧\n",
      pendingHooks: "| hook_id |\n| H001 |\n",
    });
    const desired = bible({
      roles: "---ROLE---\nname: 沈\n---CONTENT---\nnew\n",
      bookRules: "genreLock:\n  primary: 新\n",
      pendingHooks: "| hook_id |\n| H001 |\n| H002 |\n",
    });

    const proposals = buildArchitectBibleProposals({
      bookId: "book-codex",
      chapter: 3,
      baseRevision: 1,
      current,
      desired,
      idPrefix: "codex-proj:",
      createdAt: TS,
    });

    expect(proposals!.map((p) => (p.target as { section: string }).section)).toEqual([
      "roles",
      "bookRules",
      "pendingHooks",
    ]);

    for (const proposal of proposals!) {
      EditProposalSchema.parse(proposal);
      const section = (proposal.target as { section: BibleEditSection }).section;
      expect(proposal.segments[0]!.anchor.oldText).toBe(current[section]);
      expect(proposal.segments[0]!.newText).toBe(desired[section]);
      expect(proposal.id).toBe(`codex-proj:${section}`);
      expect(proposal.segments[0]!.id).toBe(`codex-proj:${section}:full`);
    }
  });

  it("returns null when all five sections are unchanged", () => {
    const projection = bible();
    expect(
      buildArchitectBibleProposals({
        bookId: "book-1",
        chapter: 1,
        baseRevision: 0,
        current: projection,
        desired: { ...projection },
        createdAt: TS,
      }),
    ).toBeNull();
  });

  it("can restrict proposals to canonical narrative document sections", () => {
    const proposals = buildArchitectBibleProposals({
      bookId: "book-1",
      chapter: 2,
      baseRevision: 1,
      current: bible(),
      desired: bible({
        storyFrame: "SF-2",
        roles: "Codex projection changed",
        pendingHooks: "Codex hooks changed",
      }),
      sections: ["storyFrame", "volumeMap"],
      createdAt: TS,
    });
    expect(proposals?.map((proposal) => proposal.target)).toEqual([
      { kind: "bible", section: "storyFrame" },
    ]);
  });

  it("preserves exact current/desired bytes including whitespace", () => {
    const current = bible({ roles: "  keep-spaces\n\t" });
    const desired = bible({ roles: "  keep-spaces\n\tchanged" });
    const proposals = buildArchitectBibleProposals({
      bookId: "book-1",
      chapter: 4,
      baseRevision: 2,
      current,
      desired,
      idPrefix: "ws:",
      createdAt: TS,
    });
    const seg = proposals![0]!.segments[0]!;
    expect(seg.anchor.oldText).toBe("  keep-spaces\n\t");
    expect(seg.newText).toBe("  keep-spaces\n\tchanged");
  });

  it("fails when chapter < 1", () => {
    expect(() =>
      buildArchitectBibleProposals({
        bookId: "book-1",
        chapter: 0,
        baseRevision: 1,
        current: bible(),
        desired: bible({ storyFrame: "x" }),
        createdAt: TS,
      }),
    ).toThrow(ArchitectBibleProposalError);
    expect(() =>
      buildArchitectBibleProposals({
        bookId: "book-1",
        chapter: 0,
        baseRevision: 1,
        current: bible(),
        desired: bible({ storyFrame: "x" }),
        createdAt: TS,
      }),
    ).toThrow(/chapter/i);
  });

  it("uses deterministic ids across reruns", () => {
    const current = bible();
    const desired = bible({ storyFrame: "SF-2", pendingHooks: "HOOKS-2" });
    const a = buildArchitectBibleProposals({
      bookId: "b",
      chapter: 9,
      baseRevision: 3,
      current,
      desired,
      idPrefix: "d:",
      createdAt: TS,
    });
    const b = buildArchitectBibleProposals({
      bookId: "b",
      chapter: 9,
      baseRevision: 3,
      current,
      desired,
      idPrefix: "d:",
      createdAt: TS,
    });
    expect(a!.map((p) => p.id)).toEqual(b!.map((p) => p.id));
    expect(a!.map((p) => p.id)).toEqual(["d:storyFrame", "d:pendingHooks"]);
  });
});
