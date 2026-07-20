import { beforeEach, afterEach, describe, it, expect } from "vitest";
import { Pipeline } from "./pipeline.js";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";
import { EventBus } from "../events/event-bus.js";
import type { ChapterSnapshot, SnapshotStore } from "../snapshot/snapshot-store.js";
import {
  emptyRuntimeState,
  type AgentName,
  type AuditReport,
  type CandidateToken,
  type ContinuityAuditFailureClass,
  type ContinuityAuditIssue,
  type ContinuityAuditReview,
  type ContinuityAuditorInput,
  type CpfSuppressionMask,
  type RuntimeState,
  type StoryConflictWarning,
  type StatePatchProposal,
  isContinuitySettled,
} from "@muses/writing-contracts";
import { Router } from "../routing/router.js";
import { ContinuityAuditError } from "./continuity-gate.js";
import { AgentRegistry, type AgentContext, type AgentHandler } from "./agent-registry.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";

let _emptyCodex: ReturnType<typeof emptyCodexStore>;

beforeEach(() => {
  _emptyCodex = emptyCodexStore();
});

afterEach(() => {
  _emptyCodex?.dispose();
});

function fakeSnapshotStore(): SnapshotStore & { committed: ChapterSnapshot[] } {
  const committed: ChapterSnapshot[] = [];
  return {
    committed,
    commit(s) { committed.push(s); },
    get(chapter) { return committed.find((s) => s.chapter === chapter); },
    list() { return committed; },
    rewind(targetChapter) {
      const target = committed.find((s) => s.chapter === targetChapter);
      if (!target) return undefined;
      for (let i = committed.length - 1; i >= 0; i -= 1) {
        if (committed[i]!.chapter > targetChapter) committed.splice(i, 1);
      }
      return target.truth;
    },
    clear() { committed.length = 0; },
    size() { return committed.length; },
    dirOf() { return undefined; },
  } as SnapshotStore & { committed: ChapterSnapshot[] };
}

function buildPipeline(opts: {
  initialState: RuntimeState;
  intervalChapters?: number;
  registry?: AgentRegistry;
  snapshotStore?: SnapshotStore;
}): Pipeline {
  return new Pipeline({
    bus: new EventBus(),
    router: new Router({
      defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
      routes: [],
    }),
    snapshotStore: opts.snapshotStore ?? fakeSnapshotStore(),
    registry: opts.registry ?? new AgentRegistry(),
    runtime: new MockAgentRuntime(),
    bookId: "book-1",
    initialState: opts.initialState,
    codexStore: _emptyCodex.store,
    ...(opts.intervalChapters !== undefined
      ? { continuityAuditIntervalChapters: opts.intervalChapters }
      : {}),
  });
}

function stateAt(currentChapter: number, lastValid?: number): RuntimeState {
  return {
    ...emptyRuntimeState(),
    worldClock: { currentChapter },
    ...(lastValid !== undefined ? { lastValidContinuityAuditChapter: lastValid } : {}),
  };
}

function makeProposal(chapter: number): StatePatchProposal {
  return {
    proposalId: `p-${chapter}`,
    generatedAt: "2026-06-06T00:00:00Z",
    generatedBy: {
      agent: "reconciler",
      agentVersion: "0.0.1",
      promptVersion: "0.0.1",
      model: "mock-model",
      provider: "mock",
    },
    chapter,
    jsonDelta: {
      chapter,
      worldClockPatch: { currentChapter: chapter },
      summaryAppends: [],
      notes: [],
    },
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "test",
    decision: "pending",
  };
}

function makeAuditReport(chapter: number): AuditReport {
  return {
    reportId: `audit-${chapter}`,
    generatedAt: "2026-06-06T00:00:00Z",
    chapter,
    passed: true,
    issues: [],
    summary: "ordinary audit passed",
    generatedBy: {
      agent: { name: "auditor", version: "0.0.1" },
      promptRef: {
        agent: "auditor",
        version: "0.0.1",
        language: "zh",
        domain: "webnovel",
      },
      model: "mock-model",
      provider: "mock",
    },
  };
}

function parkAtDecisions(pipeline: Pipeline, chapter: number): void {
  pipeline.rehydrateForRetry({
    chapter,
    targetPhase: "awaiting_decisions",
    chapterText: "正文",
    reconcilerProposal: makeProposal(chapter),
    auditReport: makeAuditReport(chapter),
  });
}

function makeIssue(
  id: string,
  severity: ContinuityAuditIssue["severity"] = "block",
): ContinuityAuditIssue {
  return {
    id,
    severity,
    kind: "missing_transition",
    title: "Missing transition",
    description: "A state change lacks an on-page bridge.",
    evidence: [{ chapter: 10, source: "summary", quote: "jump" }],
    suggestedAction: "Accept or rewrite the transition.",
  };
}

function makePreflightWarning(
  overrides: Partial<StoryConflictWarning> = {},
): StoryConflictWarning {
  return {
    id: "cpf-1",
    kind: "missing_transition",
    severity: "warn",
    subject: "林烬",
    predicateFamily: "location",
    oldFactIds: ["fact-old"],
    newFactIds: ["fact-new"],
    chapters: [9, 10],
    explanation: "林烬 location lacks an on-page transition.",
    suggestedAction: "Add a bridge scene or accept the retcon.",
    ...overrides,
  };
}

function makeCpfMask(overrides: Partial<CpfSuppressionMask> = {}): CpfSuppressionMask {
  return {
    maskId: "mask-existing",
    issueFingerprint: {
      kind: "missing_transition",
      subject: "林烬",
      predicateFamily: "location",
      scope: { fromChapter: 1, toChapter: 10 },
    },
    sourceReviewId: "cr-old",
    sourceIssueId: "ci-old",
    settledAt: "2026-06-06T00:00:00Z",
    chapterAtCreation: 8,
    writebackRejected: false,
    status: "active",
    ...overrides,
  };
}

function makeContinuityReview(
  chapterRange: { from: number; to: number },
  issues: ContinuityAuditIssue[] = [],
): ContinuityAuditReview {
  const hasBlocking = issues.some((i) => i.severity === "block" || i.severity === "warn");
  return {
    reviewId: `cr-${chapterRange.from}-${chapterRange.to}-${issues.length}`,
    chapterRange,
    status: hasBlocking ? "blocked" : "passed",
    issues,
    summary: hasBlocking ? "continuity issues found" : "continuity passed",
    modelTrace: {
      provider: "mock",
      model: "mock-model",
      promptVersion: "0.0.1",
      generatedAt: "2026-06-06T00:00:00Z",
    },
    acceptances: [],
  };
}

function registerContinuityAuditor(
  registry: AgentRegistry,
  handler: (
    input: ContinuityAuditorInput,
    ctx: AgentContext,
  ) => ContinuityAuditReview | Promise<ContinuityAuditReview>,
): ContinuityAuditorInput[] {
  const inputs: ContinuityAuditorInput[] = [];
  const agent: AgentHandler<unknown, ContinuityAuditReview> = {
    name: "auditor-consistency" satisfies AgentName,
    invoke: async (input: unknown, ctx: AgentContext): Promise<ContinuityAuditReview> => {
      const packet = input as ContinuityAuditorInput;
      inputs.push(packet);
      return handler(packet, ctx);
    },
  };
  registry.register(agent);
  return inputs;
}

type ContinuityPendingProbe = {
  readonly pendingContinuityAudit?: ContinuityAuditReview;
  readonly pendingContinuityFailure?: {
    readonly failureClass: ContinuityAuditFailureClass;
    readonly reason?: string;
    readonly chapterRange: { readonly from: number; readonly to: number };
  };
  readonly continuitySkipped: boolean;
};

type ContinuityReauditProbe = {
  requestContinuityReauditForNextCandidate(): void;
  consumeContinuityReauditRequest(): boolean;
};

type PipelineForcePhaseProbe = {
  readonly sm: {
    forceTo(to: "awaiting_decisions", opts?: { chapter?: number }): void;
  };
};

function pendingReview(pipeline: Pipeline): ContinuityAuditReview | undefined {
  return (pipeline as unknown as ContinuityPendingProbe).pendingContinuityAudit;
}

