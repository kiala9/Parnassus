import { describe, expect, it } from "vitest";
import type {
  CodexChangeProposal,
  CodexEntry,
  CodexMutationIntent,
} from "@muses/writing-contracts";
import {
  planCodexProposalDecision,
  CodexProposalReviewPlanError,
} from "./codex-proposal-review-plan.js";

const TS = "2026-01-01T00:00:00.000Z";

function char(
  id: string,
  version: number,
  location: string,
): CodexEntry {
  return {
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
  } as CodexEntry;
}

function proposal(
  intents: CodexMutationIntent[],
  status: "pending" | "conflict" = "pending",
): CodexChangeProposal {
  return {
    id: "prop-1",
    bookId: "book:1",
    status,
    createdAt: TS,
    intents,
    fieldDeltas: [],
    generatedBy: { agent: "architect" },
  };
}

function updateLoc(
  id: string,
  baseVersion: number,
  location: string,
): CodexMutationIntent {
  return {
    action: "update",
    id,
    kind: "character",
    expectedVersion: baseVersion,
    baseVersion,
    patch: {
      kind: "character",
      ops: [{ op: "set", field: "data.currentLocation", value: location }],
    },
    evidence: { note: "moved", refs: ["locationChanges/0"] },
    sourceChapter: 3,
  };
}

function updateState(
  id: string,
  baseVersion: number,
  state: string,
): CodexMutationIntent {
  return {
    action: "update",
    id,
    kind: "character",
    expectedVersion: baseVersion,
    baseVersion,
    patch: {
      kind: "character",
      ops: [{ op: "set", field: "data.currentState", value: state }],
    },
    evidence: { note: "state", refs: ["physicalState/0"] },
    sourceChapter: 3,
  };
}

