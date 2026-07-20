import { describe, it, expect } from "vitest";
import {
  emptyRuntimeState,
  type CodexEntry,
  type RuntimeState,
  type StoryConflictWarning,
  type ContinuityAuditReview,
} from "@muses/writing-contracts";
import {
  projectPreflightSignal,
  buildContinuityAuditorInput,
  buildValidContinuityCacheEntry,
  buildClosedContinuityCacheEntry,
  renderTruthExcerpt,
} from "./continuity-gate.js";
import { readModelFromState } from "../../test-support/read-model-from-state.js";
import type { NarrativeReadModel } from "../memory/read-model.js";

/**
 * The world_rule entry the legacy→Codex migration produces for bookBible.bookRules
 * (legacy-codex-migration.ts): canonical id, `raw` carrying the original prose,
 * `constraints` still empty until a later reconcile pass fills it.
 */
function bookRulesEntry(raw: string): CodexEntry {
  return {
    id: "codex:world_rule:book-rules",
    kind: "world_rule",
    name: "Book Rules",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "migrated",
    legacyKeys: ["bookBible/bookRules"],
    sourceChapter: 0,
    createdAt: "2026-07-20T00:00:00.000Z",
    updatedAt: "2026-07-20T00:00:00.000Z",
    data: {
      ruleType: "general",
      scope: "universal",
      constraints: [],
      raw,
    },
  } as CodexEntry;
}

const warning: StoryConflictWarning = {
  id: "sc-1",
  kind: "missing_transition",
  severity: "warn",
  subject: "主角",
  predicateFamily: "location",
  oldFactIds: ["f1"],
  newFactIds: ["f2"],
  chapters: [49, 50],
  explanation: "边关→皇城无转场",
  suggestedAction: "补转场",
};

function stateWith(over: Partial<RuntimeState>): RuntimeState {
  return { ...emptyRuntimeState(), ...over };
}

const unsettledReview: ContinuityAuditReview = {
  reviewId: "cr-old",
  chapterRange: { from: 31, to: 40 },
  status: "blocked",
  issues: [
    { id: "old-1", severity: "block", kind: "direct_contradiction", title: "矛盾", description: "d", evidence: [], suggestedAction: "s" },
  ],
  summary: "上轮未结",
  modelTrace: { provider: "p", model: "m", promptVersion: "0.1.0", generatedAt: "t" },
  acceptances: [],
};

const review: ContinuityAuditReview = {
  reviewId: "cr-1",
  chapterRange: { from: 41, to: 50 },
  status: "blocked",
  issues: [
    { id: "ci-1", severity: "block", kind: "missing_transition", title: "t", description: "d", evidence: [], suggestedAction: "s" },
  ],
  summary: "本轮",
  modelTrace: { provider: "anthropic", model: "claude-opus-4-8", promptVersion: "0.1.0", generatedAt: "2026-06-06T00:00:00.000Z" },
  acceptances: [],
};

describe("projectPreflightSignal", () => {
  it("maps a StoryConflictWarning to a minimal ContinuityPreflightSignal", () => {
    const s = projectPreflightSignal(warning);
    expect(s).toEqual({
      id: "sc-1",
      kind: "missing_transition",
      severity: "warn",
      subject: "主角",
      predicateFamily: "location",
      chapters: [49, 50],
      explanation: "边关→皇城无转场",
    });
  });
});