function pendingFailure(pipeline: Pipeline): ContinuityPendingProbe["pendingContinuityFailure"] {
  return (pipeline as unknown as ContinuityPendingProbe).pendingContinuityFailure;
}

function continuitySkipped(pipeline: Pipeline): boolean {
  return (pipeline as unknown as ContinuityPendingProbe).continuitySkipped;
}

function forceAwaitingDecisions(pipeline: Pipeline): void {
  (pipeline as unknown as PipelineForcePhaseProbe).sm.forceTo(
    "awaiting_decisions",
    { chapter: pipeline.chapter() },
  );
}

function commitSnapshot(store: SnapshotStore, chapter: number, truth: RuntimeState): void {
  store.commit({
    chapter,
    text: `chapter ${chapter}`,
    truth,
    candidates: undefined,
    traces: [],
    committedAt: "2026-06-06T00:00:00Z",
    promptVersions: {},
  });
}

describe("Pipeline continuity gate scheduling (Ship 3.2)", () => {
  it("is due at exactly the configured interval", () => {
    expect(buildPipeline({ initialState: stateAt(10, 0), intervalChapters: 10 }).isContinuityAuditDue()).toBe(true);
  });

  it("is not due before the interval", () => {
    expect(buildPipeline({ initialState: stateAt(9, 0), intervalChapters: 10 }).isContinuityAuditDue()).toBe(false);
  });

  it("counts from the last valid audit, not from chapter 0", () => {
    // chapter 50, audited through 45 → only 5 since → not due at interval 10
    expect(buildPipeline({ initialState: stateAt(50, 45), intervalChapters: 10 }).isContinuityAuditDue()).toBe(false);
    expect(buildPipeline({ initialState: stateAt(55, 45), intervalChapters: 10 }).isContinuityAuditDue()).toBe(true);
  });

  it("uses the default interval (10) when the option is unset", () => {
    expect(buildPipeline({ initialState: stateAt(10, 0) }).isContinuityAuditDue()).toBe(true);
    expect(buildPipeline({ initialState: stateAt(9, 0) }).isContinuityAuditDue()).toBe(false);
  });

  it("uses a per-book interval override before the global interval", () => {
    const initialState = {
      ...stateAt(13, 10),
      continuityIntervalOverride: 3,
    } as unknown as RuntimeState;

    expect(buildPipeline({ initialState, intervalChapters: 10 }).isContinuityAuditDue()).toBe(true);
  });

  it("setContinuityInterval updates the live global interval without private casts", () => {
    const pipeline = buildPipeline({ initialState: stateAt(4, 0), intervalChapters: 10 });

    (pipeline as unknown as { setContinuityInterval(n: number): void }).setContinuityInterval(4);

    expect(pipeline.isContinuityAuditDue()).toBe(true);
  });

  it("window spans marker+1 .. current chapter", () => {
    expect(buildPipeline({ initialState: stateAt(50, 40), intervalChapters: 10 }).continuityAuditWindow())
      .toEqual({ from: 41, to: 50 });
  });

  it("window floors at chapter 1 when there is no prior marker", () => {
    expect(buildPipeline({ initialState: stateAt(10, 0), intervalChapters: 10 }).continuityAuditWindow())
      .toEqual({ from: 1, to: 10 });
  });
});

describe("Pipeline.loadRevisionSnapshot continuity handling (Component 5 v3)", () => {
  it("ignores the snapshot's continuity field — the range-scoped 大CA verdict survives restores", () => {
    const pipeline = buildPipeline({
      initialState: stateAt(3, 0),
      intervalChapters: 1,
    });
    parkAtDecisions(pipeline, 3);
    expect(pipeline.continuitySettled()).toBe(false); // CA due, unsettled
    const review: ContinuityAuditReview = {
      ...makeContinuityReview({ from: 1, to: 3 }, [makeIssue("ci-1", "block")]),
      reviewId: "rv-1",
      acceptances: [
        {
          issueId: "ci-1",
          decision: "accepted",
          acceptedAtChapter: 3,
          createdAt: "2026-06-09T00:00:00.000Z",
        },
      ],
    };

    // A pre-v3 snapshot may still carry a per-round continuity review —
    // restoring it must NOT clobber the live range-scoped CA state.
    pipeline.loadRevisionSnapshot({
      chapterText: "t",
      proposal: makeProposal(3),
      audit: makeAuditReport(3),
      continuity: review,
    });

    expect(pipeline.continuitySettled()).toBe(false); // untouched
  });

  it("accepts a proposal-less snapshot (audit-first rounds carry text + audit only)", () => {
    const pipeline = buildPipeline({
      initialState: stateAt(3, 0),
      intervalChapters: 1,
    });
    parkAtDecisions(pipeline, 3);

    pipeline.loadRevisionSnapshot({
      chapterText: "t",
      audit: makeAuditReport(3),
    });

    // approve() must now refuse until the post-accept reconcile derives a
    // fresh proposal — the stale per-round proposal is gone by design.
    expect(() => pipeline.approve()).toThrow(/no pending proposal/);
  });
});

describe("Pipeline.runContinuityGate (Ship 3.3)", () => {
  it("returns unblocked and stays at decisions when the auditor has no block or warn issues", async () => {
    const registry = new AgentRegistry();
    const inputs = registerContinuityAuditor(
      registry,
      (input) => makeContinuityReview(input.chapterRange),
    );
    const pipeline = buildPipeline({
      initialState: {
        ...stateAt(20, 10),
        temporalFacts: Array.from({ length: 14 }, (_, i) => ({
          id: `tf-${i + 1}`,
          subject: `角色${i + 1}`,
          predicate: "位置",
          object: `地点${i + 1}`,
          validFrom: i + 1,
          validUntil: null,
          sourceChapter: i + 1,
          provenance: "extracted",
          confidence: 0.9,
          status: "canonical",
        })),
      },
      registry,
    });
    parkAtDecisions(pipeline, 20);

    const result = await pipeline.runContinuityGate([]);

    expect(result).toEqual({ blocked: false });
    expect(pipeline.phase()).toBe("awaiting_decisions");
    expect(inputs).toHaveLength(1);
    expect(inputs[0]!.chapterRange).toEqual({ from: 11, to: 20 });
    expect(inputs[0]!.recalledFacts).toHaveLength(10);
    expect(inputs[0]!.recalledFacts[0]!.chapter).toBe(1);
    expect(inputs[0]!.recalledFacts.at(-1)!.chapter).toBe(10);
  });

  it("parks at continuity acceptance when the auditor returns a blocking issue", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(
      registry,
      (input) => makeContinuityReview(input.chapterRange, [makeIssue("ci-1")]),
    );
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);

    const result = await pipeline.runContinuityGate([]);

    expect(result).toEqual({ blocked: true });
    expect(pipeline.phase()).toBe("awaiting_continuity_acceptance");
  });

  it("fails closed and records the parser failure class when the auditor throws ContinuityAuditError", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(registry, () => {
      throw new ContinuityAuditError("parse_error", "bad continuity JSON");
    });
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);

    const result = await pipeline.runContinuityGate([]);

    expect(result).toEqual({ blocked: true });
    expect(pipeline.phase()).toBe("awaiting_continuity_acceptance");
    expect(pendingFailure(pipeline)).toMatchObject({
      failureClass: "parse_error",
      reason: "bad continuity JSON",
      chapterRange: { from: 1, to: 10 },
      modelTrace: {
        provider: "mock",
        model: "mock-model",
        promptVersion: "0.0.1",
        generatedAt: expect.any(String),
      },
    });
  });

  it("classifies aborts as aborted failures", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(registry, () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    });
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);

    const result = await pipeline.runContinuityGate([]);

    expect(result).toEqual({ blocked: true });
    expect(pipeline.phase()).toBe("awaiting_continuity_acceptance");
    expect(pendingFailure(pipeline)?.failureClass).toBe("aborted");
  });
});

