import { describe, it, expect } from "vitest";
import { compileContext, type CompileContextInput } from "./compile.js";
import { buildNarrativeReadModel } from "./read-model.js";
import { emptyRuntimeState, type RuntimeState, type TemporalFact } from "@muses/writing-contracts";
import { readModelFromState } from "../../test-support/read-model-from-state.js";

function fact(over: Partial<TemporalFact> = {}): TemporalFact {
  return {
    id: "f", subject: "林烬", predicate: "规则", object: "灵脉不可逆流",
    validFrom: 1, validUntil: null, sourceChapter: 1,
    provenance: "authored", confidence: 0.9, status: "canonical", ...over,
  };
}
function plan(over: Record<string, unknown> = {}) {
  return { frontmatter: { chapter: 8, threadRefs: [], ...(over.frontmatter as object ?? {}) }, body: String(over.body ?? "") } as never;
}
function stateWith(over: Partial<RuntimeState> = {}): RuntimeState {
  return { ...emptyRuntimeState(), ...over };
}
function input(over: Partial<CompileContextInput> = {}): CompileContextInput {
  const state = over.state ?? stateWith();
  const base: CompileContextInput = { state, plan: plan(), atChapter: 8, readModel: readModelFromState(state) };
  return { ...base, ...over, readModel: over.readModel ?? readModelFromState(over.state ?? state) };
}

describe("compileContext L1 long-term", () => {
  it("includes non-empty bible storyFrame but never legacy bookRules", () => {
    const state = stateWith({
      bookBible: {
        storyFrame: "少年逆袭",
        volumeMap: "",
        roles: "",
        bookRules: "LEGACY_RULE_MUST_NOT_REACH_WRITER",
        rawPendingHooks: "",
      },
    });
    const out = compileContext(input({ state }));
    const ids = out.longTerm.map((i) => i.sourceId);
    expect(ids).toContain("bible/storyFrame");
    expect(ids).not.toContain("bible/bookRules");
    expect(JSON.stringify(out)).not.toContain("LEGACY_RULE_MUST_NOT_REACH_WRITER");
    expect(out.longTerm.every((i) => i.layer === "long_term" && i.reason.length > 0)).toBe(true);
  });

  it("codexSeeded does not affect compiled context after legacy bookRules retirement", () => {
    const bookBible = {
      storyFrame: "少年逆袭",
      volumeMap: "",
      roles: "",
      bookRules: "LEGACY_RULE_MUST_NOT_REACH_WRITER",
      rawPendingHooks: "",
    };
    const unseededState = stateWith({ codexSeeded: false, bookBible });
    const seededState = stateWith({ codexSeeded: true, bookBible });
    const unseeded = compileContext(input({
      state: unseededState,
      readModel: buildNarrativeReadModel({ state: unseededState, codexEntries: [] }),
    }));
    const seeded = compileContext(input({
      state: seededState,
      readModel: buildNarrativeReadModel({ state: seededState, codexEntries: [] }),
    }));

    expect(unseeded).toEqual(seeded);
    for (const out of [unseeded, seeded]) {
      expect(out.longTerm.map((item) => item.sourceId)).toContain("bible/storyFrame");
      expect(out.longTerm.map((item) => item.sourceId)).not.toContain("bible/bookRules");
      expect(JSON.stringify(out)).not.toContain("LEGACY_RULE_MUST_NOT_REACH_WRITER");
    }
  });

  it("includes world_rule / character_core facts via retrieve, reason = explanation", () => {
    const state = stateWith({ temporalFacts: [fact({ id: "wr1", predicate: "规则", object: "灵脉不可逆流" })] });
    const out = compileContext(input({ state }));
    const f = out.longTerm.find((i) => i.sourceId === "wr1");
    expect(f?.sourceKind).toBe("fact");
    expect(f?.reason.length).toBeGreaterThan(0);
    expect(f?.excerpt).toContain("灵脉");
  });
});

import type { ChapterSummary, Hook } from "@muses/writing-contracts";

function summary(ch: number, over: Partial<ChapterSummary> = {}): ChapterSummary {
  return { chapter: ch, title: `第${ch}章`, characters: [], events: `第${ch}章发生的事`, kind: "chapter", ...over };
}
function hook(over: Partial<Hook> = {}): Hook {
  return {
    id: "H1", description: "黑伞人身份", status: "near_payoff", type: "mystery",
    startChapter: 1, lastAdvancedChapter: 5, expectedPayoff: "揭示", payoffTiming: "mid-arc",
    promoted: false, coreHook: false, dependsOn: [], ...over,
  };
}

