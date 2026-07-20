import { describe, expect, it } from "vitest";
import {
  CodexChangeProposalSchema,
  type CodexChangeProposal,
} from "@muses/writing-contracts";
import {
  CodexProposalRewindError,
  planCodexProposalRewind,
} from "./codex-proposal-rewind.js";

const CREATED_AT = "2026-07-20T00:00:00.000Z";
const DECIDED_AT = "2026-07-20T12:00:00.000Z";

function proposal(
  id: string,
  sourceChapters: readonly number[],
  status: CodexChangeProposal["status"] = "pending",
): CodexChangeProposal {
  return CodexChangeProposalSchema.parse({
    id,
    bookId: "book:rewind",
    intents: sourceChapters.map((sourceChapter, index) => ({
      action: "create" as const,
      expectedVersion: null,
      entry: {
        kind: "glossary" as const,
        name: `术语-${id}-${index}`,
        data: { fields: { value: id } },
      },
      evidence: { note: `chapter ${sourceChapter}` },
      sourceChapter,
    })),
    status,
    createdAt: CREATED_AT,
  });
}

describe("planCodexProposalRewind", () => {
  it("supersedes a pending proposal sourced entirely after the target chapter", () => {
    const current = proposal("proposal-6", [6, 6]);

    const plan = planCodexProposalRewind({
      targetChapter: 5,
      current: [current],
      decidedAt: DECIDED_AT,
    });

    expect(plan.writes).toHaveLength(1);
    expect(plan.writes[0]).toMatchObject({
      id: current.id,
      status: "superseded",
      decidedAt: DECIDED_AT,
    });
    expect(CodexChangeProposalSchema.safeParse(plan.writes[0]).success).toBe(true);
  });

  it("retains pending proposals sourced at or below the target chapter", () => {
    const plan = planCodexProposalRewind({
      targetChapter: 5,
      current: [proposal("at-target", [5]), proposal("below-target", [4, 4])],
      decidedAt: DECIDED_AT,
    });

    expect(plan.writes).toEqual([]);
  });

  it.each(["applied", "rejected", "conflict", "superseded"] as const)(
    "leaves %s proposals untouched even when sourced after the target",
    (status) => {
      const current = proposal(`proposal-${status}`, [9], status);

      const plan = planCodexProposalRewind({
        targetChapter: 5,
        current: [current],
        decidedAt: DECIDED_AT,
      });

      expect(plan.writes).toEqual([]);
      expect(current.status).toBe(status);
    },
  );

  it("fails closed when a pending proposal spans multiple source chapters", () => {
    const current = proposal("proposal-mixed", [6, 7]);

    expect(() => planCodexProposalRewind({
      targetChapter: 5,
      current: [current],
      decidedAt: DECIDED_AT,
    })).toThrowError(expect.objectContaining<Partial<CodexProposalRewindError>>({
      code: "ambiguous_source_chapter",
    }));
  });

  it("returns writes in proposal-id order independent of input order", () => {
    const plan = planCodexProposalRewind({
      targetChapter: 5,
      current: [
        proposal("proposal-z", [8]),
        proposal("proposal-a", [6]),
        proposal("proposal-m", [7]),
      ],
      decidedAt: DECIDED_AT,
    });

    expect(plan.writes.map((write) => write.id)).toEqual([
      "proposal-a",
      "proposal-m",
      "proposal-z",
    ]);
  });

  it("does not mutate inputs and returns a deep-cloned write", () => {
    const current = proposal("proposal-clone", [6]);
    const before = structuredClone(current);

    const plan = planCodexProposalRewind({
      targetChapter: 5,
      current: [current],
      decidedAt: DECIDED_AT,
    });

    expect(current).toEqual(before);
    expect(plan.writes[0]).not.toBe(current);
    expect(plan.writes[0]!.intents).not.toBe(current.intents);
    expect(plan.writes[0]!.intents[0]).not.toBe(current.intents[0]);
  });

  it("schema-validates every proposal before planning", () => {
    const malformed = {
      ...proposal("valid-before-corruption", [2], "applied"),
      id: "",
    } as CodexChangeProposal;

    expect(() => planCodexProposalRewind({
      targetChapter: 5,
      current: [malformed],
      decidedAt: DECIDED_AT,
    })).toThrowError(expect.objectContaining<Partial<CodexProposalRewindError>>({
      code: "malformed_proposal",
    }));
  });
});