describe("buildContinuityAuditorInput", () => {
  it("tolerates a raw-cast pre-feature state missing continuity/fact arrays", () => {
    // Mimic FileSystemSnapshotStore.hydrate()'s `JSON.parse() as RuntimeState`:
    // an OLD truth.json has no continuityAuditReviews / temporalFacts. Must not
    // throw (else an existing book's first due gate deadlocks before fail-closed).
    const raw = { ...emptyRuntimeState() } as Record<string, unknown>;
    delete raw.continuityAuditReviews;
    delete raw.temporalFacts;
    delete raw.summaries;
    const input = buildContinuityAuditorInput(
      raw as unknown as RuntimeState,
      { from: 1, to: 10 },
      { preflightWarnings: [], recalledFacts: [] },
      readModelFromState(raw as unknown as RuntimeState),
    );
    expect(input.priorUnresolvedIssues).toEqual([]);
    expect(input.summaries).toEqual([]);
    expect(input.truthExcerpt).toBe("(无)");
  });

  it("assembles a bounded packet from state + injected recall", () => {
    const state = stateWith({
      bookBible: { storyFrame: "", volumeMap: "", roles: "", bookRules: "本书无金手指", rawPendingHooks: "" },
      summaries: [
        { chapter: 40, title: "前", characters: [], events: "范围外", kind: "chapter" } as RuntimeState["summaries"][number],
        { chapter: 45, title: "中", characters: [], events: "主角在边关", kind: "chapter" } as RuntimeState["summaries"][number],
        { chapter: 50, title: "末", characters: [], events: "主角仍在边关", kind: "chapter" } as RuntimeState["summaries"][number],
      ],
      continuityAuditReviews: [unsettledReview],
    });
    const input = buildContinuityAuditorInput(
      state,
      { from: 41, to: 50 },
      {
        preflightWarnings: [warning],
        recalledFacts: [{ chapter: 12, text: "主角立过誓" }],
        // Book rules now come from the migrated Codex world_rule entry, whose
        // `raw` holds the original bookBible.bookRules prose verbatim. The
        // legacy field is still set above and must NOT be what surfaces.
        codex: [bookRulesEntry("本书无金手指")],
      },
      readModelFromState(state),
    );
    expect(input.chapterRange).toEqual({ from: 41, to: 50 });
    // only in-range summaries
    expect(input.summaries.map((s) => s.chapter)).toEqual([45, 50]);
    expect(input.bookRules).toBe("本书无金手指");
    expect(input.recalledFacts).toEqual([{ chapter: 12, text: "主角立过誓" }]);
    // prior unresolved issues pulled from the unsettled review
    expect(input.priorUnresolvedIssues.map((i) => i.id)).toEqual(["old-1"]);
  });

  it("reads book rules from Codex only — the legacy bookBible field never leaks", () => {
    const state = stateWith({
      bookBible: {
        storyFrame: "",
        volumeMap: "",
        roles: "",
        bookRules: "LEGACY_MUST_NOT_LEAK",
        rawPendingHooks: "",
      },
    });

    const withoutCodex = buildContinuityAuditorInput(
      state,
      { from: 1, to: 10 },
      { preflightWarnings: [], recalledFacts: [] },
      readModelFromState(state),
    );
    // No Codex supplied → empty rules, NOT a silent fall back to the prose.
    expect(withoutCodex.bookRules).toBe("");

    const withCodex = buildContinuityAuditorInput(
      state,
      { from: 1, to: 10 },
      { preflightWarnings: [], recalledFacts: [], codex: [bookRulesEntry("CODEX_RULES")] },
      readModelFromState(state),
    );
    expect(withCodex.bookRules).toBe("CODEX_RULES");
    expect(withCodex.bookRules).not.toContain("LEGACY_MUST_NOT_LEAK");
  });

  it("excludes archived and not-yet-revealed world rules", () => {
    const state = stateWith({});
    const archived = {
      ...bookRulesEntry("ARCHIVED_MUST_NOT_LEAK"),
      id: "codex:world_rule:archived",
      status: "archived",
    } as CodexEntry;
    const future = {
      ...bookRulesEntry("FUTURE_MUST_NOT_LEAK"),
      id: "codex:world_rule:future",
      revealChapter: 99,
    } as CodexEntry;

    const input = buildContinuityAuditorInput(
      state,
      { from: 1, to: 10 },
      {
        preflightWarnings: [],
        recalledFacts: [],
        codex: [archived, future, bookRulesEntry("VISIBLE")],
      },
      readModelFromState(state),
    );

    expect(input.bookRules).toBe("VISIBLE");
  });

  it("passes through kind + coversRange on consolidated summaries", () => {
    // After a 10-chapter consolidation the window collapses to one entry with
    // kind:"consolidated", chapter=<end>, coversRange:{start,end}. The builder
    // must forward that provenance so the auditor can render it as a range.
    const state = stateWith({
      summaries: [
        { chapter: 30, title: "卷一合并", characters: [], events: "第21-30章合并摘要", kind: "consolidated", coversRange: { start: 21, end: 30 } } as RuntimeState["summaries"][number],
        { chapter: 31, title: "普通章", characters: [], events: "第31章事件", kind: "chapter" } as RuntimeState["summaries"][number],
      ],
    });
    const input = buildContinuityAuditorInput(
      state,
      { from: 21, to: 31 },
      { preflightWarnings: [], recalledFacts: [] },
      readModelFromState(state),
    );
    const consolidated = input.summaries.find((s) => s.chapter === 30);
    expect(consolidated?.kind).toBe("consolidated");
    expect(consolidated?.coversRange).toEqual({ start: 21, end: 30 });
    expect(consolidated?.text).toBe("第21-30章合并摘要");
  });

  it("leaves plain chapter summaries as { chapter, text } untouched", () => {
    const state = stateWith({
      summaries: [
        { chapter: 45, title: "中", characters: [], events: "主角在边关", kind: "chapter" } as RuntimeState["summaries"][number],
      ],
    });
    const input = buildContinuityAuditorInput(
      state,
      { from: 41, to: 50 },
      { preflightWarnings: [], recalledFacts: [] },
      readModelFromState(state),
    );
    // no kind / coversRange leakage on ordinary chapter entries
    expect(input.summaries).toEqual([{ chapter: 45, text: "主角在边关" }]);
  });
});

