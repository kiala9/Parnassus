import { describe, it, expect } from "vitest";
import {
  emptyRuntimeState,
  type RuntimeState,
  type StoryConflictWarning,
  type ContinuityAuditReview,
} from "@muses/writing-contracts";
import {
  projectPreflightSignal,
  buildContinuityAuditorInput,
  buildValidContinuityCacheEntry,
  buildClosedContinuityCacheEntry,
} from "./continuity-gate.js";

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
      },
    );
    expect(input.chapterRange).toEqual({ from: 41, to: 50 });
    // only in-range summaries
    expect(input.summaries.map((s) => s.chapter)).toEqual([45, 50]);
    expect(input.bookRules).toBe("本书无金手指");
    expect(input.recalledFacts).toEqual([{ chapter: 12, text: "主角立过誓" }]);
    // prior unresolved issues pulled from the unsettled review
    expect(input.priorUnresolvedIssues.map((i) => i.id)).toEqual(["old-1"]);
  });
});

describe("buildContinuityAuditorInput — preflightSignals removal", () => {
  it("output has no preflightSignals field even when preflightWarnings is non-empty", () => {
    const input = buildContinuityAuditorInput(
      stateWith({}),
      { from: 41, to: 50 },
      {
        preflightWarnings: [warning],
        recalledFacts: [],
      },
    );
    expect("preflightSignals" in input).toBe(false);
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