describe("Pipeline continuity gate dual-review regressions (Ship 3)", () => {
  it("audits the CANDIDATE truth — the pending proposal's summary is in the packet", async () => {
    const registry = new AgentRegistry();
    const inputs = registerContinuityAuditor(registry, (input) =>
      makeContinuityReview(input.chapterRange),
    );
    // state.summaries has NO chapter-10 summary; it lives only in the pending
    // proposal. Without candidate-truth assembly the gate would never see it.
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    const proposal = makeProposal(10);
    pipeline.rehydrateForRetry({
      chapter: 10,
      targetPhase: "awaiting_decisions",
      chapterText: "正文",
      reconcilerProposal: {
        ...proposal,
        jsonDelta: {
          ...proposal.jsonDelta,
          summaryAppends: [
            { chapter: 10, title: "十", characters: [], events: "主角第一次进京", kind: "chapter" },
          ],
        },
      },
      auditReport: makeAuditReport(10),
    });

    await pipeline.runContinuityGate([]);

    expect(inputs).toHaveLength(1);
    expect(inputs[0]!.summaries).toContainEqual({ chapter: 10, text: "主角第一次进京" });
  });

  it("accepting the same issue twice is idempotent (no duplicate acceptance)", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(
      registry,
      (input) => makeContinuityReview(input.chapterRange, [makeIssue("ci-1")]),
    );
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);
    await pipeline.runContinuityGate([]);

    pipeline.acceptContinuityIssue("ci-1", "once");
    pipeline.acceptContinuityIssue("ci-1", "again");

    expect(pendingReview(pipeline)!.acceptances).toHaveLength(1);
  });

  it("re-runs after retry from the parked continuity phase (P1-3 regression)", async () => {
    const registry = new AgentRegistry();
    let calls = 0;
    registerContinuityAuditor(registry, (input) => {
      calls += 1;
      if (calls === 1) throw new ContinuityAuditError("provider_failure", "first try fails");
      return makeContinuityReview(input.chapterRange); // second try passes
    });
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);

    const first = await pipeline.runContinuityGate([]);
    expect(first).toEqual({ blocked: true });
    expect(pendingFailure(pipeline)?.failureClass).toBe("provider_failure");

    pipeline.retryContinuityGate();
    expect(pipeline.phase()).toBe("awaiting_continuity_acceptance");

    // The rerun must NOT throw on the parked phase and should clear the failure.
    const second = await pipeline.runContinuityGate([]);
    expect(second).toEqual({ blocked: false });
    expect(pendingFailure(pipeline)).toBeUndefined();
    expect(pendingReview(pipeline)).toBeDefined();
  });

  it("parks a lagged pending failure before retry clears continuity gate state", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(registry, () => {
      throw new ContinuityAuditError("provider_failure", "first try fails");
    });
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);

    await pipeline.runContinuityGate([]);
    expect(pendingFailure(pipeline)?.failureClass).toBe("provider_failure");
    expect(pipeline.phase()).toBe("awaiting_continuity_acceptance");

    forceAwaitingDecisions(pipeline);
    expect(pipeline.phase()).toBe("awaiting_decisions");

    expect(() => pipeline.retryContinuityGate()).not.toThrow();
    expect(pipeline.phase()).toBe("awaiting_continuity_acceptance");
    expect(pendingFailure(pipeline)).toBeUndefined();
  });

  it("commits a failed audit-trail entry when a failed attempt retries then passes", async () => {
    const registry = new AgentRegistry();
    let calls = 0;
    registerContinuityAuditor(registry, (input) => {
      calls += 1;
      if (calls === 1) throw new ContinuityAuditError("provider_failure", "first try fails");
      return makeContinuityReview(input.chapterRange);
    });
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);

    await pipeline.runContinuityGate([]);
    pipeline.retryContinuityGate();
    await pipeline.runContinuityGate([]);

    const next = pipeline.approve();

    expect(next.continuityAuditCache).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          outcome: "failed",
          failureClass: "provider_failure",
          reason: "first try fails",
          chapterRange: { from: 1, to: 10 },
          modelTrace: expect.objectContaining({
            provider: "mock",
            model: "mock-model",
          }),
        }),
        expect.objectContaining({
          outcome: "valid",
          chapterRange: { from: 1, to: 10 },
        }),
      ]),
    );
  });
});

describe("Pipeline continuity acceptance actions (Ship 3.4)", () => {
  it("accepts a block issue and settles the pending review", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(
      registry,
      (input) => makeContinuityReview(input.chapterRange, [makeIssue("ci-block")]),
    );
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);
    await pipeline.runContinuityGate([]);

    pipeline.acceptContinuityIssue("ci-block", "author accepts risk", "author");

    const review = pendingReview(pipeline);
    expect(review).toBeDefined();
    expect(isContinuitySettled(review!)).toBe(true);
    expect(review!.acceptances).toMatchObject([
      {
        issueId: "ci-block",
        decision: "accepted",
        userNote: "author accepts risk",
        acceptedAtChapter: 10,
      },
    ]);
  });

  it("revokes a previously accepted block issue, un-settling the review (Q2)", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(
      registry,
      (input) => makeContinuityReview(input.chapterRange, [makeIssue("ci-block")]),
    );
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);
    await pipeline.runContinuityGate([]);

    pipeline.acceptContinuityIssue("ci-block", "accepted by mistake", "author");
    expect(isContinuitySettled(pendingReview(pipeline)!)).toBe(true);

    pipeline.revokeContinuityAcceptance("ci-block", "author");

    const review = pendingReview(pipeline);
    expect(review!.acceptances).toEqual([]);
    expect(isContinuitySettled(review!)).toBe(false);
  });

  it("revoking an issue that was never accepted is a no-op (Q2)", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(
      registry,
      (input) => makeContinuityReview(input.chapterRange, [makeIssue("ci-block")]),
    );
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);
    await pipeline.runContinuityGate([]);

    pipeline.revokeContinuityAcceptance("ci-block", "author");

    expect(pendingReview(pipeline)!.acceptances).toEqual([]);
  });

  it("accepts every warn issue in bulk without accepting info issues", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(
      registry,
      (input) => makeContinuityReview(input.chapterRange, [
        makeIssue("ci-warn-1", "warn"),
        makeIssue("ci-warn-2", "warn"),
        makeIssue("ci-info", "info"),
      ]),
    );
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);
    await pipeline.runContinuityGate([]);

    pipeline.acceptAllWarnContinuity("author");

    const review = pendingReview(pipeline);
    expect(review).toBeDefined();
    expect(isContinuitySettled(review!)).toBe(true);
    expect(review!.acceptances.map((a) => a.issueId)).toEqual(["ci-warn-1", "ci-warn-2"]);
  });

  it("rejects skip-once when there is no pending continuity failure", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(
      registry,
      (input) => makeContinuityReview(input.chapterRange, [makeIssue("ci-block")]),
    );
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);
    await pipeline.runContinuityGate([]);

    expect(() => pipeline.skipContinuityGateOnce("skip blocked review", "author"))
      .toThrow(/pending continuity failure/i);
  });

  it("allows skip-once after a fail-closed continuity failure", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(registry, () => {
      throw new ContinuityAuditError("parse_error", "bad continuity JSON");
    });
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);
    await pipeline.runContinuityGate([]);

    pipeline.skipContinuityGateOnce("continue this chapter", "author");

    expect(continuitySkipped(pipeline)).toBe(true);
  });

  it("clears pending continuity state and self-loops when retry is requested", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(registry, () => {
      throw new ContinuityAuditError("parse_error", "bad continuity JSON");
    });
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);
    await pipeline.runContinuityGate([]);

    pipeline.retryContinuityGate();

    expect(pipeline.phase()).toBe("awaiting_continuity_acceptance");
    expect(pendingReview(pipeline)).toBeUndefined();
    expect(pendingFailure(pipeline)).toBeUndefined();
    expect(continuitySkipped(pipeline)).toBe(false);
  });
});

