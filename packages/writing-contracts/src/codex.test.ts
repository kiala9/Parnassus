import { describe, it, expect } from "vitest";
import {
  CharacterCodexDataSchema,
  CharacterGrowthArcSchema,
  CodexEntrySchema,
  HookCodexDataSchema,
  SecretCodexDataSchema,
  SecretCodexEntrySchema,
} from "./codex.js";

const baseFields = {
  id: "codex:character:abc",
  name: "沈砚",
  version: 1,
  createdAt: "2026-06-18T00:00:00.000Z",
  updatedAt: "2026-06-18T00:00:00.000Z",
};

describe("CodexEntrySchema", () => {
  it("parses a minimal character entry and applies envelope defaults", () => {
    const parsed = CodexEntrySchema.parse({
      ...baseFields,
      kind: "character",
      data: { role: "protagonist" },
    });
    expect(parsed.kind).toBe("character");
    expect(parsed.aliases).toEqual([]);
    expect(parsed.tags).toEqual([]);
    expect(parsed.status).toBe("active");
    expect(parsed.source).toBe("manual");
    expect(parsed.links).toEqual([]);
    expect(parsed.legacyKeys).toEqual([]);
  });

  it("rejects an entry whose data shape mismatches its kind", () => {
    const res = CodexEntrySchema.safeParse({
      ...baseFields,
      kind: "cheat",
      data: { role: "protagonist" },
    });
    expect(res.success).toBe(false);
  });

  it("rejects version 0 because persisted entries start at v1", () => {
    const res = CodexEntrySchema.safeParse({
      ...baseFields,
      version: 0,
      kind: "character",
      data: { role: "protagonist" },
    });
    expect(res.success).toBe(false);
  });

  it("parses each kind with its own data", () => {
    const kinds = [
      { kind: "world_rule", data: { ruleType: "power_ceiling", scope: "universal", constraints: ["x"] } },
      { kind: "cheat", data: { cheatType: "bestowed", maxLevel: 7, abilities: ["a"], usageConstraints: [] } },
      { kind: "hook", data: { description: "d", type: "mystery", startChapter: 1 } },
      { kind: "glossary", data: { fields: { k: "v" } } },
    ] as const;
    for (const k of kinds) {
      const res = CodexEntrySchema.safeParse({ ...baseFields, name: k.kind, ...k });
      expect(res.success, k.kind).toBe(true);
    }
  });
});


describe("Codex data schema migration fields", () => {
  it("parses old character data without lossless projection fields", () => {
    const parsed = CharacterCodexDataSchema.parse({ role: "protagonist" });
    expect(parsed.currentLocation).toBeUndefined();
    expect(parsed.currentState).toBeUndefined();
    expect(parsed.knownInfo).toEqual([]);
    expect(parsed.unknownInfo).toEqual([]);
  });

  it("round-trips character lossless projection fields", () => {
    const parsed = CharacterCodexDataSchema.parse({
      role: "protagonist",
      currentLocation: "城西",
      currentState: "警觉",
      knownInfo: ["A"],
      unknownInfo: ["B"],
    });
    expect(parsed.currentLocation).toBe("城西");
    expect(parsed.currentState).toBe("警觉");
    expect(parsed.knownInfo).toEqual(["A"]);
    expect(parsed.unknownInfo).toEqual(["B"]);
  });

  it("parses old hook data without lossless projection fields", () => {
    const parsed = HookCodexDataSchema.parse({ description: "hook1", startChapter: 1 });
    expect(parsed.lastAdvancedChapter).toBeUndefined();
    expect(parsed.notes).toBeUndefined();
    expect(parsed.hookStatus).toBeUndefined();
  });

  it("round-trips hook lossless projection fields", () => {
    const parsed = HookCodexDataSchema.parse({
      description: "hook1",
      startChapter: 1,
      lastAdvancedChapter: 3,
      notes: "备注",
      hookStatus: "near_payoff",
    });
    expect(parsed.lastAdvancedChapter).toBe(3);
    expect(parsed.notes).toBe("备注");
    expect(parsed.hookStatus).toBe("near_payoff");
  });

  it("parses old secret data without revealChapter", () => {
    const parsed = SecretCodexDataSchema.parse({
      text: "管家",
      secretKind: "culprit",
      status: "hidden",
    });
    expect(parsed.revealChapter).toBeUndefined();
  });

  it("round-trips secret revealChapter", () => {
    const parsed = SecretCodexDataSchema.parse({
      text: "管家",
      secretKind: "culprit",
      status: "hidden",
      revealChapter: 10,
    });
    expect(parsed.revealChapter).toBe(10);
  });

  it("round-trips revealChapter through SecretCodexEntrySchema", () => {
    const parsed = SecretCodexEntrySchema.parse({
      id: "codex:secret:s1",
      kind: "secret",
      name: "凶手身份",
      version: 1,
      status: "active",
      links: [],
      source: "migrated",
      legacyKeys: ["secrets/s1"],
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      data: {
        text: "管家",
        secretKind: "culprit",
        status: "hidden",
        revealChapter: 5,
        clues: [],
      },
    });
    expect(parsed.data.revealChapter).toBe(5);
  });

  it("does not quarantine old Codex character entries missing new fields", () => {
    const result = CodexEntrySchema.safeParse({
      ...baseFields,
      id: "codex:character:old",
      kind: "character",
      data: { role: "protagonist" },
    });
    expect(result.success).toBe(true);
  });
});

