import { describe, expect, it } from "vitest";
import type {
  CodexEntry,
  CodexMutationIntent,
  ReconcilerCodexEmission,
} from "@muses/writing-contracts";
import {
  planReconciliationPolicy,
  ReconciliationPolicyPlanError,
} from "./reconciliation-policy-plan.js";

const TS = "2026-01-01T00:00:00.000Z";
const CREATED = "2026-07-19T16:00:00.000Z";
const evidence = { note: "chapter quote", refs: ["characterActions/0"] };

function char(
  id: string,
  location: string,
  version = 1,
  extra: Partial<CodexEntry["data"]> = {},
): CodexEntry {
  return {
    id,
    kind: "character",
    name: id.split(":").pop() ?? id,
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
      knownInfo: ["旧伤"],
      unknownInfo: ["SECRET"],
      behavioralConstraints: [],
      currentLocation: location,
      currentState: "正常",
      growthArc: {
        initialFlaw: "执念",
        currentStage: "初醒",
        milestoneChapters: [1],
      },
      ...extra,
    },
  } as CodexEntry;
}

function updateLocation(
  id: string,
  location: string,
  version = 1,
  sourceChapter = 5,
): CodexMutationIntent {
  return {
    action: "update",
    id,
    kind: "character",
    expectedVersion: version,
    baseVersion: version,
    patch: {
      kind: "character",
      ops: [{ op: "set", field: "data.currentLocation", value: location }],
    },
    evidence,
    sourceChapter,
  };
}

function updateKnown(
  id: string,
  value: string,
  version = 1,
  sourceChapter = 5,
): CodexMutationIntent {
  return {
    action: "update",
    id,
    kind: "character",
    expectedVersion: version,
    baseVersion: version,
    patch: {
      kind: "character",
      ops: [{ op: "appendUnique", field: "data.knownInfo", value }],
    },
    evidence: { note: "learned", refs: ["informationFlow/0"] },
    sourceChapter,
  };
}

function updateMotivation(id: string, version = 1): CodexMutationIntent {
  return {
    action: "update",
    id,
    kind: "character",
    expectedVersion: version,
    baseVersion: version,
    patch: {
      kind: "character",
      ops: [
        {
          op: "set",
          field: "data.motivation",
          value: { surface: "查案", hidden: "复仇" },
        },
      ],
    },
    evidence: { note: "depth", refs: ["characterActions/1"] },
    sourceChapter: 5,
  };
}

function updateUnknown(id: string, version = 1): CodexMutationIntent {
  return {
    action: "update",
    id,
    kind: "character",
    expectedVersion: version,
    baseVersion: version,
    patch: {
      kind: "character",
      ops: [{ op: "appendUnique", field: "data.unknownInfo", value: "x" }],
    },
    evidence: { note: "lock", refs: ["characterActions/2"] },
    sourceChapter: 5,
  };
}

function emission(
  intents: CodexMutationIntent[],
  draftProposals: ReconcilerCodexEmission["draftProposals"] = [],
): ReconcilerCodexEmission {
  return { intents, draftProposals, diagnostics: [] };
}

function draftHook(bookId: string, name: string, id: string) {
  return {
    id,
    bookId,
    status: "pending" as const,
    createdAt: CREATED,
    intents: [
      {
        action: "create" as const,
        expectedVersion: null,
        entry: {
          kind: "hook" as const,
          name,
          status: "draft" as const,
          source: "reconciler" as const,
          sourceChapter: 5,
          data: {
            description: "新伏笔",
            type: "mystery",
            startChapter: 5,
          },
        },
        evidence: { note: "new", refs: ["plotThreadActivity/0"] },
        sourceChapter: 5,
      },
    ],
    fieldDeltas: [],
  };
}