describe("Pipeline continuity approve and rewind integration (Ship 3.5)", () => {
  it("refuses to approve a due chapter when no continuity gate has run", () => {
    const pipeline = buildPipeline({ initialState: stateAt(10, 0) });
    parkAtDecisions(pipeline, 10);

    expect(() => pipeline.approve()).toThrow(/continuity gate unresolved/i);
  });

  it("persists a passing continuity review, valid cache entry, and marker on approve", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(
      registry,
      (input) => makeContinuityReview(input.chapterRange),
    );
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);
    const gate = await pipeline.runContinuityGate([]);
    expect(gate).toEqual({ blocked: false });

    const next = pipeline.approve();

    expect(next.lastValidContinuityAuditChapter).toBe(10);
    expect(next.consecutiveContinuityPasses).toBe(1);
    expect(next.continuityAuditReviews).toHaveLength(1);
    expect(next.continuityAuditCache).toMatchObject([
      {
        reviewId: next.continuityAuditReviews[0]!.reviewId,
        outcome: "valid",
        chapterRange: { from: 1, to: 10 },
      },
    ]);
    expect(pipeline.phase()).toBe("completed");
    expect(pendingReview(pipeline)).toBeUndefined();
  });

  it("emits a durable interval suggestion after three consecutive passing audits", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(
      registry,
      (input) => makeContinuityReview(input.chapterRange),
    );
    const pipeline = buildPipeline({
      initialState: {
        ...stateAt(30, 20),
        consecutiveContinuityPasses: 2,
      } as unknown as RuntimeState,
      registry,
      intervalChapters: 10,
    });
    parkAtDecisions(pipeline, 30);
    await pipeline.runContinuityGate([]);

    const next = pipeline.approve();

    expect(next.consecutiveContinuityPasses).toBe(3);
    expect(next.continuityIntervalSuggestions).toHaveLength(1);
    expect(next.continuityIntervalSuggestions[0]).toMatchObject({
      kind: "continuity_interval_suggestion",
      status: "pending",
      triggerPasses: 3,
      currentIntervalChapters: 10,
      suggestedIntervalChapters: 20,
    });
    expect(pipeline.eventBus.historyOf("continuity.intervalSuggestion")).toMatchObject([
      {
        type: "continuity.intervalSuggestion",
        suggestionId: next.continuityIntervalSuggestions[0]!.id,
        consecutivePasses: 3,
        currentIntervalChapters: 10,
        suggestedIntervalChapters: 20,
      },
    ]);
  });

  it("accepts an interval suggestion as a per-book override and persists it", () => {
    const snapshotStore = fakeSnapshotStore();
    const pipeline = buildPipeline({
      initialState: {
        ...stateAt(30, 20),
        consecutiveContinuityPasses: 3,
        continuityIntervalSuggestions: [
          {
            id: "cis-1",
            kind: "continuity_interval_suggestion",
            status: "pending",
            triggerPasses: 3,
            currentIntervalChapters: 10,
            suggestedIntervalChapters: 20,
            createdAt: "2026-06-06T00:00:00.000Z",
          },
        ],
      } as unknown as RuntimeState,
      snapshotStore,
      intervalChapters: 10,
    });

    const next = (
      pipeline as unknown as {
        acceptContinuityIntervalSuggestion(id: string): RuntimeState;
      }
    ).acceptContinuityIntervalSuggestion("cis-1");

    expect(next.continuityIntervalOverride).toBe(20);
    expect(next.consecutiveContinuityPasses).toBe(0);
    expect(next.continuityIntervalSuggestions[0]).toMatchObject({
      id: "cis-1",
      status: "accepted",
    });
    expect(next.continuityIntervalSuggestions[0]!.decidedAt).toBeDefined();
    expect(snapshotStore.committed.at(-1)?.truth.continuityIntervalOverride).toBe(20);
  });

  it("carries forward the authored snapshot (title/promptVersions/committedAt) on a truth-only re-persist (ST-1)", () => {
    const snapshotStore = fakeSnapshotStore();
    const pipeline = buildPipeline({
      initialState: {
        ...stateAt(30, 20),
        consecutiveContinuityPasses: 3,
        continuityIntervalSuggestions: [
          {
            id: "cis-1",
            kind: "continuity_interval_suggestion",
            status: "pending",
            triggerPasses: 3,
            currentIntervalChapters: 10,
            suggestedIntervalChapters: 20,
            createdAt: "2026-06-06T00:00:00.000Z",
          },
        ],
      } as unknown as RuntimeState,
      snapshotStore,
      intervalChapters: 10,
    });

    // Pre-commit an AUTHORED snapshot at the live chapter, then drop any
    // construction-time entries so it is the sole existing snapshot.
    const chapter = pipeline.chapter();
    snapshotStore.clear();
    snapshotStore.commit({
      chapter,
      title: "第三十章 · 入京",
      text: "原始正文",
      truth: { ...stateAt(30, 20) },
      candidates: [{ marker: "keep-me" }],
      traces: [],
      committedAt: "2020-01-01T00:00:00.000Z",
      promptVersions: { writer: "w-7", "auditor-consistency": "cac-2" },
    });

    const next = (
      pipeline as unknown as {
        acceptContinuityIntervalSuggestion(id: string): RuntimeState;
      }
    ).acceptContinuityIntervalSuggestion("cis-1");

    const latest = snapshotStore.committed.at(-1)!;
    // truth updated...
    expect(latest.truth.continuityIntervalOverride).toBe(20);
    expect(next.continuityIntervalOverride).toBe(20);
    // ...but the authored artifacts are preserved, not clobbered.
    expect(latest.title).toBe("第三十章 · 入京");
    expect(latest.text).toBe("原始正文");
    expect(latest.candidates).toEqual([{ marker: "keep-me" }]);
    expect(latest.promptVersions).toEqual({ writer: "w-7", "auditor-consistency": "cac-2" });
    expect(latest.committedAt).toBe("2020-01-01T00:00:00.000Z");
  });

  it("dismisses an interval suggestion without applying an override", () => {
    const snapshotStore = fakeSnapshotStore();
    const pipeline = buildPipeline({
      initialState: {
        ...stateAt(30, 20),
        consecutiveContinuityPasses: 3,
        continuityIntervalSuggestions: [
          {
            id: "cis-1",
            kind: "continuity_interval_suggestion",
            status: "pending",
            triggerPasses: 3,
            currentIntervalChapters: 10,
            suggestedIntervalChapters: 20,
            createdAt: "2026-06-06T00:00:00.000Z",
          },
        ],
      } as unknown as RuntimeState,
      snapshotStore,
      intervalChapters: 10,
    });

    const next = (
      pipeline as unknown as {
        dismissContinuityIntervalSuggestion(id: string): RuntimeState;
      }
    ).dismissContinuityIntervalSuggestion("cis-1");

    expect(next.continuityIntervalOverride).toBeUndefined();
    expect(next.consecutiveContinuityPasses).toBe(0);
    expect(next.continuityIntervalSuggestions[0]).toMatchObject({
      id: "cis-1",
      status: "dismissed",
    });
    expect(snapshotStore.committed.at(-1)?.truth.continuityIntervalOverride).toBeUndefined();
  });

  it("persists accepted block reviews with their cache entry and marker on approve", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(
      registry,
      (input) => makeContinuityReview(input.chapterRange, [makeIssue("ci-block")]),
    );
    const pipeline = buildPipeline({
      initialState: {
        ...stateAt(10, 0),
        consecutiveContinuityPasses: 2,
      } as unknown as RuntimeState,
      registry,
    });
    parkAtDecisions(pipeline, 10);
    await pipeline.runContinuityGate([]);
    pipeline.acceptContinuityIssue("ci-block", "acceptable retcon", "author");

    const next = pipeline.approve();

    expect(next.lastValidContinuityAuditChapter).toBe(10);
    expect(next.consecutiveContinuityPasses).toBe(0);
    expect(next.continuityAuditReviews[0]!.acceptances).toHaveLength(1);
    expect(next.continuityAuditCache[0]).toMatchObject({
      reviewId: next.continuityAuditReviews[0]!.reviewId,
      outcome: "valid",
      chapterRange: { from: 1, to: 10 },
    });
  });

  it("rehydrates a staged serial continuity gate and preserves approve guards", () => {
    const snapshotStore = fakeSnapshotStore();
    const pipeline = buildPipeline({
      initialState: {
        ...stateAt(10, 0),
        consecutiveContinuityPasses: 2,
      } as unknown as RuntimeState,
      snapshotStore,
    });
    const review = makeContinuityReview({ from: 1, to: 10 }, [
      makeIssue("ci-rehydrated", "warn"),
    ]);

    pipeline.rehydrateContinuityGate({
      chapter: 10,
      chapterTitle: "T",
      chapterText: "正文",
      extractorCandidates: { candidates: [] },
      reconcilerProposal: makeProposal(10),
      auditReport: makeAuditReport(10),
      continuityReview: review,
      preflightWarnings: [makePreflightWarning()],
    });

    expect(pipeline.phase()).toBe("awaiting_continuity_acceptance");
    expect(() => pipeline.approve()).toThrow(/continuity gate unresolved/i);

    pipeline.acceptContinuityIssue("ci-rehydrated", "acceptable retcon", "author");
    const next = pipeline.approve();

    expect(next.lastValidContinuityAuditChapter).toBe(10);
    expect(next.consecutiveContinuityPasses).toBe(0);
    expect(next.continuityAuditReviews[0]).toMatchObject({
      reviewId: review.reviewId,
      acceptances: [expect.objectContaining({ issueId: "ci-rehydrated" })],
    });
    expect(next.continuityAuditCache[0]).toMatchObject({
      reviewId: review.reviewId,
      outcome: "valid",
    });
    expect(snapshotStore.committed.at(-1)?.truth.continuityAuditReviews[0]?.reviewId)
      .toBe(review.reviewId);
  });

  it("refuses approve while a continuity review is unsettled", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(
      registry,
      (input) => makeContinuityReview(input.chapterRange, [makeIssue("ci-block")]),
    );
    const pipeline = buildPipeline({
      initialState: {
        ...stateAt(10, 0),
        consecutiveContinuityPasses: 2,
      } as unknown as RuntimeState,
      registry,
    });
    parkAtDecisions(pipeline, 10);
    await pipeline.runContinuityGate([]);

    expect(() => pipeline.approve()).toThrow(/continuity gate unresolved/i);
  });

  it("persists a skipped cache entry and marker after a fail-closed run is skipped once", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(registry, () => {
      throw new ContinuityAuditError("parse_error", "bad continuity JSON");
    });
    const pipeline = buildPipeline({ initialState: stateAt(10, 0), registry });
    parkAtDecisions(pipeline, 10);
    await pipeline.runContinuityGate([]);
    pipeline.skipContinuityGateOnce("author accepts one-run risk", "author");

    const next = pipeline.approve();

    expect(next.lastValidContinuityAuditChapter).toBe(10);
    expect(next.consecutiveContinuityPasses).toBe(0);
    expect(next.continuityAuditReviews).toHaveLength(0);
    expect(next.continuityAuditCache).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          outcome: "failed",
          failureClass: "parse_error",
          chapterRange: { from: 1, to: 10 },
          modelTrace: expect.objectContaining({
            provider: "mock",
            model: "mock-model",
          }),
        }),
        expect.objectContaining({
          outcome: "skipped",
          failureClass: "parse_error",
          reason: "author accepts one-run risk",
          chapterRange: { from: 1, to: 10 },
          modelTrace: expect.objectContaining({
            provider: "mock",
            model: "mock-model",
          }),
        }),
      ]),
    );
    expect(pendingFailure(pipeline)).toBeUndefined();
    expect(continuitySkipped(pipeline)).toBe(false);
  });

  it("rewind clamps the continuity marker and clears pending continuity state", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(
      registry,
      (input) => makeContinuityReview(input.chapterRange, [makeIssue("ci-block")]),
    );
    const snapshotStore = fakeSnapshotStore();
    const targetTruth = stateAt(5, 20);
    commitSnapshot(snapshotStore, 5, targetTruth);
    const pipeline = buildPipeline({
      initialState: stateAt(20, 20),
      registry,
      snapshotStore,
    });
    parkAtDecisions(pipeline, 20);
    await pipeline.runContinuityGate([]);

    const next = pipeline.rewind(5);

    expect(next.lastValidContinuityAuditChapter).toBe(5);
    expect(pendingReview(pipeline)).toBeUndefined();
    expect(pendingFailure(pipeline)).toBeUndefined();
    expect(continuitySkipped(pipeline)).toBe(false);
  });
});

