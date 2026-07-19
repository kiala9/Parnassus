import { describe, expect, it } from "vitest";
import type {
  CodexEntry,
  CodexMutationIntent,
} from "@muses/writing-contracts";
import { classifyReconcilerIntent } from "./reconciliation-policy.js";

const TS = "2026-01-01T00:00:00.000Z";
const evidence = { note: "chapter quote", refs: ["characterActions/0"] };

function baseChar(overrides: Partial<CodexEntry> = {}): CodexEntry {
  return {
    id: "codex:character:lin",
    kind: "character",
    name: "林秋",
    version: 1,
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
      currentLocation: "旧京",
      currentState: "负伤",
      growthArc: {
        initialFlaw: "执念",
        currentStage: "初醒",
        milestoneChapters: [1],
      },
    },
    ...overrides,
  } as CodexEntry;
}

function baseHook(
  overrides: Partial<CodexEntry> & { data?: Record<string, unknown> } = {},
): CodexEntry {
  const { data: dataOver, ...rest } = overrides;
  return {
    id: "codex:hook:h1",
    kind: "hook",
    name: "腰牌谜团",
    version: 1,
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
      description: "腰牌去向",
      type: "mystery",
      startChapter: 1,
      hookStatus: "planted",
      lastAdvancedChapter: 1,
      notes: "初见",
      ...dataOver,
    },
    ...rest,
  } as CodexEntry;
}

function baseCheat(level = 2): CodexEntry {
  return {
    id: "codex:cheat:id",
    kind: "cheat",
    name: "鉴物系统",
    version: 1,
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
      cheatType: "system",
      maxLevel: 9,
      currentLevel: level,
      abilities: ["鉴物"],
      usageConstraints: [],
    },
  } as CodexEntry;
}

function update(
  partial: Omit<
    Extract<CodexMutationIntent, { action: "update" }>,
    "action" | "expectedVersion" | "baseVersion" | "evidence" | "sourceChapter"
  > &
    Partial<
      Pick<
        Extract<CodexMutationIntent, { action: "update" }>,
        "expectedVersion" | "baseVersion" | "evidence" | "sourceChapter"
      >
    >,
): CodexMutationIntent {
  return {
    action: "update",
    expectedVersion: 1,
    baseVersion: 1,
    evidence,
    sourceChapter: 5,
    ...partial,
  } as CodexMutationIntent;
}

describe("gates: evidence / baseEntry / version", () => {
  it("REJECTS empty evidence note or empty refs", () => {
    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "character",
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "data.currentLocation", value: "南巷" }],
          },
          evidence: { note: "   ", refs: ["characterActions/0"] },
        }),
        baseEntry: baseChar(),
      }).decision,
    ).toBe("REJECT");

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "character",
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "data.currentLocation", value: "南巷" }],
          },
          evidence: { note: "ok", refs: [] },
        }),
        baseEntry: baseChar(),
      }).reason,
    ).toMatch(/empty refs/);
  });

  it("REJECTS update/archive without baseEntry", () => {
    const u = classifyReconcilerIntent({
      intent: update({
        id: "codex:character:lin",
        kind: "character",
        patch: {
          kind: "character",
          ops: [{ op: "set", field: "data.currentLocation", value: "南巷" }],
        },
      }),
    });
    expect(u.decision).toBe("REJECT");
    expect(u.reason).toMatch(/missing_baseEntry/);

    const a = classifyReconcilerIntent({
      intent: {
        action: "archive",
        id: "codex:character:lin",
        kind: "character",
        expectedVersion: 1,
        baseVersion: 1,
        evidence,
        sourceChapter: 5,
      },
    });
    expect(a.decision).toBe("REJECT");
    expect(a.reason).toMatch(/missing_baseEntry/);
  });

  it("REJECTS id / kind / version mismatches", () => {
    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:other",
          kind: "character",
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "data.currentLocation", value: "南巷" }],
          },
        }),
        baseEntry: baseChar(),
      }).reason,
    ).toMatch(/id_mismatch/);

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "hook",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.notes", value: "x" }],
          },
        }),
        baseEntry: baseChar(),
      }).reason,
    ).toMatch(/kind_mismatch/);

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "character",
          baseVersion: 2,
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "data.currentLocation", value: "南巷" }],
          },
        }),
        baseEntry: baseChar(), // version 1
      }).reason,
    ).toMatch(/version_mismatch/);

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "character",
          expectedVersion: 99,
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "data.currentLocation", value: "南巷" }],
          },
        }),
        baseEntry: baseChar(),
      }).reason,
    ).toMatch(/expectedVersion_current_mismatch/);
  });

  it("REJECTS missing baseVersion", () => {
    const intent = {
      action: "update" as const,
      id: "codex:character:lin",
      kind: "character" as const,
      expectedVersion: 1,
      patch: {
        kind: "character" as const,
        ops: [
          {
            op: "set" as const,
            field: "data.currentLocation" as const,
            value: "南巷",
          },
        ],
      },
      evidence,
      sourceChapter: 5,
    };
    const r = classifyReconcilerIntent({
      intent: intent as CodexMutationIntent,
      baseEntry: baseChar(),
    });
    expect(r.decision).toBe("REJECT");
    expect(r.reason).toMatch(/baseVersion/);
  });
});

