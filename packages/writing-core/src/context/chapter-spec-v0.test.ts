import { describe, expect, it } from "vitest";

import {
  ChapterSpecV0Error,
  buildOutlineConstrainCandidateV0,
} from "../index.js";

function expectCode(action: () => unknown, code: string): void {
  try {
    action();
    throw new Error("Expected action to fail");
  } catch (error) {
    expect(error).toBeInstanceOf(ChapterSpecV0Error);
    expect((error as ChapterSpecV0Error).code).toBe(code);
  }
}

describe("ChapterSpec outline adapter", () => {
  it("emits only explicit conservative CONSTRAIN uses in requested order", () => {
    const result = buildOutlineConstrainCandidateV0({
      beatId: "beat-1",
      required: true,
      codexLinkIds: ["link-2", "link-1"],
      links: [
        { linkId: "link-1", beatId: "beat-1", entityId: "entity-1" },
        { linkId: "link-2", beatId: "beat-1", entityId: "entity-2" },
      ],
      catalogEntities: [
        { entityId: "entity-1", supportedProfiles: ["CONSTRAIN"] },
        { entityId: "entity-2", supportedProfiles: ["CONSTRAIN", "MENTION"] },
      ],
    });

    expect(result.dependency.codexUseIds).toEqual(["outline:link-2", "outline:link-1"]);
    expect(result.codexUses.map((use) => [use.profile, use.surfaceIntent])).toEqual([
      ["CONSTRAIN", "NONE"],
      ["CONSTRAIN", "NONE"],
    ]);
    expect(result.codexUses.every((use) => use.required)).toBe(true);
  });

  it("fails closed for missing, ambiguous, foreign-beat, and unsupported links", () => {
    expectCode(() => buildOutlineConstrainCandidateV0({
      beatId: "beat-1",
      required: false,
      codexLinkIds: ["missing"],
      links: [],
      catalogEntities: [],
    }), "UNRESOLVED_REF");

    expectCode(() => buildOutlineConstrainCandidateV0({
      beatId: "beat-1",
      required: false,
      codexLinkIds: ["link-1"],
      links: [
        { linkId: "link-1", beatId: "beat-1", entityId: "entity-1" },
        { linkId: "link-1", beatId: "beat-1", entityId: "entity-1" },
      ],
      catalogEntities: [{ entityId: "entity-1", supportedProfiles: ["CONSTRAIN"] }],
    }), "CONTRACT_EDGE_MISMATCH");

    expectCode(() => buildOutlineConstrainCandidateV0({
      beatId: "beat-1",
      required: false,
      codexLinkIds: ["link-1"],
      links: [{ linkId: "link-1", beatId: "beat-2", entityId: "entity-1" }],
      catalogEntities: [{ entityId: "entity-1", supportedProfiles: ["CONSTRAIN"] }],
    }), "CONTRACT_EDGE_MISMATCH");

    expectCode(() => buildOutlineConstrainCandidateV0({
      beatId: "beat-1",
      required: false,
      codexLinkIds: ["link-1"],
      links: [{ linkId: "link-1", beatId: "beat-1", entityId: "entity-1" }],
      catalogEntities: [{ entityId: "entity-1", supportedProfiles: ["MENTION"] }],
    }), "UNSUPPORTED_CANON_CONSTRAINT");
  });
});