describe("CharacterGrowthArcSchema milestones", () => {
  it("parses milestones with full contract fields", () => {
    const parsed = CharacterGrowthArcSchema.parse({
      initialFlaw: "怯懦",
      currentStage: "蛰伏",
      milestoneChapters: [10, 40],
      milestones: [
        { chapter: 10, stage: "觉醒", promise: "第一次主动挡刀", status: "hit" },
        { chapter: 40, promise: "当众承认旧错" },
      ],
    });
    expect(parsed.milestones).toHaveLength(2);
    expect(parsed.milestones?.[0]?.status).toBe("hit");
    expect(parsed.milestones?.[1]?.stage).toBeUndefined();
  });

  it("accepts every milestone status enum value", () => {
    for (const status of ["planned", "hit", "slipped"] as const) {
      const res = CharacterGrowthArcSchema.safeParse({
        initialFlaw: "f",
        currentStage: "s",
        milestones: [{ chapter: 1, promise: "p", status }],
      });
      expect(res.success, status).toBe(true);
    }
  });

  it("rejects an unknown milestone status value", () => {
    const res = CharacterGrowthArcSchema.safeParse({
      initialFlaw: "f",
      currentStage: "s",
      milestones: [{ chapter: 1, promise: "p", status: "done" }],
    });
    expect(res.success).toBe(false);
  });

  it("rejects unknown keys inside a milestone (strict)", () => {
    const res = CharacterGrowthArcSchema.safeParse({
      initialFlaw: "f",
      currentStage: "s",
      milestones: [{ chapter: 1, promise: "p", sneaky: true }],
    });
    expect(res.success).toBe(false);
  });

  it("requires chapter to be a non-negative integer and promise to be present", () => {
    for (const chapter of [-1, 1.5, "3"]) {
      const res = CharacterGrowthArcSchema.safeParse({
        initialFlaw: "f",
        currentStage: "s",
        milestones: [{ chapter, promise: "p" }],
      });
      expect(res.success, String(chapter)).toBe(false);
    }
    expect(
      CharacterGrowthArcSchema.safeParse({
        initialFlaw: "f",
        currentStage: "s",
        milestones: [{ chapter: 3 }],
      }).success,
    ).toBe(false);
  });

  it("rejects empty or whitespace-only promise (marker and contract are inseparable)", () => {
    for (const promise of ["", "   ", "\n\t "]) {
      const res = CharacterGrowthArcSchema.safeParse({
        initialFlaw: "f",
        currentStage: "s",
        milestones: [{ chapter: 1, promise }],
      });
      expect(res.success, JSON.stringify(promise)).toBe(false);
    }
  });

  it("keeps legacy arc data (milestoneChapters only) parsing with milestones undefined", () => {
    const parsed = CharacterGrowthArcSchema.parse({
      initialFlaw: "怯懦",
      currentStage: "蛰伏",
      milestoneChapters: [10, 40],
    });
    expect(parsed.milestoneChapters).toEqual([10, 40]);
    expect(parsed.milestones).toBeUndefined();
  });
});