describe("AUTO matrix", () => {
  it("AUTO currentLocation / currentState with base", () => {
    for (const field of ["data.currentLocation", "data.currentState"] as const) {
      const r = classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "character",
          patch: {
            kind: "character",
            ops: [{ op: "set", field, value: "新值" }],
          },
        }),
        baseEntry: baseChar(),
      });
      expect(r.decision, field).toBe("AUTO");
    }
  });

  it("knownInfo appendUnique AUTO; set/unset REJECT", () => {
    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "character",
          patch: {
            kind: "character",
            ops: [
              { op: "appendUnique", field: "data.knownInfo", value: "朱印" },
            ],
          },
        }),
        baseEntry: baseChar(),
      }).decision,
    ).toBe("AUTO");

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "character",
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "data.knownInfo", value: ["朱印"] }],
          },
        }),
        baseEntry: baseChar(),
      }).decision,
    ).toBe("REJECT");

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "character",
          patch: {
            kind: "character",
            ops: [{ op: "unset", field: "data.knownInfo" } as never],
          },
        }),
        baseEntry: baseChar(),
      }).decision,
    ).toBe("REJECT");
  });

  it("AUTO growth currentStage only when arc exists", () => {
    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "character",
          patch: {
            kind: "character",
            ops: [
              {
                op: "set",
                field: "data.growthArc.currentStage",
                value: "破执",
              },
            ],
          },
        }),
        baseEntry: baseChar(),
      }).decision,
    ).toBe("AUTO");

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "character",
          patch: {
            kind: "character",
            ops: [
              {
                op: "set",
                field: "data.growthArc.currentStage",
                value: "破执",
              },
            ],
          },
        }),
        baseEntry: baseChar({
          data: {
            role: "protagonist",
            knownInfo: [],
            unknownInfo: [],
            behavioralConstraints: [],
          },
        }),
      }).decision,
    ).toBe("PROPOSE");
  });

  it("AUTO hook lastAdvancedChapter strictly monotonic and <= sourceChapter", () => {
    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:hook:h1",
          kind: "hook",
          sourceChapter: 5,
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.lastAdvancedChapter", value: 4 }],
          },
        }),
        baseEntry: baseHook(), // prev=1
      }).decision,
    ).toBe("AUTO");

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:hook:h1",
          kind: "hook",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.lastAdvancedChapter", value: 1 }],
          },
        }),
        baseEntry: baseHook(),
      }).reason,
    ).toMatch(/not_monotonic/);

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:hook:h1",
          kind: "hook",
          sourceChapter: 3,
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.lastAdvancedChapter", value: 9 }],
          },
        }),
        baseEntry: baseHook(),
      }).reason,
    ).toMatch(/beyond_sourceChapter/);
  });

  it("AUTO hookStatus only forward; deferred/regression REJECT", () => {
    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:hook:h1",
          kind: "hook",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "progressing" }],
          },
        }),
        baseEntry: baseHook({ data: { hookStatus: "planted" } }),
      }).decision,
    ).toBe("AUTO");

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:hook:h1",
          kind: "hook",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "planted" }],
          },
        }),
        baseEntry: baseHook({ data: { hookStatus: "progressing" } }),
      }).reason,
    ).toMatch(/not_forward/);

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:hook:h1",
          kind: "hook",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "deferred" }],
          },
        }),
        baseEntry: baseHook(),
      }).reason,
    ).toMatch(/deferred/);

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:hook:h1",
          kind: "hook",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "progressing" }],
          },
        }),
        baseEntry: baseHook({ data: { hookStatus: "resolved" } }),
      }).reason,
    ).toMatch(/resolved_regression/);
  });

  it("AUTO hook notes only set on existing", () => {
    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:hook:h1",
          kind: "hook",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.notes", value: "推进" }],
          },
        }),
        baseEntry: baseHook(),
      }).decision,
    ).toBe("AUTO");

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:hook:h1",
          kind: "hook",
          patch: {
            kind: "hook",
            ops: [{ op: "unset", field: "data.notes" }],
          },
        }),
        baseEntry: baseHook(),
      }).decision,
    ).toBe("REJECT");
  });

  it("AUTO cheat currentLevel strict monotonic <= max; data.progress REJECT", () => {
    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:cheat:id",
          kind: "cheat",
          patch: {
            kind: "cheat",
            ops: [{ op: "set", field: "data.currentLevel", value: 4 }],
          },
        }),
        baseEntry: baseCheat(3),
      }).decision,
    ).toBe("AUTO");

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:cheat:id",
          kind: "cheat",
          patch: {
            kind: "cheat",
            ops: [{ op: "set", field: "data.currentLevel", value: 3 }],
          },
        }),
        baseEntry: baseCheat(3),
      }).reason,
    ).toMatch(/not_monotonic/);

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:cheat:id",
          kind: "cheat",
          patch: {
            kind: "cheat",
            ops: [{ op: "set", field: "data.currentLevel", value: 99 }],
          },
        }),
        baseEntry: baseCheat(3),
      }).reason,
    ).toMatch(/exceeds_max/);

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:cheat:id",
          kind: "cheat",
          patch: {
            kind: "cheat",
            ops: [{ op: "set", field: "data.progress", value: "四级" }],
          },
        }),
        baseEntry: baseCheat(3),
      }).decision,
    ).toBe("REJECT");
  });
});