describe("P7-3 pending audit decision + CA sidecar tracking", () => {
  const baseToken: CandidateToken = {
    runId: "r1",
    roundIndex: 0,
    chapterIndex: 10,
    proposalId: "p1",
    candidateHash: "abc",
  };

  it("preselects ordinary audit decision with candidate token", () => {
    const pipeline = buildPipeline({ initialState: stateAt(10) });
    pipeline.preselectAuditDecision("approve", baseToken);
    expect(pipeline.pendingAuditDecision()).toEqual({
      action: "approve",
      candidateToken: baseToken,
      status: "pending",
    });
  });

  it("invalidates pending decision when candidate changes", () => {
    const pipeline = buildPipeline({ initialState: stateAt(10) });
    pipeline.preselectAuditDecision("approve", baseToken);
    const newToken = { ...baseToken, candidateHash: "xyz" };
    pipeline.invalidateStaleCandidates(newToken);
    expect(pipeline.pendingAuditDecision()).toBeUndefined();
  });

  it("keeps pending decision when candidate matches", () => {
    const pipeline = buildPipeline({ initialState: stateAt(10) });
    pipeline.preselectAuditDecision("approve", baseToken);
    pipeline.invalidateStaleCandidates({ ...baseToken });
    expect(pipeline.pendingAuditDecision()).toBeDefined();
  });

  it("setCurrentCandidateToken invalidates stale state", () => {
    const pipeline = buildPipeline({ initialState: stateAt(10) });
    pipeline.preselectAuditDecision("approve", baseToken);
    pipeline.setCurrentCandidateToken({ ...baseToken, candidateHash: "new" });
    expect(pipeline.pendingAuditDecision()).toBeUndefined();
    expect(pipeline.currentCandidateToken()?.candidateHash).toBe("new");
  });

  it("requests a single next-candidate re-audit and clears only stale CA state", async () => {
    const registry = new AgentRegistry();
    registerContinuityAuditor(
      registry,
      (input) => makeContinuityReview(input.chapterRange, [makeIssue("ci-stale", "warn")]),
    );
    const pipeline = buildPipeline({
      initialState: {
        ...stateAt(10, 10),
        forceContinuityAuditNextChapter: true,
      },
      registry,
    });
    parkAtDecisions(pipeline, 10);
    const token = { ...baseToken };
    pipeline.setCurrentCandidateToken(token);
    pipeline.preselectAuditDecision("approve", token);

    await pipeline.runContinuitySidecar(token, []);
    expect(pendingReview(pipeline)?.issues.map((issue) => issue.id)).toEqual(["ci-stale"]);
    expect(pipeline.caAttempt()?.status).toBe("attached");

    (pipeline as unknown as ContinuityReauditProbe).requestContinuityReauditForNextCandidate();

    expect(pendingReview(pipeline)).toBeUndefined();
    expect(pendingFailure(pipeline)).toBeUndefined();
    expect(pipeline.caAttempt()).toBeUndefined();
    expect(pipeline.pendingAuditDecision()).toBeUndefined();
    expect(pipeline.currentCandidateToken()).toBeUndefined();
    expect(pipeline.runtimeState().forceContinuityAuditNextChapter).toBe(true);
    expect((pipeline as unknown as ContinuityReauditProbe).consumeContinuityReauditRequest()).toBe(true);
    expect((pipeline as unknown as ContinuityReauditProbe).consumeContinuityReauditRequest()).toBe(false);
  });

  describe("release gate", () => {
    it("drops stale CA attach when no current candidate token exists", () => {
      const pipeline = buildPipeline({ initialState: stateAt(10) });
      const token = { ...baseToken };

      expect(() => pipeline.attachCaResult({
        review: makeContinuityReview({ from: 1, to: 10 }),
        token,
      })).not.toThrow();

      expect(pipeline.caAttempt()).toBeUndefined();
    });

    it("CA pass auto-releases matching pending audit decision", () => {
      const pipeline = buildPipeline({ initialState: stateAt(10) });
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);
      pipeline.attachCaResult({
        review: {
          reviewId: "car-1",
          chapterRange: { from: 1, to: 10 },
          status: "passed",
          issues: [],
          summary: "ok",
          modelTrace: { provider: "mock", model: "mock", promptVersion: "0.1.0", generatedAt: "2026-06-06T00:00:00Z" },
          acceptances: [],
        },
        token,
      });
      expect(pipeline.pendingAuditDecision()?.status).toBe("released");
    });

    it("CA warn settlement requires second confirmation", () => {
      const pipeline = buildPipeline({ initialState: stateAt(10) });
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      const warnReview = {
        reviewId: "car-1",
        chapterRange: { from: 1, to: 10 },
        status: "blocked" as const,
        issues: [{
          id: "ci-1", severity: "warn" as const,
          kind: "missing_transition" as const,
          title: "test", description: "test", suggestedAction: "test",
        }],
        summary: "warn",
        modelTrace: { provider: "mock", model: "mock", promptVersion: "0.1.0", generatedAt: "2026-06-06T00:00:00Z" },
        acceptances: [],
      };
      pipeline.attachCaResult({ review: warnReview, token });
      expect(pipeline.pendingAuditDecision()?.status).toBe("pending"); // not auto-released
      expect(pipeline.requiresSecondConfirmation()).toBe(false); // not settled yet

      // Settle the warn issue
      const settledReview = {
        ...warnReview,
        acceptances: [{
          issueId: "ci-1",
          decision: "accepted" as const,
          acceptedAtChapter: 10,
          createdAt: "2026-06-06T00:00:00Z",
        }],
      };
      pipeline.attachCaResult({ review: settledReview, token });
      expect(pipeline.requiresSecondConfirmation()).toBe(true);

      // Second confirmation
      pipeline.confirmPendingAfterCaSettle(token);
      expect(pipeline.pendingAuditDecision()?.status).toBe("released");
    });

    it("CA unavailable override does not write pass or reset counter", () => {
      const pipeline = buildPipeline({ initialState: stateAt(10) });
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      const prevCounter = pipeline.consecutiveCaPasses();
      pipeline.overrideCaUnavailable(token);

      expect(pipeline.consecutiveCaPasses()).toBe(prevCounter); // unchanged
      expect(pipeline.isNextChapterCaDue()).toBe(true); // forced
      expect(pipeline.pendingAuditDecision()?.status).toBe("released"); // can progress
    });

    it("drops unavailable override when no current candidate token exists", () => {
      const pipeline = buildPipeline({ initialState: stateAt(10) });
      const token = { ...baseToken };
      pipeline.preselectAuditDecision("approve", token);

      expect(() => pipeline.overrideCaUnavailable(token)).not.toThrow();

      expect(pipeline.pendingAuditDecision()?.status).toBe("pending");
      expect(pipeline.isNextChapterCaDue()).toBe(false);
    });
  });

  describe("CA sidecar launch", () => {
    it("attaches review to matching candidate token", async () => {
      const registry = new AgentRegistry();
      registerContinuityAuditor(
        registry,
        (_input) =>
          makeContinuityReview({ from: 1, to: 10 }),
      );
      const pipeline = buildPipeline({
        initialState: stateAt(10),
        registry,
      });
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);

      const result = await pipeline.runContinuitySidecar(token, []);
      expect(result.attached).toBe(true);
      expect(pipeline.attachedCaReview()?.candidateToken).toEqual(token);
      expect(pipeline.caAttempt()?.status).toBe("attached");
    });

    it("auto-releases matching pending decision when sidecar runner returns a pass", async () => {
      const registry = new AgentRegistry();
      registerContinuityAuditor(
        registry,
        (input) => makeContinuityReview(input.chapterRange),
      );
      const pipeline = buildPipeline({
        initialState: stateAt(10),
        registry,
      });
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      await pipeline.runContinuitySidecar(token, []);

      expect(pipeline.pendingAuditDecision()?.status).toBe("released");
    });

    it("keeps blocked sidecar reviews at the revise decision gate and syncs acceptances", async () => {
      const registry = new AgentRegistry();
      registerContinuityAuditor(
        registry,
        (input) => makeContinuityReview(input.chapterRange, [makeIssue("ci-sidecar", "warn")]),
      );
      const pipeline = buildPipeline({
        initialState: stateAt(10),
        registry,
      });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      const result = await pipeline.runContinuitySidecar(token, []);

      expect(result.attached).toBe(true);
      expect(pipeline.phase()).toBe("awaiting_decisions");
      expect(pipeline.continuitySettled()).toBe(false);
      expect(pendingReview(pipeline)?.issues.map((issue) => issue.id)).toEqual(["ci-sidecar"]);

      pipeline.acceptContinuityIssue("ci-sidecar", "accepted by author");

      expect(pipeline.phase()).toBe("awaiting_decisions");
      expect(pipeline.continuitySettled()).toBe(true);
      expect(pendingReview(pipeline)?.acceptances).toEqual([
        expect.objectContaining({ issueId: "ci-sidecar", userNote: "accepted by author" }),
      ]);
      expect(pipeline.caAttempt()?.review?.acceptances).toEqual([
        expect.objectContaining({ issueId: "ci-sidecar", userNote: "accepted by author" }),
      ]);
      expect(pipeline.requiresSecondConfirmation()).toBe(true);
    });

    it("clears a stale blocked pending review when a re-run sidecar attaches clean (delegation re-audit)", async () => {
      // Regression: runContinuitySidecar only overwrote pendingContinuityAudit
      // when the fresh review had blocking issues — a CLEAN re-audit left the
      // stale blocked review pending, so continuitySettled() stayed false and
      // the gate froze on the old verdict forever.
      const registry = new AgentRegistry();
      let call = 0;
      registerContinuityAuditor(registry, (input) => {
        call += 1;
        return call === 1
          ? makeContinuityReview(input.chapterRange, [makeIssue("ci-stale-block", "block")])
          : makeContinuityReview(input.chapterRange);
      });
      const pipeline = buildPipeline({
        initialState: stateAt(10),
        registry,
      });
      parkAtDecisions(pipeline, 10);
      const token1 = { ...baseToken };
      pipeline.setCurrentCandidateToken(token1);
      pipeline.preselectAuditDecision("approve", token1);

      await pipeline.runContinuitySidecar(token1, []);
      expect(pendingReview(pipeline)?.issues.map((issue) => issue.id)).toEqual(["ci-stale-block"]);
      expect(pipeline.continuitySettled()).toBe(false);

      // Revised candidate → sidecar re-runs and comes back clean.
      const token2 = { ...baseToken, roundIndex: 1, candidateHash: "def" };
      pipeline.setCurrentCandidateToken(token2);
      pipeline.preselectAuditDecision("approve", token2);
      const result = await pipeline.runContinuitySidecar(token2, []);

      expect(result.attached).toBe(true);
      expect(pendingReview(pipeline)).toBeUndefined();
      expect(pipeline.continuitySettled()).toBe(true);
    });

    it("keeps failed sidecar attempts at the revise decision gate for explicit skip/retry", async () => {
      const registry = new AgentRegistry();
      registerContinuityAuditor(registry, () => {
        throw new ContinuityAuditError("provider_failure", "CA unavailable");
      });
      const pipeline = buildPipeline({
        initialState: stateAt(10),
        registry,
      });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      const result = await pipeline.runContinuitySidecar(token, []);

      expect(result.attached).toBe(false);
      expect(pipeline.phase()).toBe("awaiting_decisions");
      expect(pipeline.continuitySettled()).toBe(false);
      expect(pendingFailure(pipeline)).toMatchObject({
        failureClass: "provider_failure",
        reason: "CA unavailable",
      });
      expect(pipeline.pendingAuditDecision()?.status).toBe("pending");

      pipeline.skipContinuityGateOnce("continue after provider outage");

      expect(pipeline.phase()).toBe("awaiting_decisions");
      expect(pipeline.continuitySettled()).toBe(true);
    });

    it("ignores sidecar failures after the candidate token becomes stale", async () => {
      const registry = new AgentRegistry();
      let rejectAgent: ((reason: unknown) => void) | undefined;
      const agent: AgentHandler<unknown, ContinuityAuditReview> = {
        name: "auditor-consistency",
        invoke: () =>
          new Promise<ContinuityAuditReview>((_resolve, reject) => {
            rejectAgent = reject;
          }),
      };
      registry.register(agent);
      const pipeline = buildPipeline({
        initialState: stateAt(10),
        registry,
      });
      parkAtDecisions(pipeline, 10);

      const staleToken = { ...baseToken, candidateHash: "old" };
      const currentToken = { ...baseToken, candidateHash: "new" };
      pipeline.setCurrentCandidateToken(staleToken);

      const promise = pipeline.runContinuitySidecar(staleToken, []);

      pipeline.setCurrentCandidateToken(currentToken);
      rejectAgent!(new ContinuityAuditError("transport", "timed out"));

      const result = await promise;
      expect(result.attached).toBe(false);
      expect(pipeline.phase()).toBe("awaiting_decisions");
      expect(pendingFailure(pipeline)).toBeUndefined();
      expect(pipeline.caAttempt()?.status).toBe("stale");
    });

    it("does not attach sidecar results when there is no current candidate token", async () => {
      const registry = new AgentRegistry();
      let resolveAgent: ((v: ContinuityAuditReview) => void) | undefined;
      const agent: AgentHandler<unknown, ContinuityAuditReview> = {
        name: "auditor-consistency",
        invoke: () =>
          new Promise<ContinuityAuditReview>((resolve) => {
            resolveAgent = resolve;
          }),
      };
      registry.register(agent);
      const pipeline = buildPipeline({
        initialState: stateAt(10),
        registry,
      });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);

      const promise = pipeline.runContinuitySidecar(token, []);

      pipeline.reject("try again");
      resolveAgent!(makeContinuityReview({ from: 1, to: 10 }));

      const result = await promise;
      expect(result.attached).toBe(false);
      expect(pipeline.caAttempt()).toBeUndefined();
      expect(pendingReview(pipeline)).toBeUndefined();
    });

    it("retryContinuityGate clears stale sidecar release-gate state", async () => {
      const registry = new AgentRegistry();
      registerContinuityAuditor(
        registry,
        (input) => makeContinuityReview(input.chapterRange, [makeIssue("ci-sidecar", "warn")]),
      );
      const pipeline = buildPipeline({
        initialState: stateAt(10),
        registry,
      });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      await pipeline.runContinuitySidecar(token, []);
      expect(pipeline.requiresSecondConfirmation()).toBe(false);
      expect(pipeline.caAttempt()?.status).toBe("attached");

      pipeline.retryContinuityGate();

      expect(pipeline.phase()).toBe("awaiting_decisions");
      expect(pipeline.caAttempt()).toBeUndefined();
      expect(pipeline.pendingAuditDecision()?.status).toBe("pending");
      expect(pipeline.currentCandidateToken()).toEqual(token);
    });

    it("reject clears all sidecar release-gate state", () => {
      const pipeline = buildPipeline({ initialState: stateAt(10) });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);
      pipeline.overrideCaUnavailable(token);

      pipeline.reject("try again");

      expect(pipeline.currentCandidateToken()).toBeUndefined();
      expect(pipeline.pendingAuditDecision()).toBeUndefined();
      expect(pipeline.caAttempt()).toBeUndefined();
      expect(pipeline.isNextChapterCaDue()).toBe(false);
    });

    it("resetAfterAbort clears all sidecar release-gate state", () => {
      const pipeline = buildPipeline({ initialState: stateAt(10) });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);
      pipeline.attachCaResult({
        review: makeContinuityReview({ from: 1, to: 10 }, [makeIssue("ci-1", "warn")]),
        token,
      });

      pipeline.resetAfterAbort();

      expect(pipeline.currentCandidateToken()).toBeUndefined();
      expect(pipeline.pendingAuditDecision()).toBeUndefined();
      expect(pipeline.caAttempt()).toBeUndefined();
      expect(pipeline.isNextChapterCaDue()).toBe(false);
    });

    it("rejects stale candidate token", async () => {
      const registry = new AgentRegistry();
      let resolveAgent: ((v: ContinuityAuditReview) => void) | undefined;
      const agent: import("./agent-registry.js").AgentHandler<unknown, ContinuityAuditReview> = {
        name: "auditor-consistency",
        invoke: () =>
          new Promise<ContinuityAuditReview>((resolve) => {
            resolveAgent = resolve;
          }),
      };
      registry.register(agent);
      const pipeline = buildPipeline({
        initialState: stateAt(10),
        registry,
      });

      const staleToken = { ...baseToken, candidateHash: "old" };
      const currentToken = { ...baseToken, candidateHash: "new" };
      pipeline.setCurrentCandidateToken(staleToken);

      const promise = pipeline.runContinuitySidecar(staleToken, []);

      // Candidate changes while CA is running
      pipeline.setCurrentCandidateToken(currentToken);

      // Now resolve the agent
      resolveAgent!(makeContinuityReview({ from: 1, to: 10 }));

      const result = await promise;
      expect(result.attached).toBe(false);
      expect(pipeline.caAttempt()?.status).toBe("stale");
    });

    it("does not change pipeline phase", async () => {
      const registry = new AgentRegistry();
      registerContinuityAuditor(
        registry,
        (input) =>
          makeContinuityReview(input.chapterRange, [makeIssue("ci-1")]),
      );
      const pipeline = buildPipeline({ initialState: stateAt(10), registry });
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);

      const phaseBefore = pipeline.phase();
      await pipeline.runContinuitySidecar(token, []);
      expect(pipeline.phase()).toBe(phaseBefore);
    });
  });

  describe("consecutive pass counter at approve", () => {
    it("committed CA pass increments counter", async () => {
      // Both old gate (pass) and sidecar (pass, no overrides) → counter +1
      const registry = new AgentRegistry();
      registerContinuityAuditor(
        registry,
        (input) => makeContinuityReview(input.chapterRange), // no issues = passed
      );
      const pipeline = buildPipeline({
        initialState: stateAt(10, 0),
        registry,
      });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      await pipeline.runContinuityGate([]);
      await pipeline.runContinuitySidecar(token, []);

      const before = pipeline.consecutiveCaPasses();
      const next = pipeline.approve();
      expect(next.consecutiveContinuityPasses).toBe(before + 1);
    });

    it("CA warn/block override resets counter to 0", async () => {
      // Old gate: blocked review + issue accepted (settled) → pendingContinuityAudit settled
      // Sidecar: warn review + confirmPendingAfterCaSettle → _caWarnBlockOverridden = true
      const registry = new AgentRegistry();
      registerContinuityAuditor(
        registry,
        (input) => makeContinuityReview(input.chapterRange, [makeIssue("ci-warn", "warn")]),
      );
      const pipeline = buildPipeline({
        initialState: {
          ...stateAt(10, 0),
          consecutiveContinuityPasses: 3,
        } as unknown as RuntimeState,
        registry,
      });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      // Old gate runs, blocks at continuity acceptance due to warn issue
      await pipeline.runContinuityGate([]);
      // Accept the issue to settle the old gate
      pipeline.acceptContinuityIssue("ci-warn", "acceptable", "author");

      // Sidecar runs concurrently, returns a warn review
      const warnReview: ContinuityAuditReview = {
        reviewId: "car-warn",
        chapterRange: { from: 1, to: 10 },
        status: "blocked",
        issues: [{
          id: "ci-warn",
          severity: "warn",
          kind: "missing_transition",
          title: "test",
          description: "test",
          suggestedAction: "test",
        }],
        summary: "warn",
        modelTrace: {
          provider: "mock",
          model: "mock",
          promptVersion: "0.1.0",
          generatedAt: "2026-06-06T00:00:00Z",
        },
        acceptances: [],
      };
      const settledReview: ContinuityAuditReview = {
        ...warnReview,
        acceptances: [{
          issueId: "ci-warn",
          decision: "accepted",
          acceptedAtChapter: 10,
          createdAt: "2026-06-06T00:00:00Z",
        }],
      };
      pipeline.attachCaResult({ review: settledReview, token });
      // Sidecar warn-settle requires second confirmation → sets _caWarnBlockOverridden
      pipeline.confirmPendingAfterCaSettle(token);

      const next = pipeline.approve();
      expect(next.consecutiveContinuityPasses).toBe(0);
    });

    it("CA unavailable override leaves counter unchanged", async () => {
      // CA fails (unavailable), user skips old gate and overrides sidecar unavailable
      // → counter must NOT change
      const registry = new AgentRegistry();
      registerContinuityAuditor(registry, () => {
        throw new ContinuityAuditError("provider_failure", "CA unavailable");
      });
      const pipeline = buildPipeline({
        initialState: {
          ...stateAt(10, 0),
          consecutiveContinuityPasses: 2,
        } as unknown as RuntimeState,
        registry,
      });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      // Old gate throws → pendingContinuityFailure set
      await pipeline.runContinuityGate([]);

      // Sidecar: user overrides CA unavailable
      pipeline.overrideCaUnavailable(token);

      // Old gate must be skipped to allow approve()
      pipeline.skipContinuityGateOnce("CA unavailable, continue", "author");

      const counterBefore = pipeline.consecutiveCaPasses();
      const next = pipeline.approve();
      expect(next.consecutiveContinuityPasses).toBe(counterBefore);
      expect(next.lastValidContinuityAuditChapter).toBe(0);
      expect(next.forceContinuityAuditNextChapter).toBe(true);
    });

    it("sidecar-only path persists review and updates counter", () => {
      // Setup: pipeline at awaiting_decisions, sidecar review attached via
      // attachCaResult, no runContinuityGate call → pendingContinuityAudit stays
      // undefined. The new sidecar-only branch in approve() must persist the
      // review and increment the counter.
      const pipeline = buildPipeline({ initialState: stateAt(10, 0) });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      // Attach a passing sidecar review directly (old gate never runs)
      const sidecarReview: ContinuityAuditReview = makeContinuityReview(
        { from: 1, to: 10 },
      );
      pipeline.attachCaResult({ review: sidecarReview, token });
      // attachCaResult auto-releases on pass, so _pendingAuditDecision.status = "released"
      // No pendingContinuityAudit is set (old gate never ran)

      const before = pipeline.consecutiveCaPasses();
      const next = pipeline.approve();

      // Review must be persisted in continuityAuditReviews
      expect(next.continuityAuditReviews).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ reviewId: sidecarReview.reviewId }),
        ]),
      );
      // lastValidContinuityAuditChapter must be updated
      expect(next.lastValidContinuityAuditChapter).toBe(10);
      // Counter must increment (clean pass, no overrides)
      expect(next.consecutiveContinuityPasses).toBe(before + 1);
    });

    it("sidecar-only path rejects unsettled blocked CA reviews", () => {
      const pipeline = buildPipeline({ initialState: stateAt(10, 0) });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      pipeline.attachCaResult({
        review: makeContinuityReview({ from: 1, to: 10 }, [makeIssue("ci-block")]),
        token,
      });

      expect(() => pipeline.approve()).toThrow("continuity gate unresolved");
    });

    it("sidecar-only path requires second confirmation before committing settled blocked CA reviews", () => {
      const pipeline = buildPipeline({
        initialState: {
          ...stateAt(10, 0),
          consecutiveContinuityPasses: 2,
        } as RuntimeState,
      });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      const settledReview = {
        ...makeContinuityReview({ from: 1, to: 10 }, [makeIssue("ci-block")]),
        acceptances: [{
          issueId: "ci-block",
          decision: "accepted" as const,
          acceptedAtChapter: 10,
          createdAt: "2026-06-06T00:00:00Z",
        }],
      };
      pipeline.attachCaResult({ review: settledReview, token });

      expect(() => pipeline.approve()).toThrow("continuity gate unresolved");

      pipeline.confirmPendingAfterCaSettle(token);
      const next = pipeline.approve();
      expect(next.consecutiveContinuityPasses).toBe(0);
    });

    it("sidecar-only confirmed CA settlement persists CPF mask and writeback patch", async () => {
      const registry = new AgentRegistry();
      const issue: ContinuityAuditIssue = {
        ...makeIssue("ci-block"),
        relatedFactIds: ["fact-new"],
      };
      const review = makeContinuityReview({ from: 1, to: 10 }, [issue]);
      registerContinuityAuditor(registry, () => review);
      const snapshotStore = fakeSnapshotStore();
      const pipeline = buildPipeline({
        initialState: stateAt(10, 0),
        registry,
        snapshotStore,
      });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      const warning = makePreflightWarning();
      await pipeline.runContinuitySidecar(token, [warning]);
      pipeline.attachCaResult({
        review: {
          ...review,
          acceptances: [{
            issueId: "ci-block",
            decision: "accepted",
            acceptedAtChapter: 10,
            createdAt: "2026-06-06T00:00:00Z",
          }],
        },
        token,
      });
      pipeline.confirmPendingAfterCaSettle(token);

      const next = pipeline.approve();

      expect(next.cpfSuppressionMasks).toHaveLength(1);
      const mask = next.cpfSuppressionMasks[0]!;
      expect(mask).toMatchObject({
        sourceReviewId: review.reviewId,
        sourceIssueId: "ci-block",
        chapterAtCreation: 10,
        writebackRejected: false,
        status: "active",
        issueFingerprint: {
          kind: "missing_transition",
          subject: "林烬",
          predicateFamily: "location",
          scope: { fromChapter: 1, toChapter: 10 },
        },
      });

      expect(next.ruleWritebackPatches).toHaveLength(1);
      expect(next.ruleWritebackPatches[0]).toMatchObject({
        targetStore: "book-rules",
        scope: "book",
        entityId: "林烬",
        ruleFamily: "location",
        baseVersion: 0,
        expectedEntityHash: "",
        sourceMaskIds: [mask.maskId],
        status: "pending",
        operations: [{
          op: "add-suppression",
          kind: "missing_transition",
          subject: "林烬",
          predicateFamily: "location",
          scope: { fromChapter: 1, toChapter: 10 },
        }],
      });
      expect(snapshotStore.committed.at(-1)?.truth.cpfSuppressionMasks).toEqual(
        next.cpfSuppressionMasks,
      );
      expect(snapshotStore.committed.at(-1)?.truth.ruleWritebackPatches).toEqual(
        next.ruleWritebackPatches,
      );
    });

    it("filters masked CPF repeats and expires masks with no repeat on sidecar CPF pass", async () => {
      const registry = new AgentRegistry();
      registerContinuityAuditor(
        registry,
        (input) => makeContinuityReview(input.chapterRange),
      );
      const pipeline = buildPipeline({
        initialState: {
          ...stateAt(10, 0),
          cpfSuppressionMasks: [makeCpfMask()],
        },
        registry,
      });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      await pipeline.runContinuitySidecar(token, [makePreflightWarning()]);
      const repeated = pipeline.approve();

      expect(repeated.cpfSuppressionMasks[0]!.status).toBe("active");
      expect(repeated.continuityAuditCache.at(-1)?.preflightSignals).toEqual([]);

      const nextPipeline = buildPipeline({
        initialState: {
          ...repeated,
          worldClock: { currentChapter: 11 },
        },
        registry,
      });
      parkAtDecisions(nextPipeline, 11);
      const nextToken = { ...baseToken, chapterIndex: 11, proposalId: "p11", candidateHash: "def" };
      nextPipeline.setCurrentCandidateToken(nextToken);
      nextPipeline.preselectAuditDecision("approve", nextToken);

      await nextPipeline.runContinuitySidecar(nextToken, []);
      const expired = nextPipeline.approve();

      expect(expired.cpfSuppressionMasks[0]!.status).toBe("expired");
    });

    it("sidecar state is cleared after approve", async () => {
      const registry = new AgentRegistry();
      registerContinuityAuditor(
        registry,
        (input) => makeContinuityReview(input.chapterRange),
      );
      const pipeline = buildPipeline({
        initialState: stateAt(10, 0),
        registry,
      });
      parkAtDecisions(pipeline, 10);
      const token = { ...baseToken };
      pipeline.setCurrentCandidateToken(token);
      pipeline.preselectAuditDecision("approve", token);

      await pipeline.runContinuityGate([]);
      await pipeline.runContinuitySidecar(token, []);
      pipeline.approve();

      expect(pipeline.pendingAuditDecision()).toBeUndefined();
      expect(pipeline.caAttempt()).toBeUndefined();
      expect(pipeline.isNextChapterCaDue()).toBe(false);
    });
  });
});