describe("buildContinuityAuditorInput — preflightSignals removal", () => {
  it("output has no preflightSignals field even when preflightWarnings is non-empty", () => {
    const empty = stateWith({});
    const input = buildContinuityAuditorInput(
      empty,
      { from: 41, to: 50 },
      {
        preflightWarnings: [warning],
        recalledFacts: [],
      },
      readModelFromState(empty),
    );
    expect("preflightSignals" in input).toBe(false);
  });
});


describe("continuity-gate readModel routing", () => {
  function staleState(): RuntimeState {
    return stateWith({
      characters: [{ id: "stale", name: "旧人", role: "ally", tags: ["old"], aliases: [], knownInfo: [], unknownInfo: [] }],
      hooks: [{
        id: "old-hook", description: "旧伏笔", status: "progressing", type: "mystery",
        startChapter: 1, lastAdvancedChapter: 1, expectedPayoff: "旧", payoffTiming: "near-term",
        promoted: false, coreHook: false, dependsOn: [],
      }],
      summaries: [{ chapter: 4, title: "旧", characters: [], events: "旧摘要", kind: "chapter" }],
    });
  }

  function rm(): NarrativeReadModel {
    return {
      characters: [{ id: "fresh", name: "新人", role: "protagonist", tags: ["new"], aliases: [], knownInfo: [], unknownInfo: [] }],
      hooks: [{
        id: "new-hook", description: "新伏笔", status: "progressing", type: "mystery",
        startChapter: 1, lastAdvancedChapter: 2, expectedPayoff: "新", payoffTiming: "mid-arc",
        promoted: false, coreHook: false, dependsOn: [],
      }],
      secrets: [],
      summaries: [{ chapter: 5, title: "新", characters: [], events: "新摘要", kind: "chapter" }],
    };
  }

  it("renderTruthExcerpt uses readModel characters and hooks", () => {
    const out = renderTruthExcerpt(staleState(), { from: 1, to: 6 }, rm());
    expect(out).toContain("新人[new]");
    expect(out).toContain("new-hook=progressing");
    expect(out).not.toContain("旧人");
  });

  // 遗老 incident (2026-07-05): the bare triple「遗老 逃出 塔基暗梯」hid that
  // the source text said 遗老们 (the group). Facts must carry their
  // evidenceQuote so the auditor can cross-examine the original wording.
  it("renderTruthExcerpt includes each fact's evidenceQuote", () => {
    const state = stateWith({
      temporalFacts: [
        {
          id: "tf-1", subject: "遗老", predicate: "逃出", object: "塔基暗梯",
          validFrom: 30, validUntil: null, sourceChapter: 30,
          provenance: "extracted", confidence: 0.8,
          evidenceQuote: "遗老们从各处暗梯逃出，有的被灵捕截下",
        },
        {
          id: "tf-2", subject: "林秋", predicate: "位于", object: "街市",
          validFrom: 30, validUntil: null, sourceChapter: 30,
          provenance: "extracted", confidence: 0.8,
        },
      ],
    });

    const out = renderTruthExcerpt(state, { from: 25, to: 31 }, readModelFromState(state));

    expect(out).toContain("第30章 遗老 逃出 塔基暗梯（原文：遗老们从各处暗梯逃出，有的被灵捕截下）");
    // Facts without a quote render as the bare triple, no dangling（原文：）
    expect(out).toContain("第30章 林秋 位于 街市");
    expect(out).not.toContain("林秋 位于 街市（");
  });

  it("renderTruthExcerpt truncates very long evidence quotes", () => {
    const long = "长".repeat(200);
    const state = stateWith({
      temporalFacts: [{
        id: "tf-1", subject: "甲", predicate: "位于", object: "乙",
        validFrom: 3, validUntil: null, sourceChapter: 3,
        provenance: "extracted", confidence: 0.8, evidenceQuote: long,
      }],
    });

    const out = renderTruthExcerpt(state, { from: 1, to: 6 }, readModelFromState(state));
    const line = out.split("\n").find((l) => l.includes("甲 位于 乙"))!;

    expect(line.length).toBeLessThan(120);
    expect(line).toContain("…");
  });

  it("buildContinuityAuditorInput uses readModel summaries and truth excerpt", () => {
    const input = buildContinuityAuditorInput(
      staleState(),
      { from: 1, to: 6 },
      { preflightWarnings: [], recalledFacts: [] },
      rm(),
    );
    expect(input.summaries).toEqual([{ chapter: 5, text: "新摘要" }]);
    expect(input.truthExcerpt).toContain("新人[new]");
    expect(input.truthExcerpt).toContain("new-hook=progressing");
  });

  it("fails loud when readModel is missing regardless of codexSeeded", () => {
    for (const seeded of [true, false]) {
      const state = staleState();
      state.codexSeeded = seeded;
      expect(() => renderTruthExcerpt(state, { from: 1, to: 6 })).toThrow(/readModel not provided/);
      expect(() => buildContinuityAuditorInput(state, { from: 1, to: 6 }, { preflightWarnings: [], recalledFacts: [] }))
        .toThrow(/readModel not provided/);
    }
  });

});

