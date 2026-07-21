import { describe, expect, it } from "vitest";
import type { CodexEntry, CodexMutationIntent } from "@muses/writing-contracts";
import {
  CodexProposalResolutionError,
  planCodexProposalFieldResolution,
} from "./codex-proposal-resolution.js";

const TS = "2026-01-01T00:00:00.000Z";

function char(
  version: number,
  location: string,
  overrides: Partial<CodexEntry> = {},
): CodexEntry {
  return {
    id: "codex:character:lin",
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
    ...overrides,
  } as CodexEntry;
}

function updateIntent(
  expectedVersion: number,
  baseVersion: number,
  location: string,
): Extract<CodexMutationIntent, { action: "update" }> {
  return {
    action: "update",
    id: "codex:character:lin",
    kind: "character",
    expectedVersion,
    baseVersion,
    patch: {
      kind: "character",
      ops: [
        {
          op: "set",
          field: "data.currentLocation",
          value: location,
        },
      ],
    },
    evidence: {
      note: "entered city",
      refs: ["locationChanges/0"],
      field: "data.currentLocation",
      base: "旧京",
      proposed: location,
    },
    sourceChapter: 5,
  };
}

describe("planCodexProposalFieldResolution", () => {
  it("rebases apply when path unchanged despite unrelated version bump", () => {
    const base = char(1, "旧京");
    // unrelated bump: version 3 but location still 旧京
    const current = char(3, "旧京");
    const intent = updateIntent(1, 1, "皇城");

    const r = planCodexProposalFieldResolution({ current, base, intent });
    expect(r.status).toBe("apply");
    if (r.status === "apply") {
      expect(r.rebased).toBe(true);
      expect(r.intent.expectedVersion).toBe(3);
      expect(r.intent.baseVersion).toBe(1);
      expect(r.intent.patch.ops).toEqual([
        { op: "set", field: "data.currentLocation", value: "皇城" },
      ]);
    }
  });

  it("noop when current already equals proposed (no version-bump intent)", () => {
    const base = char(1, "旧京");
    const current = char(2, "皇城");
    const intent = updateIntent(1, 1, "皇城");

    const r = planCodexProposalFieldResolution({ current, base, intent });
    expect(r.status).toBe("noop");
    if (r.status === "noop") {
      expect(r.reason).toBe("current_equals_proposed");
      expect(r.path).toBe("data.currentLocation");
      expect(r.value).toBe("皇城");
    }
  });

  it("conflict when both current and proposed diverge from base on path", () => {
    const base = char(1, "旧京");
    const current = char(2, "南巷"); // someone else moved location
    const intent = updateIntent(1, 1, "皇城");

    const r = planCodexProposalFieldResolution({ current, base, intent });
    expect(r.status).toBe("conflict");
    if (r.status === "conflict") {
      expect(r.path).toBe("data.currentLocation");
      expect(r.base).toBe("旧京");
      expect(r.current).toBe("南巷");
      expect(r.proposed).toBe("皇城");
      expect(r.reason).toBe("divergent_path_edit");
    }
  });

  it("edit-then-accept produces update intent with current.version as expectedVersion", () => {
    const base = char(1, "旧京");
    const current = char(4, "南巷");
    const intent = updateIntent(1, 1, "皇城");

    const r = planCodexProposalFieldResolution({
      current,
      base,
      intent,
      editedProposed: "皇城内城",
    });
    expect(r.status).toBe("apply");
    if (r.status === "apply") {
      expect(r.intent.expectedVersion).toBe(4);
      expect(r.intent.patch.ops[0]).toEqual({
        op: "set",
        field: "data.currentLocation",
        value: "皇城内城",
      });
      expect(r.intent.evidence.proposed).toBe("皇城内城");
      expect(r.rebased).toBe(true);
    }
  });

  it("edit-then-accept that matches current is noop", () => {
    const base = char(1, "旧京");
    const current = char(2, "皇城内城");
    const intent = updateIntent(1, 1, "皇城");
    const r = planCodexProposalFieldResolution({
      current,
      base,
      intent,
      editedProposed: "皇城内城",
    });
    expect(r.status).toBe("noop");
  });

  it("fail-closed on missing/malformed base/current/path", () => {
    const base = char(1, "旧京");
    const current = char(1, "旧京");
    const intent = updateIntent(1, 1, "皇城");

    expect(() =>
      planCodexProposalFieldResolution({
        current: null as never,
        base,
        intent,
      }),
    ).toThrow(CodexProposalResolutionError);

    expect(() =>
      planCodexProposalFieldResolution({
        current,
        base: null as never,
        intent,
      }),
    ).toThrow(/base entry is required/);

    expect(() =>
      planCodexProposalFieldResolution({
        current,
        base,
        intent: {
          ...intent,
          id: "codex:character:other",
        },
      }),
    ).toThrow(/must match intent\.id/);

    expect(() =>
      planCodexProposalFieldResolution({
        current,
        base,
        intent: {
          ...intent,
          patch: { kind: "character", ops: [] },
        },
      }),
    ).toThrow(/exactly one patch op/);

    expect(() =>
      planCodexProposalFieldResolution({
        current,
        base,
        intent: {
          ...intent,
          patch: {
            kind: "character",
            ops: [
              { op: "set", field: "data.currentLocation", value: "a" },
              { op: "set", field: "data.currentState", value: "b" },
            ],
          },
        },
      }),
    ).toThrow(/exactly one patch op/);

    expect(() =>
      planCodexProposalFieldResolution({
        current,
        base,
        intent: {
          action: "archive",
          id: "codex:character:lin",
          kind: "character",
          expectedVersion: 1,
          baseVersion: 1,
          evidence: { note: "x", refs: ["a"] },
          sourceChapter: 1,
        } as never,
      }),
    ).toThrow(/only update intents/);
  });

  it("rejects a snapshot that is not the intent baseVersion", () => {
    expect(() =>
      planCodexProposalFieldResolution({
        base: char(2, "南巷"),
        current: char(3, "南巷"),
        intent: updateIntent(1, 1, "皇城"),
      }),
    ).toThrow(/base\.version 2 must equal intent\.baseVersion 1/);
  });

  it("validates edited values against the typed patch schema", () => {
    expect(() =>
      planCodexProposalFieldResolution({
        base: char(1, "旧京"),
        current: char(2, "南巷"),
        intent: updateIntent(1, 1, "皇城"),
        editedProposed: { not: "a location" },
      }),
    ).toThrow(/invalid/i);
  });

  it("resolves appendUnique and unset without narrowing proposals to set", () => {
    const base = char(1, "旧京", {
      data: {
        ...char(1, "旧京").data,
        weaknesses: ["急躁"],
      },
    });
    const appendIntent: Extract<CodexMutationIntent, { action: "update" }> = {
      ...updateIntent(1, 1, "皇城"),
      patch: {
        kind: "character",
        ops: [{ op: "appendUnique", field: "data.weaknesses", value: "轻信" }],
      },
      evidence: {
        note: "observed weakness",
        refs: ["characterActions/0"],
        field: "data.weaknesses",
      },
    };
    const append = planCodexProposalFieldResolution({ current: base, base, intent: appendIntent });
    expect(append.status).toBe("apply");
    if (append.status === "apply") {
      expect(append.intent.patch.ops[0]).toEqual({
        op: "appendUnique",
        field: "data.weaknesses",
        value: "轻信",
      });
    }

    const unsetIntent: Extract<CodexMutationIntent, { action: "update" }> = {
      ...updateIntent(1, 1, "皇城"),
      patch: {
        kind: "character",
        ops: [{ op: "unset", field: "data.currentLocation" }],
      },
      evidence: {
        note: "location unknown",
        refs: ["locationChanges/0"],
        field: "data.currentLocation",
      },
    };
    const unset = planCodexProposalFieldResolution({ current: base, base, intent: unsetIntent });
    expect(unset.status).toBe("apply");
    if (unset.status === "apply") {
      expect(unset.intent.patch.ops[0]).toEqual({
        op: "unset",
        field: "data.currentLocation",
      });
    }
  });

  it("appendUnique applies despite sibling unique values landing since base (no false 3-way conflict)", () => {
    const base = char(1, "旧京", {
      data: {
        ...char(1, "旧京").data,
        knownInfo: ["A"],
      },
    });
    const current = char(2, "旧京", {
      data: {
        ...char(2, "旧京").data,
        knownInfo: ["A", "B"],
      },
    });
    const intent: Extract<CodexMutationIntent, { action: "update" }> = {
      ...updateIntent(1, 1, "皇城"),
      patch: {
        kind: "character",
        ops: [{ op: "appendUnique", field: "data.knownInfo", value: "C" }],
      },
      evidence: {
        note: "learned C",
        refs: ["characterActions/0"],
        field: "data.knownInfo",
      },
    };
    const r = planCodexProposalFieldResolution({ current, base, intent });
    expect(r.status).toBe("apply");
    if (r.status === "apply") {
      expect(r.rebased).toBe(true);
      expect(r.intent.expectedVersion).toBe(2);
      expect(r.intent.patch.ops[0]).toEqual({
        op: "appendUnique",
        field: "data.knownInfo",
        value: "C",
      });
    }
  });

  it("appendUnique still noops when current already holds the unique value after sibling growth", () => {
    const base = char(1, "旧京", {
      data: {
        ...char(1, "旧京").data,
        knownInfo: ["A"],
      },
    });
    const current = char(2, "旧京", {
      data: {
        ...char(2, "旧京").data,
        knownInfo: ["A", "B", "C"],
      },
    });
    const intent: Extract<CodexMutationIntent, { action: "update" }> = {
      ...updateIntent(1, 1, "皇城"),
      patch: {
        kind: "character",
        ops: [{ op: "appendUnique", field: "data.knownInfo", value: "C" }],
      },
      evidence: {
        note: "learned C",
        refs: ["characterActions/0"],
        field: "data.knownInfo",
      },
    };
    const r = planCodexProposalFieldResolution({ current, base, intent });
    expect(r.status).toBe("noop");
  });

  it("appendUnique conflicts when current deleted a base element (not sibling append)", () => {
    const base = char(1, "旧京", {
      data: {
        ...char(1, "旧京").data,
        knownInfo: ["A", "B"],
      },
    });
    const current = char(2, "旧京", {
      data: {
        ...char(2, "旧京").data,
        knownInfo: ["A"],
      },
    });
    const intent: Extract<CodexMutationIntent, { action: "update" }> = {
      ...updateIntent(1, 1, "皇城"),
      patch: {
        kind: "character",
        ops: [{ op: "appendUnique", field: "data.knownInfo", value: "C" }],
      },
      evidence: {
        note: "learned C",
        refs: ["characterActions/0"],
        field: "data.knownInfo",
      },
    };
    const r = planCodexProposalFieldResolution({ current, base, intent });
    expect(r.status).toBe("conflict");
    if (r.status === "conflict") {
      expect(r.reason).toBe("divergent_path_edit");
      expect(r.base).toEqual(["A", "B"]);
      expect(r.current).toEqual(["A"]);
      expect(r.proposed).toEqual(["A", "B", "C"]);
    }
  });

  it("appendUnique conflicts when current reordered base elements", () => {
    const base = char(1, "旧京", {
      data: {
        ...char(1, "旧京").data,
        knownInfo: ["A", "B"],
      },
    });
    const current = char(2, "旧京", {
      data: {
        ...char(2, "旧京").data,
        knownInfo: ["B", "A"],
      },
    });
    const intent: Extract<CodexMutationIntent, { action: "update" }> = {
      ...updateIntent(1, 1, "皇城"),
      patch: {
        kind: "character",
        ops: [{ op: "appendUnique", field: "data.knownInfo", value: "C" }],
      },
      evidence: {
        note: "learned C",
        refs: ["characterActions/0"],
        field: "data.knownInfo",
      },
    };
    const r = planCodexProposalFieldResolution({ current, base, intent });
    expect(r.status).toBe("conflict");
    if (r.status === "conflict") {
      expect(r.reason).toBe("divergent_path_edit");
    }
  });

  it("applies without rebase flag when expectedVersion already matches current", () => {
    const base = char(2, "旧京");
    const current = char(2, "旧京");
    const intent = updateIntent(2, 2, "皇城");
    const r = planCodexProposalFieldResolution({ current, base, intent });
    expect(r.status).toBe("apply");
    if (r.status === "apply") {
      expect(r.rebased).toBe(false);
      expect(r.intent.expectedVersion).toBe(2);
    }
  });
});
