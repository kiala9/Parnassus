import { describe, it, expect } from "vitest";
import {
  buildTasteDelta,
  effectiveTasteRules,
  renderTasteSpec,
  renderTasteForAuditor,
  seedDefaultTasteRules,
} from "./taste.js";

const ctx = {
  tasteRuleId: "t1",
  createdAt: "2026-06-03T00:00:00Z",
  decidedAtChapter: 5,
};

describe("buildTasteDelta", () => {
  it("builds upsert rule (user_declared) + delta", () => {
    const { rule, delta } = buildTasteDelta(
      { text: "少用比喻", category: "diction", severity: "soft" },
      ctx,
    );
    expect(rule.source).toBe("user_declared");
    expect(delta.tasteRuleOps!.upsert[0]!.text).toBe("少用比喻");
  });

  it("retract via supersedes setStatus", () => {
    const { delta } = buildTasteDelta(
      { text: "x", category: "diction", severity: "soft", supersedes: "t0" },
      ctx,
    );
    expect(delta.tasteRuleOps!.setStatus).toEqual([{ id: "t0", status: "retracted" }]);
  });
});

describe("renderTasteSpec (writer styleSpec)", () => {
  it("renders active rules with severity tag, skips retracted", () => {
    const rules = [
      { id: "t1", text: "少用比喻", category: "diction" as const, severity: "hard" as const, bannedTokens: [], source: "seeded" as const, status: "active" as const, createdAt: "t" },
      { id: "t2", text: "废", category: "diction" as const, severity: "soft" as const, bannedTokens: [], source: "seeded" as const, status: "retracted" as const, createdAt: "t" },
    ];
    const out = renderTasteSpec(rules);
    expect(out.join("\n")).toContain("少用比喻");
    expect(out.join("\n")).not.toContain("废");
  });
});

describe("renderTasteForAuditor", () => {
  it("includes bannedTokens as 禁用词", () => {
    const rules = [{
      id: "t1",
      text: "控AI腔",
      category: "ai-tell" as const,
      severity: "hard" as const,
      bannedTokens: ["仿佛", "不禁"],
      source: "seeded" as const,
      status: "active" as const,
      createdAt: "t",
      group: "词汇",
    }];
    const out = renderTasteForAuditor(rules);
    expect(out).toContain("仿佛");
    expect(out).toContain("不禁");
  });
});

describe("seedDefaultTasteRules", () => {
  it("seeds corpus rules with seeded source + ids", () => {
    const rules = seedDefaultTasteRules({
      at: () => "2026-06-03T00:00:00Z",
      id: (i) => `seed-${i}`,
    });
    expect(rules.length).toBeGreaterThan(20);
    expect(rules.every((r) => r.source === "seeded" && r.status === "active")).toBe(true);
    expect(rules.some((r) => r.category === "ai-tell" && r.bannedTokens.length > 0)).toBe(true);
  });
});

describe("effectiveTasteRules", () => {
  it("returns computed corpus defaults when the ledger is empty", () => {
    const rules = effectiveTasteRules({ tasteRules: [] });

    expect(rules.length).toBeGreaterThan(20);
    expect(rules.every((r) => r.source === "seeded")).toBe(true);
  });

  it("returns only active persisted rules when the ledger is non-empty", () => {
    const rules = effectiveTasteRules({
      tasteRules: [
        {
          id: "t-active",
          text: "少用比喻",
          category: "diction",
          severity: "soft",
          bannedTokens: [],
          source: "user_declared",
          status: "active",
          createdAt: "2026-06-03T00:00:00Z",
        },
        {
          id: "t-retracted",
          text: "废弃规则",
          category: "diction",
          severity: "soft",
          bannedTokens: [],
          source: "user_declared",
          status: "retracted",
          createdAt: "2026-06-03T00:00:00Z",
        },
      ],
    });

    expect(rules).toHaveLength(1);
    expect(rules[0]?.id).toBe("t-active");
    expect(rules[0]?.source).toBe("user_declared");
  });
});
