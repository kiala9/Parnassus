import { describe, expect, it } from "vitest";
import type { CodexEntry } from "@muses/writing-contracts";
import { WriterCodexContextSchema } from "@muses/writing-contracts";
import {
  compileWriterCodexContext,
  computeWriterCodexBudget,
  GENERIC_SPOILER_GUARD,
} from "./writer-codex-context.js";

const TS = "2026-01-01T00:00:00.000Z";

function base(
  partial: Pick<CodexEntry, "id" | "kind" | "name" | "data"> &
    Partial<Omit<CodexEntry, "id" | "kind" | "name" | "data">>,
): CodexEntry {
  return {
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
    ...partial,
  } as CodexEntry;
}

function protagonist(overrides: Partial<CodexEntry> = {}): CodexEntry {
  return base({
    id: "codex:character:protag",
    kind: "character",
    name: "沈砚",
    aliases: ["沈兄"],
    data: {
      role: "protagonist",
      motivation: { surface: "查灭门", hidden: "复仇" },
      voice: {
        catchphrases: ["且慢"],
        dialectHints: ["旧京腔"],
        forbiddenWords: ["绝杀"],
        sentenceLength: "short",
        formalityLevel: 3,
      },
      weaknesses: ["心软"],
      blindSpots: ["不疑故人"],
      quirkAllowlist: ["摩剑柄"],
      signatureTics: ["侧首"],
      growthArc: {
        initialFlaw: "执念",
        currentStage: "破执前夜",
        milestoneChapters: [1, 10],
      },
      behavioralConstraints: ["不滥杀"],
      knownInfo: ["公开履历"],
      unknownInfo: ["SECRET_UNKNOWN_LEAK_MARKER"],
    },
    ...overrides,
  });
}

describe("computeWriterCodexBudget", () => {
  it("is min(2000, floor(total/3))", () => {
    expect(computeWriterCodexBudget(9000)).toBe(2000);
    expect(computeWriterCodexBudget(3000)).toBe(1000);
    expect(computeWriterCodexBudget(100)).toBe(33);
  });
});