describe("continuity cache builders", () => {
  it("buildValidContinuityCacheEntry links the review", () => {
    const e = buildValidContinuityCacheEntry(review, [warning], "cc-fixed");
    expect(e.outcome).toBe("valid");
    expect(e.reviewId).toBe("cr-1");
    expect(e.chapterRange).toEqual({ from: 41, to: 50 });
    expect(e.preflightSignals).toHaveLength(1);
    expect(e.modelTrace?.model).toBe("claude-opus-4-8");
  });

  it("buildClosedContinuityCacheEntry records a failed/skipped run", () => {
    const failed = buildClosedContinuityCacheEntry({
      cacheId: "cc-f",
      chapterRange: { from: 51, to: 60 },
      outcome: "failed",
      failureClass: "provider_failure",
      reason: "500",
    });
    expect(failed.outcome).toBe("failed");
    expect(failed.failureClass).toBe("provider_failure");
    expect(failed.reviewId).toBeUndefined();

    const skipped = buildClosedContinuityCacheEntry({
      cacheId: "cc-s",
      chapterRange: { from: 51, to: 60 },
      outcome: "skipped",
      failureClass: "timeout",
      reason: "用户跳过",
    });
    expect(skipped.outcome).toBe("skipped");
    expect(skipped.reason).toBe("用户跳过");
  });
});