describe("PROPOSE matrix", () => {
  it("PROPOSE create character/hook", () => {
    expect(
      classifyReconcilerIntent({
        intent: {
          action: "create",
          expectedVersion: null,
          entry: {
            kind: "character",
            name: "新角",
            data: {
              role: "minor",
              knownInfo: [],
              unknownInfo: [],
              behavioralConstraints: [],
            },
          },
          evidence,
          sourceChapter: 3,
        },
      }).decision,
    ).toBe("PROPOSE");

    expect(
      classifyReconcilerIntent({
        intent: {
          action: "create",
          expectedVersion: null,
          entry: {
            kind: "hook",
            name: "新钩",
            data: {
              description: "d",
              type: "mystery",
              startChapter: 3,
            },
          },
          evidence,
          sourceChapter: 3,
        },
      }).decision,
    ).toBe("PROPOSE");
  });

  it("PROPOSE deep character + hook definition fields", () => {
    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "character",
          patch: {
            kind: "character",
            ops: [
              {
                op: "set",
                field: "data.motivation",
                value: { surface: "a", hidden: "b" },
              },
            ],
          },
        }),
        baseEntry: baseChar(),
      }).decision,
    ).toBe("PROPOSE");

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:hook:h1",
          kind: "hook",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.expectedPayoff", value: "揭晓" }],
          },
        }),
        baseEntry: baseHook(),
      }).decision,
    ).toBe("PROPOSE");
  });

  it("PROPOSE archive character/hook/cheat with matching base", () => {
    expect(
      classifyReconcilerIntent({
        intent: {
          action: "archive",
          id: "codex:character:lin",
          kind: "character",
          expectedVersion: 1,
          baseVersion: 1,
          evidence,
          sourceChapter: 5,
        },
        baseEntry: baseChar(),
      }).decision,
    ).toBe("PROPOSE");
  });
});

