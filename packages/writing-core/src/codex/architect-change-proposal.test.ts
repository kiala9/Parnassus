import { describe, expect, it } from "vitest";
import {
  CodexChangeProposalSchema,
  CodexMutationIntentSchema,
  type CodexEntry,
  type CodexEntryInput,
  type CodexKind,
} from "@muses/writing-contracts";
import {
  ArchitectChangeProposalError,
  buildArchitectChangeProposal,
} from "./architect-change-proposal.js";

const TS = "2026-01-01T00:00:00.000Z";

function baseEntry(
  kind: CodexKind,
  id: string,
  name: string,
  data: CodexEntry["data"],
  overrides: Partial<CodexEntry> = {},
): CodexEntry {
  return {
    id,
    kind,
    name,
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "architect",
    sourceChapter: 0,
    legacyKeys: [],
    createdAt: TS,
    updatedAt: TS,
    data,
    ...overrides,
  } as CodexEntry;
}

const KIND_FIXTURES: Record<
  CodexKind,
  { id: string; name: string; data: CodexEntry["data"]; tweak: CodexEntryInput }
> = {
  character: {
    id: "codex:character:shen",
    name: "沈砚",
    data: {
      role: "protagonist",
      behavioralConstraints: ["锁"],
      knownInfo: [],
      unknownInfo: [],
    },
    tweak: {
      id: "codex:character:shen",
      kind: "character",
      name: "沈砚",
      data: {
        role: "protagonist",
        behavioralConstraints: ["锁", "不跪"],
        knownInfo: [],
        unknownInfo: [],
        currentState: "闭关",
      },
    },
  },
  hook: {
    id: "codex:hook:H001",
    name: "H001",
    data: {
      description: "灭门真凶",
      type: "mystery",
      startChapter: 0,
      coreHook: true,
    },
    tweak: {
      id: "codex:hook:H001",
      kind: "hook",
      name: "H001",
      data: {
        description: "灭门真凶·加深",
        type: "mystery",
        startChapter: 0,
        coreHook: true,
        payoffTiming: "slow-burn",
      },
    },
  },
  secret: {
    id: "codex:secret:s1",
    name: "真相",
    data: {
      text: "身世",
      secretKind: "identity",
      status: "hidden",
      clues: [],
      authorApproved: true,
      revealSchedule: "卷二",
    },
    tweak: {
      id: "codex:secret:s1",
      kind: "secret",
      name: "真相",
      data: {
        text: "身世已改",
        secretKind: "identity",
        status: "hidden",
        clues: [],
        authorApproved: true,
        revealSchedule: "卷三中段",
      },
    },
  },
  world_rule: {
    id: "codex:world_rule:book-rules",
    name: "book_rules",
    data: {
      ruleType: "general",
      scope: "universal",
      constraints: [],
      raw: "v1",
    },
    tweak: {
      id: "codex:world_rule:book-rules",
      kind: "world_rule",
      name: "book_rules",
      data: {
        ruleType: "genre_contract",
        scope: "universal",
        constraints: ["禁穿越"],
        raw: "v2",
      },
    },
  },
  cheat: {
    id: "codex:cheat:sys",
    name: "系统",
    data: {
      cheatType: "system",
      maxLevel: 9,
      abilities: ["鉴定"],
      usageConstraints: [],
    },
    tweak: {
      id: "codex:cheat:sys",
      kind: "cheat",
      name: "系统",
      data: {
        cheatType: "system",
        maxLevel: 9,
        currentLevel: 2,
        abilities: ["鉴定", "推演"],
        usageConstraints: ["不可对无辜"],
      },
    },
  },
  glossary: {
    id: "codex:glossary:ling",
    name: "灵气",
    data: { fields: { 灵: "气" } },
    tweak: {
      id: "codex:glossary:ling",
      kind: "glossary",
      name: "灵气",
      data: { fields: { 灵: "气", 境: "界" } },
    },
  },
};

function equalDesired(kind: CodexKind): CodexEntryInput {
  const f = KIND_FIXTURES[kind];
  return {
    id: f.id,
    kind,
    name: f.name,
    data: f.data,
  } as CodexEntryInput;
}

