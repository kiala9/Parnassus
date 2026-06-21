import { describe, expect, it } from "vitest";
import { emptyRuntimeState, type RuntimeState, type TemporalFact } from "@muses/writing-contracts";
import type { NarrativeReadModel } from "./read-model.js";
import { compileContext } from "./compile.js";
import { buildPlannerContext } from "./planner-context.js";
import { buildPlannerInput } from "./planner-input.js";
import { buildRetrievalIndex, generateCandidates } from "./candidates.js";
import { buildAliasMap, normalizeQuery } from "./normalize.js";
import { effectiveSecrets } from "./secrets.js";
import { matchScore, retrieve } from "./retrieval.js";

function staleState(): RuntimeState {
  const state = emptyRuntimeState();
  state.characters = [{ id: "stale", name: "旧人", role: "ally", aliases: ["旧名"], knownInfo: [], unknownInfo: [] }];
  state.hooks = [{
    id: "stale-hook",
    description: "旧伏笔",
    status: "progressing",
    type: "mystery",
    startChapter: 1,
    lastAdvancedChapter: 1,
    expectedPayoff: "旧回收",
    payoffTiming: "near-term",
  }];
  state.secrets = [{ id: "stale-secret", text: "旧秘密", revealChapter: 10, status: "hidden", clues: [], createdAt: "t" }];
  state.summaries = [{ chapter: 1, title: "旧章", characters: [], events: "旧摘要", kind: "chapter" }];
  state.temporalFacts = [fact({ id: "f-read", subject: "新人", predicate: "拥有", object: "新钥匙" })];
  return state;
}

function readModel(): NarrativeReadModel {
  return {
    characters: [{ id: "fresh", name: "新人", role: "protagonist", aliases: ["新名"], currentState: "新状态", knownInfo: [], unknownInfo: [] }],
    hooks: [{
      id: "fresh-hook",
      description: "新伏笔",
      status: "progressing",
      type: "mystery",
      startChapter: 1,
      lastAdvancedChapter: 2,
      expectedPayoff: "新回收",
      payoffTiming: "mid-arc",
    }],
    secrets: [{ id: "fresh-secret", text: "新秘密", revealChapter: 5, status: "hidden", clues: [], createdAt: "t" }],
    summaries: [{ chapter: 2, title: "新章", characters: [], events: "新摘要", kind: "chapter" }],
  };
}

function fact(over: Partial<TemporalFact> = {}): TemporalFact {
  return {
    id: "f",
    subject: "新人",
    predicate: "拥有",
    object: "新钥匙",
    validFrom: 1,
    validUntil: null,
    sourceChapter: 1,
    provenance: "extracted",
    confidence: 0.9,
    status: "canonical",
    ...over,
  };
}

function assertCodexSeededThrows(fn: (state: RuntimeState) => unknown): void {
  const state = staleState();
  state.codexSeeded = true;
  expect(() => fn(state)).toThrow(/codexSeeded=true|readModel not provided/);
}

describe("memory read sites use NarrativeReadModel", () => {
  it("compileContext reads summaries, hooks, and characters from readModel", () => {
    const state = staleState();
    const out = compileContext({
      state,
      readModel: readModel(),
      plan: { frontmatter: { chapter: 3, threadRefs: [] }, body: "新人来到" },
      atChapter: 3,
      recentSummaryCount: 5,
    });
    expect(out.recent.map((i) => i.excerpt).join("\n")).toContain("新摘要");
    expect(out.recent.map((i) => i.excerpt).join("\n")).toContain("新伏笔");
    expect(out.query.map((i) => i.excerpt).join("\n")).toContain("新人");
    expect(out.recent.map((i) => i.excerpt).join("\n")).not.toContain("旧摘要");
  });

  it("planner context and planner input read from readModel", () => {
    const state = staleState();
    const rm = readModel();
    expect(buildPlannerContext(state, 3, undefined, rm)).toMatchObject({
      protagonistState: "新状态",
      recentSummaries: expect.stringContaining("新摘要"),
      relevantThreads: expect.stringContaining("fresh-hook"),
    });
    expect(buildPlannerInput(state, 3, {}, rm)).toMatchObject({
      protagonistState: "新状态",
      recentSummaries: expect.stringContaining("新摘要"),
      relevantThreads: expect.stringContaining("fresh-hook"),
    });
  });

  it("candidate and normalize helpers resolve entities from readModel", () => {
    const state = staleState();
    const rm = readModel();
    expect(buildAliasMap(state, rm).get("新名")).toBe("fresh");
    const normalized = normalizeQuery({ atChapter: 2, purpose: "write_chapter", subject: "新名" }, state, rm);
    expect(normalized.entityIds).toContain("fresh");
    expect(buildRetrievalIndex(state, rm).byEntity.get("fresh")).toEqual(["f-read"]);
    const candidates = generateCandidates(normalized, state, rm).map((c) => c.fact.id);
    expect(candidates).toContain("f-read");
  });

  it("secret and retrieval helpers read from readModel", () => {
    const state = staleState();
    const rm = readModel();
    expect(effectiveSecrets(state, rm).map((s) => s.id)).toEqual(["fresh-secret"]);
    const q = normalizeQuery({ atChapter: 2, purpose: "write_chapter", subject: "新名" }, state, rm);
    expect(matchScore(fact(), q, state, rm)).toBeGreaterThan(0);
    expect(retrieve({ atChapter: 2, purpose: "write_chapter", subject: "新名" }, state, undefined, rm).map((r) => r.fact.id)).toEqual(["f-read"]);
  });

  it("memory helpers fail loud when codexSeeded=true and readModel is missing", () => {
    assertCodexSeededThrows((state) => compileContext({ state, plan: { frontmatter: { chapter: 3, threadRefs: [] }, body: "旧人" }, atChapter: 3 }));
    assertCodexSeededThrows((state) => buildPlannerContext(state, 3));
    assertCodexSeededThrows((state) => buildPlannerInput(state, 3));
    assertCodexSeededThrows((state) => buildAliasMap(state));
    assertCodexSeededThrows((state) => normalizeQuery({ atChapter: 3, purpose: "write_chapter", subject: "旧人" }, state));
    assertCodexSeededThrows((state) => buildRetrievalIndex(state));
    assertCodexSeededThrows((state) => generateCandidates(normalizeQuery({ atChapter: 3, purpose: "context_compile" }, { ...state, codexSeeded: false }), state));
    assertCodexSeededThrows((state) => effectiveSecrets(state));
    assertCodexSeededThrows((state) => retrieve({ atChapter: 3, purpose: "write_chapter", subject: "旧人" }, state));
  });

  it("codexSeeded=false preserves legacy RuntimeState fallback", () => {
    const state = staleState();
    expect(buildPlannerContext(state, 3).relevantThreads).toContain("stale-hook");
    expect(buildAliasMap(state).get("旧名")).toBe("stale");
    expect(effectiveSecrets(state).map((s) => s.id)).toEqual(["stale-secret"]);
  });
});