describe("AUTHOR_LOCK matrix", () => {
  it("AUTHOR_LOCK secret/world_rule/glossary create + update", () => {
    expect(
      classifyReconcilerIntent({
        intent: {
          action: "create",
          expectedVersion: null,
          entry: {
            kind: "secret",
            name: "s",
            data: {
              text: "t",
              secretKind: "plot",
              status: "hidden",
              clues: [],
            },
          },
          evidence,
          sourceChapter: 1,
        },
      }).decision,
    ).toBe("AUTHOR_LOCK");

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:secret:x",
          kind: "secret",
          patch: {
            kind: "secret",
            ops: [{ op: "set", field: "data.text", value: "真相" }],
          },
        }),
        baseEntry: {
          id: "codex:secret:x",
          kind: "secret",
          name: "s",
          version: 1,
          aliases: [],
          tags: [],
          status: "active",
          links: [],
          source: "manual",
          legacyKeys: [],
          createdAt: TS,
          updatedAt: TS,
          data: {
            text: "old",
            secretKind: "plot",
            status: "hidden",
            clues: [],
          },
        } as CodexEntry,
      }).decision,
    ).toBe("AUTHOR_LOCK");
  });

  it("AUTHOR_LOCK unknownInfo, reveal, cheat definition, entry status (incl hook)", () => {
    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "character",
          patch: {
            kind: "character",
            ops: [
              { op: "appendUnique", field: "data.unknownInfo", value: "x" },
            ],
          },
        }),
        baseEntry: baseChar(),
      }).decision,
    ).toBe("AUTHOR_LOCK");

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "character",
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "revealChapter", value: 10 }],
          },
        }),
        baseEntry: baseChar(),
      }).decision,
    ).toBe("AUTHOR_LOCK");

    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:cheat:id",
          kind: "cheat",
          patch: {
            kind: "cheat",
            ops: [{ op: "set", field: "data.maxLevel", value: 12 }],
          },
        }),
        baseEntry: baseCheat(),
      }).decision,
    ).toBe("AUTHOR_LOCK");

    // entry status always AUTHOR_LOCK — including hook
    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:hook:h1",
          kind: "hook",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "status", value: "archived" }],
          },
        }),
        baseEntry: baseHook(),
      }).decision,
    ).toBe("AUTHOR_LOCK");
  });
});

describe("REJECT unclassified + non-canonical multi-op", () => {
  it("REJECTS fields/ops outside the matrix", () => {
    expect(
      classifyReconcilerIntent({
        intent: update({
          id: "codex:character:lin",
          kind: "character",
          patch: {
            kind: "character",
            ops: [
              {
                op: "set",
                field: "data.notARealField" as never,
                value: "x",
              },
            ],
          },
        }),
        baseEntry: baseChar(),
      }).decision,
    ).toBe("REJECT");
  });

  it("rejects multi-op intents instead of mixing policy dispositions", () => {
    const r = classifyReconcilerIntent({
      intent: update({
        id: "codex:character:lin",
        kind: "character",
        patch: {
          kind: "character",
          ops: [
            { op: "set", field: "data.currentLocation", value: "南巷" },
            {
              op: "appendUnique",
              field: "data.unknownInfo",
              value: "leak",
            },
          ],
        },
      }),
      baseEntry: baseChar(),
    });
    expect(r).toEqual({
      decision: "REJECT",
      reason: "reconciler_requires_single_field_op",
    });
  });
});