describe("planCodexProposalDecision", () => {
  it("applies multi-op same entry merged into one update; rebases on unrelated bump", () => {
    const base = char("codex:character:lin", 1, "旧京");
    const current = char("codex:character:lin", 4, "旧京"); // unrelated bumps
    const multi: CodexMutationIntent = {
      action: "update",
      id: base.id,
      kind: "character",
      expectedVersion: 1,
      baseVersion: 1,
      patch: {
        kind: "character",
        ops: [
          { op: "set", field: "data.currentLocation", value: "皇城" },
          { op: "set", field: "data.currentState", value: "负伤" },
        ],
      },
      evidence: { note: "both", refs: ["a/0", "b/0"] },
      sourceChapter: 5,
    };

    const plan = planCodexProposalDecision({
      proposal: proposal([multi]),
      currentEntries: [current],
      baseByIntentIndex: [base],
    });

    expect(plan.status).toBe("applied");
    expect(plan.intents).toHaveLength(1);
    expect(plan.intents[0]?.action).toBe("update");
    if (plan.intents[0]?.action === "update") {
      expect(plan.intents[0].expectedVersion).toBe(4);
      expect(plan.intents[0].patch.ops).toHaveLength(2);
      expect(
        plan.intents[0].patch.ops.map((o) => o.field).sort(),
      ).toEqual(["data.currentLocation", "data.currentState"]);
    }
    expect(plan.fieldRows).toHaveLength(2);
    expect(plan.conflicts).toEqual([]);
  });

  it("noop when current already equals proposed", () => {
    const base = char("codex:character:lin", 1, "旧京");
    const current = char("codex:character:lin", 2, "皇城");
    const plan = planCodexProposalDecision({
      proposal: proposal([updateLoc(base.id, 1, "皇城")]),
      currentEntries: [current],
      baseByIntentIndex: [base],
    });
    expect(plan.status).toBe("noop");
    expect(plan.intents).toEqual([]);
  });

  it("conflict when path diverged; zero intents", () => {
    const base = char("codex:character:lin", 1, "旧京");
    const current = char("codex:character:lin", 2, "南巷");
    const plan = planCodexProposalDecision({
      proposal: proposal([updateLoc(base.id, 1, "皇城")]),
      currentEntries: [current],
      baseByIntentIndex: [base],
    });
    expect(plan.status).toBe("conflict");
    expect(plan.intents).toEqual([]);
    expect(plan.conflicts.length).toBeGreaterThan(0);
  });

  it("edit-then-accept uses current.version", () => {
    const base = char("codex:character:lin", 1, "旧京");
    const current = char("codex:character:lin", 3, "旧京");
    const plan = planCodexProposalDecision({
      proposal: proposal([updateLoc(base.id, 1, "皇城")]),
      currentEntries: [current],
      baseByIntentIndex: [base],
      edits: [
        {
          intentIndex: 0,
          field: "data.currentLocation",
          kind: "set",
          value: "皇城内城",
        },
      ],
    });
    expect(plan.status).toBe("applied");
    if (plan.intents[0]?.action === "update") {
      expect(plan.intents[0].expectedVersion).toBe(3);
      expect(plan.intents[0].patch.ops[0]).toMatchObject({
        field: "data.currentLocation",
        value: "皇城内城",
      });
    }
  });

  it("shows append-unique proposed as the final field value", () => {
    const base = char("codex:character:lin", 1, "旧京");
    const withKnown = {
      ...base,
      data: { ...base.data, knownInfo: ["旧知"] },
    } as CodexEntry;
    const intent: CodexMutationIntent = {
      action: "update",
      id: base.id,
      kind: "character",
      expectedVersion: 1,
      baseVersion: 1,
      patch: {
        kind: "character",
        ops: [{ op: "appendUnique", field: "data.knownInfo", value: "新知" }],
      },
      evidence: { note: "learned", refs: ["informationFlow/0"] },
      sourceChapter: 3,
    };

    const plan = planCodexProposalDecision({
      proposal: proposal([intent]),
      currentEntries: [withKnown],
      baseByIntentIndex: [withKnown],
    });

    expect(plan.status).toBe("applied");
    expect(plan.fieldRows[0]?.proposed).toEqual(["旧知", "新知"]);
  });

  it("create accept forces status active; requires id; fails if exists", () => {
    const create: CodexMutationIntent = {
      action: "create",
      expectedVersion: null,
      entry: {
        id: "codex:character:new",
        kind: "character",
        name: "新角",
        status: "draft",
        source: "architect",
        sourceChapter: 1,
        data: {
          role: "minor",
          knownInfo: [],
          unknownInfo: [],
          behavioralConstraints: [],
        },
      },
      evidence: { note: "new", refs: ["x/0"] },
      sourceChapter: 1,
    };
    const ok = planCodexProposalDecision({
      proposal: proposal([create]),
      currentEntries: [],
      baseByIntentIndex: [null],
    });
    expect(ok.status).toBe("applied");
    expect(ok.intents[0]?.action).toBe("create");
    if (ok.intents[0]?.action === "create") {
      expect(ok.intents[0].entry.status).toBe("active");
    }

    const exists = planCodexProposalDecision({
      proposal: proposal([create]),
      currentEntries: [char("codex:character:new", 1, "x")],
      baseByIntentIndex: [null],
    });
    expect(exists.status).toBe("conflict");
  });

  it("archive only when current.version equals baseVersion", () => {
    const base = char("codex:character:lin", 2, "旧京");
    const archive: CodexMutationIntent = {
      action: "archive",
      id: base.id,
      kind: "character",
      expectedVersion: 2,
      baseVersion: 2,
      evidence: { note: "gone", refs: ["x/0"] },
      sourceChapter: 4,
    };
    const ok = planCodexProposalDecision({
      proposal: proposal([archive]),
      currentEntries: [char(base.id, 2, "旧京")],
      baseByIntentIndex: [base],
    });
    expect(ok.status).toBe("applied");

    const bumped = planCodexProposalDecision({
      proposal: proposal([archive]),
      currentEntries: [char(base.id, 5, "旧京")],
      baseByIntentIndex: [base],
    });
    expect(bumped.status).toBe("conflict");
  });

  it("fails on create+update same id and duplicate paths", () => {
    const create: CodexMutationIntent = {
      action: "create",
      expectedVersion: null,
      entry: {
        id: "codex:character:lin",
        kind: "character",
        name: "林",
        status: "draft",
        source: "architect",
        sourceChapter: 1,
        data: {
          role: "minor",
          knownInfo: [],
          unknownInfo: [],
          behavioralConstraints: [],
        },
      },
      evidence: { note: "c", refs: ["a/0"] },
      sourceChapter: 1,
    };
    expect(() =>
      planCodexProposalDecision({
        proposal: proposal([
          create,
          updateLoc("codex:character:lin", 1, "x"),
        ]),
        currentEntries: [],
        baseByIntentIndex: [null, null],
      }),
    ).toThrow(/create\+update|collides/);

    expect(() =>
      planCodexProposalDecision({
        proposal: proposal([
          updateLoc("codex:character:lin", 1, "a"),
          updateLoc("codex:character:lin", 1, "b"),
        ]),
        currentEntries: [char("codex:character:lin", 1, "旧京")],
        baseByIntentIndex: [
          char("codex:character:lin", 1, "旧京"),
          char("codex:character:lin", 1, "旧京"),
        ],
      }),
    ).toThrow(/duplicate path/);
  });

  it("requires an archive intent instead of update status=archived", () => {
    const base = char("codex:character:lin", 1, "旧京");
    const current = char(base.id, 4, "旧京");
    const disguisedArchive: CodexMutationIntent = {
      action: "update",
      id: base.id,
      kind: "character",
      expectedVersion: 1,
      baseVersion: 1,
      patch: {
        kind: "character",
        ops: [{ op: "set", field: "status", value: "archived" }],
      },
      evidence: { note: "gone", refs: ["x/0"] },
      sourceChapter: 4,
    };

    expect(() =>
      planCodexProposalDecision({
        proposal: proposal([disguisedArchive]),
        currentEntries: [current],
        baseByIntentIndex: [base],
      }),
    ).toThrow(/use an archive intent/);

    const editableStatus: CodexMutationIntent = {
      ...disguisedArchive,
      patch: {
        kind: "character",
        ops: [{ op: "set", field: "status", value: "draft" }],
      },
    };
    expect(() =>
      planCodexProposalDecision({
        proposal: proposal([editableStatus]),
        currentEntries: [current],
        baseByIntentIndex: [base],
        edits: [
          {
            intentIndex: 0,
            field: "status",
            kind: "set",
            value: "archived",
          },
        ],
      }),
    ).toThrow(/use an archive intent/);
  });

  it("rejects parent/child patch paths instead of reordering their semantics", () => {
    const base = char("codex:character:lin", 1, "旧京");
    const overlapping: CodexMutationIntent = {
      action: "update",
      id: base.id,
      kind: "character",
      expectedVersion: 1,
      baseVersion: 1,
      patch: {
        kind: "character",
        ops: [
          {
            op: "set",
            field: "data.growthArc.currentStage",
            value: "觉醒",
          },
          {
            op: "set",
            field: "data.growthArc",
            value: {
              initialFlaw: "轻信",
              currentStage: "怀疑",
              milestoneChapters: [3],
            },
          },
        ],
      },
      evidence: { note: "growth", refs: ["growth/0"] },
      sourceChapter: 4,
    };

    expect(() =>
      planCodexProposalDecision({
        proposal: proposal([overlapping]),
        currentEntries: [base],
        baseByIntentIndex: [base],
      }),
    ).toThrow(/overlapping paths/);
  });

  it.each(["archive-first", "update-first"] as const)(
    "rejects archive and update targeting the same entry (%s)",
    (order) => {
      const base = char("codex:character:lin", 1, "旧京");
      const archive: CodexMutationIntent = {
        action: "archive",
        id: base.id,
        kind: "character",
        expectedVersion: 1,
        baseVersion: 1,
        evidence: { note: "gone", refs: ["x/0"] },
        sourceChapter: 4,
      };
      const update = updateLoc(base.id, 1, "皇城");
      const intents = order === "archive-first" ? [archive, update] : [update, archive];

      expect(() =>
        planCodexProposalDecision({
          proposal: proposal(intents),
          currentEntries: [base],
          baseByIntentIndex: [base, base],
        }),
      ).toThrow(/collides with/);
    },
  );

  it("bad baseline fails loud", () => {
    const base = char("codex:character:lin", 1, "旧京");
    expect(() =>
      planCodexProposalDecision({
        proposal: proposal([updateLoc(base.id, 1, "皇城")]),
        currentEntries: [char(base.id, 1, "旧京")],
        baseByIntentIndex: [],
      }),
    ).toThrow(CodexProposalReviewPlanError);
  });

  it("multi-intent: one conflict zeros whole batch", () => {
    const baseA = char("codex:character:a", 1, "旧京");
    const baseB = char("codex:character:b", 1, "旧京");
    const plan = planCodexProposalDecision({
      proposal: proposal([
        updateLoc(baseA.id, 1, "皇城"),
        updateLoc(baseB.id, 1, "南巷"),
      ]),
      currentEntries: [
        char(baseA.id, 1, "旧京"),
        char(baseB.id, 2, "西市"), // diverged
      ],
      baseByIntentIndex: [baseA, baseB],
    });
    expect(plan.status).toBe("conflict");
    expect(plan.intents).toEqual([]);
  });

  it("edits fail-closed: bad index/field/create target/set without value", () => {
    const base = char("codex:character:lin", 1, "旧京");
    const current = char("codex:character:lin", 1, "旧京");
    const create: CodexMutationIntent = {
      action: "create",
      expectedVersion: null,
      entry: {
        id: "codex:character:new",
        kind: "character",
        name: "新",
        status: "draft",
        source: "architect",
        sourceChapter: 1,
        data: {
          role: "minor",
          knownInfo: [],
          unknownInfo: [],
          behavioralConstraints: [],
        },
      },
      evidence: { note: "c", refs: ["a/0"] },
      sourceChapter: 1,
    };

    expect(() =>
      planCodexProposalDecision({
        proposal: proposal([updateLoc(base.id, 1, "皇城")]),
        currentEntries: [current],
        baseByIntentIndex: [base],
        edits: [{ intentIndex: -1, field: "data.currentLocation", kind: "set", value: "x" }],
      }),
    ).toThrow(/intentIndex/);

    expect(() =>
      planCodexProposalDecision({
        proposal: proposal([updateLoc(base.id, 1, "皇城")]),
        currentEntries: [current],
        baseByIntentIndex: [base],
        edits: [{ intentIndex: 0, field: "data.notAField", kind: "set", value: "x" }],
      }),
    ).toThrow(/not an op/);

    expect(() =>
      planCodexProposalDecision({
        proposal: proposal([create]),
        currentEntries: [],
        baseByIntentIndex: [null],
        edits: [{ intentIndex: 0, field: "name", kind: "set", value: "x" }],
      }),
    ).toThrow(/only update intents/);

    // set without explicit value property → throw (not silent unset)
    expect(() =>
      planCodexProposalDecision({
        proposal: proposal([updateLoc(base.id, 1, "皇城")]),
        currentEntries: [current],
        baseByIntentIndex: [base],
        edits: [
          { intentIndex: 0, field: "data.currentLocation", kind: "set" } as {
            intentIndex: number;
            field: string;
            kind: "set";
          },
        ],
      }),
    ).toThrow(/requires explicit value/);

    expect(() =>
      planCodexProposalDecision({
        proposal: proposal([updateLoc(base.id, 1, "皇城")]),
        currentEntries: [current],
        baseByIntentIndex: [base],
        edits: [
          {
            intentIndex: 0,
            field: "data.currentLocation",
            kind: "set",
            value: undefined,
          },
        ],
      }),
    ).toThrow(/requires explicit value/);

    expect(() =>
      planCodexProposalDecision({
        proposal: proposal([updateLoc(base.id, 1, "皇城")]),
        currentEntries: [current],
        baseByIntentIndex: [base],
        edits: [
          {
            intentIndex: 0,
            field: "data.currentLocation",
            kind: "unset",
            value: "北城",
          } as unknown as {
            intentIndex: number;
            field: string;
            kind: "unset";
          },
        ],
      }),
    ).toThrow(/must not carry value/);
  });

  it("update missing current emits $entry fieldRow + conflict", () => {
    const base = char("codex:character:lin", 1, "旧京");
    const plan = planCodexProposalDecision({
      proposal: proposal([updateLoc(base.id, 1, "皇城")]),
      currentEntries: [],
      baseByIntentIndex: [base],
    });
    expect(plan.status).toBe("conflict");
    expect(plan.intents).toEqual([]);
    expect(plan.fieldRows.some((r) => r.field === "$entry" && r.outcome === "conflict")).toBe(
      true,
    );
    expect(plan.conflicts.some((c) => c.field === "$entry")).toBe(true);
  });
});