describe("compileWriterCodexContext", () => {
  it("schema-validates and selects protagonist with full depth fields", () => {
    const ctx = compileWriterCodexContext({
      entries: [protagonist()],
      planText: "本章写沈砚入城",
      atChapter: 5,
      totalBudgetTokens: 9000,
    });
    const parsed = WriterCodexContextSchema.parse(ctx);
    expect(parsed.selectedCharacters).toHaveLength(1);
    const c = parsed.selectedCharacters[0]!;
    expect(c.name).toBe("沈砚");
    expect(c.role).toBe("protagonist");
    expect(c.motivation).toEqual({ surface: "查灭门", hidden: "复仇" });
    expect(c.voice?.forbiddenWords).toContain("绝杀");
    expect(c.voice?.catchphrases).toContain("且慢");
    expect(c.weaknesses).toContain("心软");
    expect(c.blindSpots).toContain("不疑故人");
    expect(c.quirkAllowlist).toContain("摩剑柄");
    expect(c.signatureTics).toContain("侧首");
    expect(c.growthCurrentStage).toBe("破执前夜");
    expect(c.growthArc?.initialFlaw).toBe("执念");
    expect(c.behavioralConstraints).toContain("不滥杀");
    expect(parsed.trace.budgetTokens).toBe(2000);
    expect(parsed.trace.usedTokens).toBeLessThanOrEqual(parsed.trace.budgetTokens);
    expect(parsed.trace.usedTokens).toBeGreaterThan(0);
    expect(parsed.trace.included.length).toBeGreaterThan(0);
  });

  it("every character depth field affects output when present", () => {
    const full = compileWriterCodexContext({
      entries: [protagonist()],
      planText: "沈砚",
      atChapter: 1,
      totalBudgetTokens: 9000,
    }).selectedCharacters[0]!;

    const without = (mutator: (e: CodexEntry) => CodexEntry) =>
      compileWriterCodexContext({
        entries: [mutator(protagonist())],
        planText: "沈砚",
        atChapter: 1,
        totalBudgetTokens: 9000,
      }).selectedCharacters[0]!;

    expect(full.motivation).toBeDefined();
    expect(
      without((e) => {
        if (e.kind !== "character") return e;
        const { motivation: _m, ...data } = e.data;
        return { ...e, data: { ...data, role: e.data.role } };
      }).motivation,
    ).toBeUndefined();

    expect(full.voice).toBeDefined();
    expect(
      without((e) => {
        if (e.kind !== "character") return e;
        const { voice: _v, ...data } = e.data;
        return { ...e, data: { ...data, role: e.data.role } };
      }).voice,
    ).toBeUndefined();

    expect(full.weaknesses.length).toBeGreaterThan(0);
    expect(
      without((e) => {
        if (e.kind !== "character") return e;
        return { ...e, data: { ...e.data, weaknesses: [] } };
      }).weaknesses,
    ).toEqual([]);

    expect(full.blindSpots.length).toBeGreaterThan(0);
    expect(
      without((e) => {
        if (e.kind !== "character") return e;
        return { ...e, data: { ...e.data, blindSpots: [] } };
      }).blindSpots,
    ).toEqual([]);

    expect(full.quirkAllowlist.length).toBeGreaterThan(0);
    expect(
      without((e) => {
        if (e.kind !== "character") return e;
        return { ...e, data: { ...e.data, quirkAllowlist: [] } };
      }).quirkAllowlist,
    ).toEqual([]);

    expect(full.signatureTics.length).toBeGreaterThan(0);
    expect(
      without((e) => {
        if (e.kind !== "character") return e;
        return { ...e, data: { ...e.data, signatureTics: [] } };
      }).signatureTics,
    ).toEqual([]);

    expect(full.growthCurrentStage).toBeDefined();
    expect(
      without((e) => {
        if (e.kind !== "character") return e;
        const { growthArc: _g, ...data } = e.data;
        return { ...e, data: { ...data, role: e.data.role } };
      }).growthCurrentStage,
    ).toBeUndefined();

    expect(full.behavioralConstraints.length).toBeGreaterThan(0);
    expect(
      without((e) => {
        if (e.kind !== "character") return e;
        return { ...e, data: { ...e.data, behavioralConstraints: [] } };
      }).behavioralConstraints,
    ).toEqual([]);
  });

  it("selects plan name/alias matches and outline-linked characters", () => {
    const ally = base({
      id: "codex:character:ally",
      kind: "character",
      name: "柳如烟",
      aliases: ["小柳"],
      data: {
        role: "ally",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const linked = base({
      id: "codex:character:linked",
      kind: "character",
      name: "王捕头",
      data: {
        role: "minor",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const ignored = base({
      id: "codex:character:noise",
      kind: "character",
      name: "路人甲",
      data: {
        role: "mentioned",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });

    const byAlias = compileWriterCodexContext({
      entries: [protagonist(), ally, linked, ignored],
      planText: "小柳递刀",
      atChapter: 3,
      totalBudgetTokens: 9000,
    });
    expect(byAlias.selectedCharacters.map((c) => c.id).sort()).toEqual(
      ["codex:character:ally", "codex:character:protag"].sort(),
    );

    const byOutline = compileWriterCodexContext({
      entries: [protagonist(), ally, linked, ignored],
      planText: "无匹配名字",
      atChapter: 3,
      totalBudgetTokens: 9000,
      outlineLinkedEntryIds: ["codex:character:linked"],
    });
    expect(byOutline.selectedCharacters.map((c) => c.id).sort()).toEqual(
      ["codex:character:linked", "codex:character:protag"].sort(),
    );

    const byCast = compileWriterCodexContext({
      entries: [protagonist(), ally, linked, ignored],
      planText: "无匹配名字",
      atChapter: 3,
      totalBudgetTokens: 9000,
      selectedEntryIds: ["codex:character:ally"],
    });
    expect(byCast.selectedCharacters.map((c) => c.id).sort()).toEqual(
      ["codex:character:ally", "codex:character:protag"].sort(),
    );
    expect(byCast.selectedCharacters.find((c) => c.id === "codex:character:ally")?.name).toBe(
      "柳如烟",
    );
  });

  it("filters archived, future revealChapter, and out-of-range visibility", () => {
    const archived = protagonist({
      id: "codex:character:arch",
      name: "归档人",
      status: "archived",
    });
    const future = protagonist({
      id: "codex:character:future",
      name: "未来人",
      revealChapter: 99,
      data: {
        role: "ally",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const outRange = protagonist({
      id: "codex:character:range",
      name: "区间外",
      visibilityRange: [20, 30],
      data: {
        role: "ally",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const ctx = compileWriterCodexContext({
      entries: [protagonist(), archived, future, outRange],
      planText: "归档人 未来人 区间外 沈砚",
      atChapter: 5,
      totalBudgetTokens: 9000,
    });
    expect(ctx.selectedCharacters.map((c) => c.id)).toEqual([
      "codex:character:protag",
    ]);
  });

  it("selects glossary by exact term/alias/outline; active cheats always; draft needs link/relevance", () => {
    const protag = protagonist({
      links: [{ targetId: "codex:cheat:linked-draft", role: "owns" }],
    });
    const glossaryMatch = base({
      id: "codex:glossary:sword",
      kind: "glossary",
      name: "玄铁",
      aliases: ["黑铁"],
      data: { fields: { 定义: "矿石" } },
    });
    const glossaryOutline = base({
      id: "codex:glossary:sect",
      kind: "glossary",
      name: "清玄门",
      data: { fields: { 地位: "门派" } },
    });
    const glossaryNoise = base({
      id: "codex:glossary:noise",
      kind: "glossary",
      name: "无关词",
      data: { fields: { x: "y" } },
    });
    // active → always included even when not mentioned
    const cheatActiveNoise = base({
      id: "codex:cheat:active-noise",
      kind: "cheat",
      name: "无关技",
      status: "active",
      data: {
        cheatType: "system",
        maxLevel: 1,
        abilities: ["noop"],
        usageConstraints: ["静默"],
      },
    });
    // draft + plan-mentioned
    const cheatPlanDraft = base({
      id: "codex:cheat:plan-draft",
      kind: "cheat",
      name: "望气术",
      status: "draft",
      data: {
        cheatType: "innate",
        maxLevel: 1,
        abilities: ["观气"],
        usageConstraints: ["需静心"],
        sideEffects: [],
      },
    });
    // draft + linked from protagonist
    const cheatLinkedDraft = base({
      id: "codex:cheat:linked-draft",
      kind: "cheat",
      name: "剑匣",
      status: "draft",
      data: {
        cheatType: "acquired",
        maxLevel: 3,
        abilities: ["藏剑"],
        usageConstraints: ["日限一次"],
        sideEffects: ["耗神"],
      },
    });
    // draft + no relevance → excluded
    const cheatDraftNoise = base({
      id: "codex:cheat:draft-noise",
      kind: "cheat",
      name: "草稿噪声",
      status: "draft",
      data: {
        cheatType: "system",
        maxLevel: 1,
        abilities: ["x"],
        usageConstraints: [],
      },
    });

    const ctx = compileWriterCodexContext({
      entries: [
        protag,
        glossaryMatch,
        glossaryOutline,
        glossaryNoise,
        cheatActiveNoise,
        cheatPlanDraft,
        cheatLinkedDraft,
        cheatDraftNoise,
      ],
      planText: "沈砚用望气术辨认玄铁",
      atChapter: 5,
      totalBudgetTokens: 9000,
      outlineLinkedEntryIds: ["codex:glossary:sect"],
    });

    expect(ctx.glossary.map((g) => g.id).sort()).toEqual(
      ["codex:glossary:sect", "codex:glossary:sword"].sort(),
    );
    expect(ctx.cheats.map((c) => c.id).sort()).toEqual(
      [
        "codex:cheat:active-noise",
        "codex:cheat:linked-draft",
        "codex:cheat:plan-draft",
      ].sort(),
    );
    const linked = ctx.cheats.find((c) => c.id === "codex:cheat:linked-draft")!;
    expect(linked.constraints).toContain("日限一次");
    expect(linked.sideEffects).toContain("耗神");
  });

  it("does not select glossary entries by generic field labels", () => {
    const glossary = base({
      id: "codex:glossary:noise-label",
      kind: "glossary",
      name: "玄门秘语",
      data: { fields: { 定义: "不应仅凭字段名命中", 说明: "同样不应命中" } },
    });

    const ctx = compileWriterCodexContext({
      entries: [protagonist(), glossary],
      planText: "沈砚需要说明这一行为的定义。",
      atChapter: 5,
      totalBudgetTokens: 9000,
    });

    expect(ctx.glossary).toEqual([]);
    expect(ctx.trace.included.some((row) => row.id === glossary.id)).toBe(false);
  });

  it("hardRules cover world/genre, behavioral, forbidden words, cheat constraints, generic spoiler guard", () => {
    const world = base({
      id: "codex:world_rule:power",
      kind: "world_rule",
      name: "力量上限",
      data: {
        ruleType: "power_ceiling",
        scope: "universal",
        constraints: ["不可飞升"],
        forbiddenAbilities: ["瞬移"],
      },
    });
    const genre = base({
      id: "codex:world_rule:genre",
      kind: "world_rule",
      name: "题材锁",
      data: {
        ruleType: "genre_contract",
        scope: "universal",
        constraints: ["禁穿越现代"],
      },
    });
    const secret = base({
      id: "codex:secret:dark",
      kind: "secret",
      name: "灭门真相",
      data: {
        text: "SECRET_BODY_MUST_NOT_LEAK",
        secretKind: "plot",
        status: "hidden",
        clues: [],
        authorApproved: true,
        revealSchedule: "ch30",
      },
    });

    const ctx = compileWriterCodexContext({
      entries: [protagonist(), world, genre, secret],
      planText: "沈砚",
      atChapter: 5,
      totalBudgetTokens: 9000,
    });

    const rules = ctx.hardRules.join("\n");
    expect(rules).toContain("不可飞升");
    expect(rules).toContain("瞬移");
    expect(rules).toContain("禁穿越现代");
    expect(rules).toContain("不滥杀");
    expect(rules).toContain("绝杀");
    expect(ctx.hardRules).toContain(GENERIC_SPOILER_GUARD);
    expect(rules).not.toContain("灭门真相");
    expect(rules).not.toContain("SECRET_BODY_MUST_NOT_LEAK");

    // truthful hard-rule trace source id/kind/path
    const worldTrace = ctx.trace.included.find(
      (r) => r.id === "codex:world_rule:power" && r.kind === "world_rule",
    );
    expect(worldTrace).toBeDefined();
    expect(worldTrace!.path).toMatch(/hardRules\.world_rule/);
    const charTrace = ctx.trace.included.find(
      (r) => r.id === "codex:character:protag" && r.field === "hardRules",
    );
    expect(charTrace?.kind).toBe("character");
    const secretTrace = ctx.trace.included.find((r) => r.kind === "secret");
    expect(secretTrace?.id).toBe("codex:secret:spoiler-guard");
    expect(secretTrace?.path).toBe("hardRules.secret.spoiler-guard");
  });

  it("never leaks unknownInfo, secret body/clues, or unrevealed secret name", () => {
    const secret = base({
      id: "codex:secret:x",
      kind: "secret",
      name: "暗桩UNIQUE_SECRET_NAME",
      data: {
        text: "UNREVEALED_SECRET_TEXT_XYZ",
        secretKind: "identity",
        status: "hidden",
        clues: [{ id: "c1", text: "CLUE_LEAK", plantedChapter: 1 }],
        authorApproved: false,
      },
    });
    const ctx = compileWriterCodexContext({
      entries: [protagonist(), secret],
      planText: "沈砚",
      atChapter: 5,
      totalBudgetTokens: 9000,
    });
    const blob = JSON.stringify(ctx);
    expect(blob).not.toContain("SECRET_UNKNOWN_LEAK_MARKER");
    expect(blob).not.toContain("UNREVEALED_SECRET_TEXT_XYZ");
    expect(blob).not.toContain("CLUE_LEAK");
    expect(blob).not.toContain("暗桩UNIQUE_SECRET_NAME");
    expect(ctx.hardRules).toContain(GENERIC_SPOILER_GUARD);
  });

  it("preserves safe character state in budgeted excerpt unit (no unknownInfo)", () => {
    const rich = protagonist({
      data: {
        role: "protagonist",
        contrastDetail: "冷面热心",
        currentLocation: "旧京南巷",
        currentState: "负伤",
        knownInfo: ["公开履历", "持旧剑"],
        unknownInfo: ["SECRET_UNKNOWN_LEAK_MARKER"],
        behavioralConstraints: ["不滥杀"],
        motivation: { surface: "查灭门", hidden: "复仇" },
      },
    });
    const ctx = compileWriterCodexContext({
      entries: [rich],
      planText: "沈砚",
      atChapter: 5,
      totalBudgetTokens: 9000,
    });
    const c = ctx.selectedCharacters[0]!;
    expect(c.excerpt).toBeDefined();
    expect(c.excerpt).toContain("冷面热心");
    expect(c.excerpt).toContain("旧京南巷");
    expect(c.excerpt).toContain("负伤");
    expect(c.excerpt).toContain("公开履历");
    expect(c.excerpt).not.toContain("SECRET_UNKNOWN_LEAK_MARKER");
    expect(
      ctx.trace.included.some(
        (r) => r.id === rich.id && r.field === "excerpt",
      ),
    ).toBe(true);
  });

  it("preserves migrated V1 role content and lossless raw book rules", () => {
    const legacyCharacter = protagonist({
      legacyKeys: ["roles:沈砚", "tier:major"],
      data: {
        role: "protagonist",
        legacyRoleContent: "V1_ROLE_PROFILE_MARKER：冷面书生，绝不背弃同伴。",
        behavioralConstraints: [],
        knownInfo: [],
        unknownInfo: [],
      },
    });
    const legacyRules = base({
      id: "codex:world_rule:book-rules",
      kind: "world_rule",
      name: "book_rules",
      legacyKeys: ["bookRules"],
      data: {
        ruleType: "genre_contract",
        scope: "universal",
        constraints: [],
        raw: "V1_RAW_RULE_MARKER\nprotagonist:\n  personalityLock: [冷, 执]",
      },
    });

    const ctx = compileWriterCodexContext({
      entries: [legacyCharacter, legacyRules],
      planText: "沈砚入城",
      atChapter: 5,
      totalBudgetTokens: 9000,
    });

    expect(ctx.selectedCharacters[0]?.legacyRoleContent).toContain(
      "V1_ROLE_PROFILE_MARKER",
    );
    expect(ctx.hardRules.join("\n")).toContain("V1_RAW_RULE_MARKER");
    expect(ctx.trace.included).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: legacyCharacter.id,
        field: "legacyRoleContent",
      }),
      expect.objectContaining({
        id: legacyRules.id,
        path: expect.stringContaining(".raw"),
      }),
    ]));
  });

  it("budget drop produces deterministic included/dropped token trace", () => {
    const rich = protagonist();
    const glossary = base({
      id: "codex:glossary:pad",
      kind: "glossary",
      name: "冗长术语",
      data: {
        fields: {
          a: "x".repeat(400),
          b: "y".repeat(400),
          c: "z".repeat(400),
        },
      },
    });
    const cheat = base({
      id: "codex:cheat:pad",
      kind: "cheat",
      name: "冗长外挂",
      aliases: ["冗长外挂"],
      data: {
        cheatType: "system",
        maxLevel: 9,
        abilities: ["能".repeat(80)],
        usageConstraints: ["约".repeat(80)],
        sideEffects: ["副作用".repeat(40)],
      },
    });

    const tight = compileWriterCodexContext({
      entries: [rich, glossary, cheat],
      planText: "沈砚 冗长术语 冗长外挂",
      atChapter: 5,
      totalBudgetTokens: 120, // budget = min(2000, 40) = 40
    });

    WriterCodexContextSchema.parse(tight);
    expect(tight.trace.budgetTokens).toBe(40);
    expect(tight.trace.usedTokens).toBeLessThanOrEqual(40);
    expect(tight.trace.dropped.length).toBeGreaterThan(0);
    for (const d of tight.trace.dropped) {
      expect(d.reason.length).toBeGreaterThan(0);
      expect(d.path !== undefined || d.field !== undefined).toBe(true);
    }
    const includedSum = tight.trace.included.reduce((s, r) => s + r.tokens, 0);
    expect(includedSum).toBeLessThanOrEqual(tight.trace.usedTokens);

    const again = compileWriterCodexContext({
      entries: [rich, glossary, cheat],
      planText: "沈砚 冗长术语 冗长外挂",
      atChapter: 5,
      totalBudgetTokens: 120,
    });
    expect(again).toEqual(tight);
  });

  it("dependency gate: fields without identity/definition are dep-dropped with zero charge", () => {
    // Expensive identity (won't fit) + cheap depth fields (would fit alone).
    // No hard-rule-producing fields so budget is not pre-eaten.
    const heavy = base({
      id: "codex:character:heavy",
      kind: "character",
      name: "沈".repeat(80),
      data: {
        role: "protagonist",
        motivation: { surface: "表", hidden: "里" },
        weaknesses: ["弱"],
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const fatCheat = base({
      id: "codex:cheat:fat",
      kind: "cheat",
      name: "金".repeat(80),
      status: "active",
      data: {
        cheatType: "system",
        maxLevel: 9,
        abilities: ["能".repeat(80)],
        usageConstraints: [],
        sideEffects: [],
      },
    });
    const fatGloss = base({
      id: "codex:glossary:fat",
      kind: "glossary",
      name: "词".repeat(80),
      data: { fields: { k: "v" } },
    });

    const ctx = compileWriterCodexContext({
      entries: [heavy, fatCheat, fatGloss],
      planText: fatGloss.name,
      atChapter: 1,
      totalBudgetTokens: 30, // budget = 10
    });

    WriterCodexContextSchema.parse(ctx);
    expect(ctx.trace.budgetTokens).toBe(10);

    // No unbudgeted materialization of dropped identities
    expect(ctx.selectedCharacters).toEqual([]);
    expect(ctx.cheats).toEqual([]);
    expect(ctx.glossary).toEqual([]);

    const depDrops = ctx.trace.dropped.filter((d) =>
      d.reason.startsWith("missing dependency:"),
    );
    expect(depDrops.length).toBeGreaterThan(0);
    for (const d of depDrops) {
      expect(d.reason.length).toBeGreaterThan(0);
    }
    const includedSum = ctx.trace.included.reduce((s, r) => s + r.tokens, 0);
    expect(ctx.trace.usedTokens).toBe(includedSum);
    expect(ctx.trace.usedTokens).toBeLessThanOrEqual(ctx.trace.budgetTokens);

    // no depth field included without identity
    expect(
      ctx.trace.included.some(
        (r) =>
          (r.kind === "character" || r.kind === "cheat" || r.kind === "glossary") &&
          r.field !== "identity" &&
          r.field !== "definition",
      ),
    ).toBe(false);
  });

  it("cheat definition only stores billed fields; dropped constraints/sideEffects absent", () => {
    const cheat = base({
      id: "codex:cheat:partial",
      kind: "cheat",
      name: "望气",
      status: "active",
      data: {
        cheatType: "innate",
        maxLevel: 3,
        currentLevel: 1,
        progress: "初窥",
        abilities: ["观气"],
        usageConstraints: ["日限一次", "需静心"],
        sideEffects: ["耗神", "眼酸"],
      },
    });

    // Generous budget → all present and definition mirrors billed units
    const full = compileWriterCodexContext({
      entries: [cheat, protagonist({ data: {
        role: "protagonist",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      } })],
      planText: "沈砚",
      atChapter: 1,
      totalBudgetTokens: 9000,
    });
    const fullSlot = full.cheats.find((c) => c.id === cheat.id)!;
    expect(fullSlot.definition.usageConstraints).toEqual(["日限一次", "需静心"]);
    expect(fullSlot.definition.sideEffects).toEqual(["耗神", "眼酸"]);
    expect(fullSlot.definition.currentLevel).toBe(1);
    expect(fullSlot.definition.progress).toBe("初窥");
    expect(fullSlot.constraints).toEqual(["日限一次", "需静心"]);
    expect(fullSlot.sideEffects).toEqual(["耗神", "眼酸"]);

    // Tiny budget after hard rules: definition may fit, constraints/sideEffects drop
    // Use very long constraints so they exceed remaining budget once definition taken.
    const longConstraintCheat = base({
      id: "codex:cheat:long-c",
      kind: "cheat",
      name: "C",
      status: "active",
      data: {
        cheatType: "system",
        maxLevel: 1,
        abilities: ["a"],
        usageConstraints: ["约".repeat(200)],
        sideEffects: ["副".repeat(200)],
      },
    });
    const slimProtag = base({
      id: "codex:character:slim",
      kind: "character",
      name: "甲",
      data: {
        role: "protagonist",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const partial = compileWriterCodexContext({
      entries: [longConstraintCheat, slimProtag],
      planText: "甲",
      atChapter: 1,
      totalBudgetTokens: 200, // budget ~66
    });
    const blob = JSON.stringify(partial);
    // Any constraint/sideEffect string marked dropped must not remain in payload
    for (const d of partial.trace.dropped) {
      if (d.kind === "cheat" && (d.field === "constraints" || d.field === "sideEffects")) {
        // definition.usageConstraints / sideEffects must be empty or absent of dropped text
        const slot = partial.cheats.find((c) => c.id === d.id);
        if (slot) {
          if (d.field === "constraints") {
            expect(slot.constraints).toEqual([]);
            expect(slot.definition.usageConstraints).toEqual([]);
          }
          if (d.field === "sideEffects") {
            expect(slot.sideEffects).toEqual([]);
            expect(slot.definition.sideEffects ?? []).toEqual([]);
          }
        }
      }
    }
    // When definition itself dropped, no cheat slot
    const defDropped = partial.trace.dropped.some(
      (d) => d.id === longConstraintCheat.id && d.field === "definition",
    );
    if (defDropped) {
      expect(partial.cheats.find((c) => c.id === longConstraintCheat.id)).toBeUndefined();
    }
    expect(blob).toBeDefined();
  });

  it("revealed secret does not inject body into slots; unrevealed stays guarded only", () => {
    const revealed = base({
      id: "codex:secret:shown",
      kind: "secret",
      name: "已揭",
      data: {
        text: "REVEALED_OK_BUT_NOT_SLOT",
        secretKind: "plot",
        status: "revealed",
        clues: [],
        revealChapter: 1,
        authorApproved: true,
        revealSchedule: "done",
      },
    });
    const ctx = compileWriterCodexContext({
      entries: [protagonist(), revealed],
      planText: "沈砚",
      atChapter: 5,
      totalBudgetTokens: 9000,
    });
    // No secret slots exist — body should not appear in characters/glossary/cheats
    const blob = JSON.stringify({
      selectedCharacters: ctx.selectedCharacters,
      cheats: ctx.cheats,
      glossary: ctx.glossary,
    });
    expect(blob).not.toContain("REVEALED_OK_BUT_NOT_SLOT");
  });
});