describe("planReconciliationPolicy", () => {
  it("AUTO merges multi-path; same path+value dedupes; conflict on different values", () => {
    const entry = char("codex:character:lin", "旧京");
    const merged = planReconciliationPolicy({
      bookId: "book:1",
      createdAt: CREATED,
      entries: [entry],
      emission: emission([
        updateLocation(entry.id, "皇城"),
        updateKnown(entry.id, "朱印"),
      ]),
    });
    expect(merged.autoIntents).toHaveLength(1);
    if (merged.autoIntents[0]?.action === "update") {
      expect(
        merged.autoIntents[0].patch.ops.map((o) => o.field).sort(),
      ).toEqual(["data.currentLocation", "data.knownInfo"]);
    }

    const conflict = planReconciliationPolicy({
      bookId: "book:1",
      createdAt: CREATED,
      entries: [entry],
      emission: emission([
        updateLocation(entry.id, "皇城"),
        updateLocation(entry.id, "南巷"),
      ]),
    });
    expect(conflict.autoIntents).toEqual([]);
    expect(
      conflict.diagnostics.some((d) => d.code === "conflicting_candidate"),
    ).toBe(true);
  });

  it("AUTO sourceChapter mismatch → diagnostic, no auto intent", () => {
    const entry = char("codex:character:lin", "旧京");
    const plan = planReconciliationPolicy({
      bookId: "book:1",
      createdAt: CREATED,
      entries: [entry],
      emission: emission([
        updateLocation(entry.id, "皇城", 1, 5),
        updateKnown(entry.id, "朱印", 1, 7),
      ]),
    });
    expect(plan.autoIntents).toEqual([]);
    expect(
      plan.diagnostics.some((d) => d.message.includes("sourceChapter")),
    ).toBe(true);
  });

  it("PROPOSE unique per path; same path same value merges evidence", () => {
    const entry = char("codex:character:lin", "旧京");
    const a = updateMotivation(entry.id);
    const b: CodexMutationIntent = {
      ...updateMotivation(entry.id),
      evidence: { note: "depth-b", refs: ["characterActions/9"] },
    };
    const plan = planReconciliationPolicy({
      bookId: "book:1",
      createdAt: CREATED,
      entries: [entry],
      emission: emission([a, b]),
      generatedBy: { agent: "reconciler", model: "m" },
    });
    // same path + same proposed value → one proposal, merged evidence
    expect(plan.pendingProposals).toHaveLength(1);
    const note = plan.pendingProposals[0]!.intents[0]!.evidence.note;
    expect(note).toContain("depth");
    expect(
      plan.pendingProposals[0]!.intents[0]!.evidence.refs,
    ).toEqual(expect.arrayContaining(["characterActions/1", "characterActions/9"]));
  });

  it("PROPOSE same path different value → conflicting_candidate, no proposal", () => {
    const entry = char("codex:character:lin", "旧京");
    const a = updateMotivation(entry.id);
    const b: CodexMutationIntent = {
      ...updateMotivation(entry.id),
      patch: {
        kind: "character",
        ops: [
          {
            op: "set",
            field: "data.motivation",
            value: { surface: "别", hidden: "的" },
          },
        ],
      },
    };
    const plan = planReconciliationPolicy({
      bookId: "book:1",
      createdAt: CREATED,
      entries: [entry],
      emission: emission([a, b]),
    });
    expect(plan.pendingProposals).toEqual([]);
    expect(
      plan.diagnostics.some(
        (d) =>
          d.code === "conflicting_candidate"
          && d.message.includes("pending key conflict"),
      ),
    ).toBe(true);
  });

  it("draftProposals participate in uniqueness and bookId must match", () => {
    const entry = char("codex:character:lin", "旧京");
    const draft = draftHook("book:1", "新钩", "draft-1");
    const plan = planReconciliationPolicy({
      bookId: "book:1",
      createdAt: CREATED,
      entries: [entry],
      emission: emission([updateLocation(entry.id, "皇城")], [draft]),
    });
    expect(plan.autoIntents).toHaveLength(1);
    expect(plan.pendingProposals.some((p) => p.id === "draft-1")).toBe(true);

    expect(() =>
      planReconciliationPolicy({
        bookId: "book:1",
        createdAt: CREATED,
        entries: [entry],
        emission: emission([], [draftHook("book:OTHER", "新钩", "draft-x")]),
      }),
    ).toThrow(ReconciliationPolicyPlanError);
  });

  it("duplicate draft/propose same create key conflicts", () => {
    const entry = char("codex:character:lin", "旧京");
    const d1 = draftHook("book:1", "同名钩", "draft-a");
    const d2 = {
      ...draftHook("book:1", "同名钩", "draft-b"),
      intents: [
        {
          ...draftHook("book:1", "同名钩", "draft-b").intents[0]!,
          entry: {
            ...draftHook("book:1", "同名钩", "draft-b").intents[0]!.entry,
            data: {
              description: "不同描述",
              type: "mystery",
              startChapter: 5,
            },
          },
        },
      ],
    };
    const plan = planReconciliationPolicy({
      bookId: "book:1",
      createdAt: CREATED,
      entries: [entry],
      emission: emission([], [d1, d2]),
    });
    expect(plan.pendingProposals).toEqual([]);
    expect(
      plan.diagnostics.some((d) => d.code === "conflicting_candidate"),
    ).toBe(true);
  });

  it("create fingerprint: same name+data but different aliases/description => conflict", () => {
    const entry = char("codex:character:lin", "旧京");
    const baseEntry = {
      kind: "character" as const,
      name: "路人甲",
      status: "draft" as const,
      source: "reconciler" as const,
      sourceChapter: 5,
      data: {
        role: "minor" as const,
        knownInfo: [] as string[],
        unknownInfo: [] as string[],
        behavioralConstraints: [] as string[],
      },
    };
    const d1 = {
      id: "draft-char-a",
      bookId: "book:1",
      status: "pending" as const,
      createdAt: CREATED,
      intents: [
        {
          action: "create" as const,
          expectedVersion: null,
          entry: {
            ...baseEntry,
            aliases: ["甲"],
            description: "瘦高",
          },
          evidence: { note: "a", refs: ["characterActions/0"] },
          sourceChapter: 5,
        },
      ],
      fieldDeltas: [],
    };
    const d2 = {
      id: "draft-char-b",
      bookId: "book:1",
      status: "pending" as const,
      createdAt: CREATED,
      intents: [
        {
          action: "create" as const,
          expectedVersion: null,
          entry: {
            ...baseEntry,
            aliases: ["乙"],
            description: "矮胖",
          },
          evidence: { note: "b", refs: ["characterActions/1"] },
          sourceChapter: 5,
        },
      ],
      fieldDeltas: [],
    };
    const plan = planReconciliationPolicy({
      bookId: "book:1",
      createdAt: CREATED,
      entries: [entry],
      emission: emission([], [d1, d2]),
    });
    expect(plan.pendingProposals).toEqual([]);
    expect(
      plan.diagnostics.some(
        (d) =>
          d.code === "conflicting_candidate"
          && d.message.includes("pending key conflict"),
      ),
    ).toBe(true);
  });

  it("entries: schema parse + duplicate id fail loud", () => {
    const entry = char("codex:character:lin", "旧京");
    expect(() =>
      planReconciliationPolicy({
        bookId: "book:1",
        createdAt: CREATED,
        entries: [entry, entry],
        emission: emission([]),
      }),
    ).toThrow(/duplicate entry id/);

    expect(() =>
      planReconciliationPolicy({
        bookId: "book:1",
        createdAt: CREATED,
        entries: [{ not: "an entry" } as never],
        emission: emission([]),
      }),
    ).toThrow(/CodexEntrySchema/);
  });

  it("blank createdAt / generatedBy.agent fail", () => {
    const entry = char("codex:character:lin", "旧京");
    expect(() =>
      planReconciliationPolicy({
        bookId: "book:1",
        createdAt: "   ",
        entries: [entry],
        emission: emission([]),
      }),
    ).toThrow(/createdAt/);

    expect(() =>
      planReconciliationPolicy({
        bookId: "book:1",
        createdAt: CREATED,
        entries: [entry],
        emission: emission([]),
        generatedBy: { agent: "  " },
      }),
    ).toThrow(/generatedBy/);
  });

  it("AUTHOR_LOCK diagnostic only; matrix mix", () => {
    const entry = char("codex:character:lin", "旧京");
    const plan = planReconciliationPolicy({
      bookId: "book:1",
      createdAt: CREATED,
      entries: [entry],
      emission: emission([
        updateLocation(entry.id, "皇城"),
        updateMotivation(entry.id),
        updateUnknown(entry.id),
      ]),
    });
    expect(plan.autoIntents).toHaveLength(1);
    expect(plan.pendingProposals).toHaveLength(1);
    expect(plan.diagnostics.some((d) => d.message.includes("AUTHOR_LOCK"))).toBe(
      true,
    );
  });
});