describe("buildArchitectChangeProposal", () => {
  it("returns null when desired equals current (all six kinds)", () => {
    const current = (Object.keys(KIND_FIXTURES) as CodexKind[]).map((kind) => {
      const f = KIND_FIXTURES[kind];
      return baseEntry(kind, f.id, f.name, f.data);
    });
    const desired = (Object.keys(KIND_FIXTURES) as CodexKind[]).map(equalDesired);

    expect(
      buildArchitectChangeProposal({
        bookId: "book-1",
        proposalId: "proposal:eq",
        sourceChapter: 1,
        desired,
        current,
        createdAt: TS,
      }),
    ).toBeNull();
  });

  it("creates missing desired ids", () => {
    const desired: CodexEntryInput = {
      id: "codex:glossary:new",
      kind: "glossary",
      name: "新词",
      data: { fields: { a: "b" } },
    };
    const proposal = buildArchitectChangeProposal({
      bookId: "book-1",
      proposalId: "proposal:create",
      sourceChapter: 2,
      desired: [desired],
      current: [],
      createdAt: TS,
    });
    expect(proposal).not.toBeNull();
    const parsed = CodexChangeProposalSchema.parse(proposal);
    expect(parsed.status).toBe("pending");
    expect(parsed.intents).toHaveLength(1);
    const intent = CodexMutationIntentSchema.parse(parsed.intents[0]);
    expect(intent.action).toBe("create");
    if (intent.action === "create") {
      expect(intent.expectedVersion).toBeNull();
      expect(intent.entry.id).toBe("codex:glossary:new");
      expect(intent.entry.source).toBe("architect");
      expect(intent.entry.sourceChapter).toBe(2);
      expect(intent.sourceChapter).toBe(2);
      expect(intent.evidence.note.length).toBeGreaterThan(0);
    }
  });

  it("emits schema-validated update patches for each kind", () => {
    for (const kind of Object.keys(KIND_FIXTURES) as CodexKind[]) {
      const f = KIND_FIXTURES[kind];
      const current = [baseEntry(kind, f.id, f.name, f.data, { version: 3 })];
      const proposal = buildArchitectChangeProposal({
        bookId: "book-1",
        proposalId: `proposal:upd:${kind}`,
        sourceChapter: 3,
        desired: [f.tweak],
        current,
        createdAt: TS,
      });
      expect(proposal, kind).not.toBeNull();
      const parsed = CodexChangeProposalSchema.parse(proposal);
      expect(parsed.intents).toHaveLength(1);
      const intent = CodexMutationIntentSchema.parse(parsed.intents[0]);
      expect(intent.action).toBe("update");
      if (intent.action === "update") {
        expect(intent.kind).toBe(kind);
        expect(intent.expectedVersion).toBe(3);
        expect(intent.baseVersion).toBe(3);
        expect(intent.patch.kind).toBe(kind);
        expect(intent.patch.ops.length).toBeGreaterThan(0);
        expect(
          intent.patch.ops.every(
            (op) =>
              !["id", "kind", "version", "source", "sourceChapter", "createdAt", "updatedAt"].includes(
                op.field,
              ),
          ),
        ).toBe(true);
      }
    }
  });

  it("preserves chapter-evolved character, hook, and cheat state", () => {
    const current = [
      baseEntry("character", "codex:character:shen", "沈砚", {
        role: "protagonist",
        motivation: { surface: "查案", hidden: "赎罪" },
        growthArc: {
          initialFlaw: "不信任他人",
          currentStage: "开始信任同伴",
          milestoneChapters: [3],
        },
        behavioralConstraints: ["不伤无辜"],
        currentLocation: "旧城",
        currentState: "负伤",
        knownInfo: ["看见黑衣人"],
        unknownInfo: ["幕后主使"],
      }),
      baseEntry("hook", "codex:hook:H001", "旧案", {
        description: "旧案真相",
        type: "mystery",
        startChapter: 0,
        expectedPayoff: "揭晓真凶",
        lastAdvancedChapter: 8,
        hookStatus: "near_payoff",
        notes: "第八章已找到证物",
      }, { notes: "第八章已找到证物" }),
      baseEntry("cheat", "codex:cheat:sys", "系统", {
        cheatType: "system",
        maxLevel: 9,
        currentLevel: 4,
        progress: "已解锁追踪",
        abilities: ["鉴定"],
        usageConstraints: [],
      }),
    ];
    const desired = [
      {
        id: "codex:character:shen",
        kind: "character",
        name: "沈砚",
        data: {
          role: "protagonist",
          motivation: { surface: "追凶", hidden: "赎罪" },
          growthArc: {
            initialFlaw: "不信任他人",
            currentStage: "初始阶段",
            milestoneChapters: [3, 12],
          },
          behavioralConstraints: ["不伤无辜"],
          knownInfo: [],
          unknownInfo: [],
        },
      },
      {
        id: "codex:hook:H001",
        kind: "hook",
        name: "旧案",
        notes: "Architect omitted chapter progress",
        data: {
          description: "旧案真相（加深）",
          type: "mystery",
          startChapter: 0,
          expectedPayoff: "揭晓真凶",
        },
      },
      {
        id: "codex:cheat:sys",
        kind: "cheat",
        name: "系统",
        data: {
          cheatType: "system",
          maxLevel: 12,
          abilities: ["鉴定", "推演"],
          usageConstraints: [],
        },
      },
    ] as CodexEntryInput[];

    const proposal = buildArchitectChangeProposal({
      bookId: "book-1",
      proposalId: "proposal:continuity",
      sourceChapter: 9,
      desired,
      current,
      createdAt: TS,
    });

    expect(proposal).not.toBeNull();
    const fields = proposal!.intents.flatMap((intent) =>
      intent.action === "update"
        ? intent.patch.ops.map((op) => op.field)
        : [],
    );
    expect(fields).toEqual(expect.arrayContaining([
      "data.motivation",
      "data.growthArc",
      "data.description",
      "data.maxLevel",
      "data.abilities",
    ]));
    for (const protectedField of [
      "data.currentLocation",
      "data.currentState",
      "data.knownInfo",
      "data.unknownInfo",
      "data.lastAdvancedChapter",
      "data.hookStatus",
      "data.notes",
      "notes",
      "data.currentLevel",
      "data.progress",
    ]) {
      expect(fields).not.toContain(protectedField);
    }
    const characterIntent = proposal!.intents.find(
      (intent) => intent.action === "update" && intent.id === "codex:character:shen",
    );
    if (characterIntent?.action !== "update") {
      throw new Error("expected character update intent");
    }
    const growthOp = characterIntent.patch.ops.find(
      (op) => op.op === "set" && op.field === "data.growthArc",
    );
    expect(growthOp).toMatchObject({
      op: "set",
      value: expect.objectContaining({ currentStage: "开始信任同伴" }),
    });
  });

  it("archives prior managed ids removed from desired", () => {
    const gone = baseEntry(
      "character",
      "codex:character:gone",
      "旧角",
      {
        role: "minor",
        behavioralConstraints: [],
        knownInfo: [],
        unknownInfo: [],
      },
      { version: 4 },
    );
    const keep = KIND_FIXTURES.glossary;
    const proposal = buildArchitectChangeProposal({
      bookId: "book-1",
      proposalId: "proposal:archive",
      sourceChapter: 5,
      desired: [equalDesired("glossary")],
      current: [gone, baseEntry("glossary", keep.id, keep.name, keep.data)],
      priorManagedIds: [gone.id, keep.id],
      createdAt: TS,
    });
    expect(proposal).not.toBeNull();
    const actions = proposal!.intents.map((i) => i.action);
    expect(actions).toEqual(["archive"]);
    const archive = CodexMutationIntentSchema.parse(proposal!.intents[0]);
    expect(archive).toMatchObject({
      action: "archive",
      id: gone.id,
      kind: "character",
      expectedVersion: 4,
      baseVersion: 4,
      sourceChapter: 5,
    });
  });

  it("fails loud on kind mismatch", () => {
    const current = [
      baseEntry("character", "codex:character:x", "X", {
        role: "ally",
        behavioralConstraints: [],
        knownInfo: [],
        unknownInfo: [],
      }),
    ];
    expect(() =>
      buildArchitectChangeProposal({
        bookId: "book-1",
        proposalId: "proposal:mismatch",
        sourceChapter: 1,
        desired: [
          {
            id: "codex:character:x",
            kind: "glossary",
            name: "X",
            data: { fields: {} },
          },
        ],
        current,
        createdAt: TS,
      }),
    ).toThrow(ArchitectChangeProposalError);
    expect(() =>
      buildArchitectChangeProposal({
        bookId: "book-1",
        proposalId: "proposal:mismatch",
        sourceChapter: 1,
        desired: [
          {
            id: "codex:character:x",
            kind: "glossary",
            name: "X",
            data: { fields: {} },
          },
        ],
        current,
        createdAt: TS,
      }),
    ).toThrow(/kind mismatch/i);
  });

  it("rejects sourceChapter < 1", () => {
    expect(() =>
      buildArchitectChangeProposal({
        bookId: "book-1",
        proposalId: "proposal:ch0",
        sourceChapter: 0,
        desired: [],
        current: [],
        createdAt: TS,
      }),
    ).toThrow(/sourceChapter/i);
  });

  it("unsets architect-owned optional fields while preserving continuity fields", () => {
    const current = [
      baseEntry(
        "character",
        "codex:character:shen",
        "沈砚",
        {
          role: "protagonist",
          behavioralConstraints: [],
          knownInfo: [],
          unknownInfo: [],
          currentState: "应消失",
        },
        { description: "旧描述", version: 2 },
      ),
    ];
    const desired: CodexEntryInput = {
      id: "codex:character:shen",
      kind: "character",
      name: "沈砚",
      data: {
        role: "protagonist",
        behavioralConstraints: [],
        knownInfo: [],
        unknownInfo: [],
      },
    };
    const proposal = buildArchitectChangeProposal({
      bookId: "book-1",
      proposalId: "proposal:unset",
      sourceChapter: 4,
      desired: [desired],
      current,
      createdAt: TS,
    });
    expect(proposal).not.toBeNull();
    const intent = proposal!.intents[0]!;
    expect(intent.action).toBe("update");
    if (intent.action === "update") {
      expect(intent.patch.ops).toEqual(
        expect.arrayContaining([
          { op: "unset", field: "description" },
        ]),
      );
      expect(intent.patch.ops).not.toContainEqual({
        op: "unset",
        field: "data.currentState",
      });
    }
  });
});