describe("compileContext L2 recent", () => {
  it("takes the most recent N chapter summaries below atChapter, newest-first", () => {
    const state = stateWith({ summaries: [summary(3), summary(5), summary(7), summary(9)] });
    const out = compileContext(input({ state, atChapter: 8, recentSummaryCount: 2 }));
    const chs = out.recent.filter((i) => i.sourceKind === "summary").map((i) => i.sourceId);
    expect(chs).toEqual(["summary/7", "summary/5"]); // 9 is >= atChapter 8, excluded; newest-first
  });

  it("includes active hooks only (planted/progressing/pressured/near_payoff), not resolved/deferred", () => {
    const state = stateWith({ hooks: [hook({ id: "act", status: "near_payoff" }), hook({ id: "done", status: "resolved" })] });
    const out = compileContext(input({ state, atChapter: 8 }));
    const ids = out.recent.filter((i) => i.sourceKind === "hook").map((i) => i.sourceId);
    expect(ids).toContain("hook/act");
    expect(ids).not.toContain("hook/done");
  });

  it("hook reason carries status + chapters since last advanced; coreHook gets higher priority", () => {
    const state = stateWith({ hooks: [hook({ id: "core", coreHook: true, lastAdvancedChapter: 5 }), hook({ id: "plain", coreHook: false, lastAdvancedChapter: 5 })] });
    const out = compileContext(input({ state, atChapter: 8 }));
    const core = out.recent.find((i) => i.sourceId === "hook/core")!;
    const plain = out.recent.find((i) => i.sourceId === "hook/plain")!;
    expect(core.reason).toContain("距上次推进 3 章");
    expect(core.priority).toBeGreaterThan(plain.priority);
  });
});

describe("compileContext L3 query", () => {
  it("retrieves plan-relevant facts into the query layer", () => {
    const state = stateWith({
      characters: [{ id: "char_lin", name: "林烬", role: "protagonist", tags: [], aliases: ["小林"], knownInfo: [], unknownInfo: [] }],
      temporalFacts: [fact({ id: "q1", subject: "林烬", predicate: "拥有", object: "黑钥匙", provenance: "extracted", confidence: 0.8 })],
    });
    const out = compileContext(input({ state, plan: plan({ body: "林烬走进密室" }), atChapter: 8 }));
    const ids = out.query.map((i) => i.sourceId);
    expect(ids).toContain("q1");
  });

  it("dedups a fact already surfaced in L1 (keeps L1, drops from query)", () => {
    const state = stateWith({
      temporalFacts: [fact({ id: "dup", predicate: "规则", object: "灵脉不可逆流" })], // world_rule → L1
    });
    const out = compileContext(input({ state, plan: plan({ body: "灵脉" }), atChapter: 8 }));
    expect(out.longTerm.some((i) => i.sourceId === "dup")).toBe(true);
    expect(out.query.some((i) => i.sourceId === "dup")).toBe(false);
  });
});

describe("compileContext budget truncation", () => {
  it("drops lowest-priority items past budget and records them in trace; L1 never dropped", () => {
    const longBody = "字".repeat(400); // ~160 tokens each
    const hooks = Array.from({ length: 20 }, (_, i) => hook({ id: `h${i}`, description: longBody, status: "progressing", lastAdvancedChapter: 1 }));
    const state = stateWith({
      bookBible: {
        storyFrame: "锚",
        volumeMap: "",
        roles: "",
        bookRules: "LEGACY_BUDGET_RULE_MUST_NOT_REACH_WRITER",
        rawPendingHooks: "",
      },
      hooks,
    });
    const out = compileContext(input({ state, atChapter: 8, budgetTokens: 500 }));
    expect(out.trace.dropped.length).toBeGreaterThan(0);
    expect(out.trace.usedTokens).toBeLessThanOrEqual(out.trace.budgetTokens + 1);
    // L1 bible anchors survive even under tight budget
    const survivingIds = [...out.longTerm, ...out.recent, ...out.query].map((i) => i.sourceId);
    expect(survivingIds).toContain("bible/storyFrame");
    expect(survivingIds).not.toContain("bible/bookRules");
    expect(JSON.stringify(out)).not.toContain("LEGACY_BUDGET_RULE_MUST_NOT_REACH_WRITER");
  });

  it("under a generous budget nothing is dropped", () => {
    const state = stateWith({ hooks: [hook({ status: "progressing" })] });
    const out = compileContext(input({ state, atChapter: 8, budgetTokens: 100000 }));
    expect(out.trace.dropped).toEqual([]);
  });
});
