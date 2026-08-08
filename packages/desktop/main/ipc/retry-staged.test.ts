import { describe, expect, it } from "vitest";
import {
  AgentRegistry,
  EventBus,
  finalizeEmergencyPrompt,
  InMemoryRunArchiveStore,
  InMemorySnapshotStore,
  MockAgentRuntime,
  Pipeline,
  Router,
} from "@muses/writing-core";
import type {
  AuditIssue,
  AuditReport,
  Phase1GuardrailSnapshot,
  RouterConfig,
} from "@muses/writing-contracts";
import { RunRecorder } from "./run-recorder.js";
import {
  latestCheckpoint,
  buildResumeFromCheckpoints,
  extractStagePartial,
  isReleasableDraft,
  RELEASE_HARD_FLOOR,
} from "./retry-staged.js";

function seedRun(store: InMemoryRunArchiveStore, runId: string): void {
  store.beginRun({
    runId,
    chapter: 12,
    bookId: "b1",
    startedAt: 1000,
    status: "staged",
    staged: {
      reason: "stage-error",
      phase: "auditing",
      recoverable: true,
      availableActions: ["purge", "retry"],
    },
    recordingComplete: true,
  });
  const write = (productKind: string, stage: string, attempt: number, product: unknown) =>
    store.writeCheckpoint(runId, {
      checkpoint: {
        runId,
        chapter: 12,
        stage,
        agent: stage,
        attempt,
        status: "completed",
        productKind: productKind as never,
        productRef: `checkpoints/${stage}-attempt-${attempt}.json`,
        startedAt: 0,
      },
      productJson: product,
    });
  write("plan", "planning", 1, { body: "memo text" });
  write("composer-context", "composing", 1, { sources: [], assembledContext: "ctx" });
  write("chapter-draft", "writing", 1, { chapterTitle: "T", chapterText: "正文草稿" });
  write("extractor-output", "extracting", 1, { candidates: [] });
  write("reconciler-proposal", "reconciling", 1, {
    proposalId: "p1",
    generatedAt: "2026-07-19T00:00:00.000Z",
    generatedBy: {
      agent: "reconciler",
      agentVersion: "0.0.1",
      promptVersion: "0.0.3",
      model: "m",
      provider: "p",
    },
    chapter: 12,
    jsonDelta: { chapter: 12, notes: ["continuity"] },
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "typed emission fixture",
    decision: "pending",
    codexEmission: {
      intents: [
        {
          action: "update",
          id: "codex:character:lin",
          kind: "character",
          expectedVersion: 2,
          baseVersion: 2,
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "data.currentState", value: "受伤" }],
          },
          evidence: {
            note: "“林秋左肩旧伤裂开”",
            refs: ["physicalState/0"],
            field: "data.currentState",
            base: "正常",
            proposed: "受伤",
          },
          sourceChapter: 12,
        },
      ],
      draftProposals: [],
      diagnostics: [],
    },
  });
}

function auditReport(issues: AuditIssue[] = []): AuditReport {
  return {
    reportId: "audit-1",
    generatedAt: "2026-06-09T00:00:00.000Z",
    chapter: 12,
    passed: !issues.some((issue) => issue.severity === "block"),
    overallScore: issues.length === 0 ? 90 : 72,
    issues,
    summary: issues.length === 0 ? "ok" : "needs revise",
    generatedBy: {
      agent: { name: "auditor", version: "1" },
      promptRef: {
        agent: "auditor",
        version: "1",
        language: "zh",
        domain: "webnovel",
      },
      model: "m",
      provider: "p",
    },
  };
}

function auditIssue(id = "i1"): AuditIssue {
  return {
    id,
    severity: "warn",
    dimension: "continuity",
    description: "fix this",
  };
}

function phase1Snapshot(runId: string): Phase1GuardrailSnapshot {
  const hash = `sha256:${"a".repeat(64)}` as const;
  return {
    schemaVersion: 1,
    runId,
    chapter: 12,
    lifecycleStatus: "CONTEXT_READY",
    stage: "writing",
    resolvedRefIds: [],
    requiredRefSetHash: hash,
    validatorCoverage: {
      requiredRefResolution: "AVAILABLE",
      receiptByteVerification: "UNAVAILABLE",
      lengthPolicy: { coverage: "UNAVAILABLE" },
    },
    routeAuthority: { owner: "router-config", version: 2 },
    writerInvocationCount: 1,
    writerModelCallCount: 2,
  };
}

describe("latestCheckpoint", () => {
  it("returns the highest-attempt checkpoint for a productKind regardless of read order", () => {
    const store = new InMemoryRunArchiveStore();
    seedRun(store, "r1");
    store.writeCheckpoint("r1", {
      checkpoint: {
        runId: "r1",
        chapter: 12,
        stage: "writing",
        agent: "writer",
        attempt: 2,
        status: "completed",
        productKind: "chapter-draft",
        productRef: "checkpoints/writing-attempt-2.json",
        startedAt: 0,
      },
      productJson: { chapterTitle: "T2", chapterText: "二稿" },
    });
    store.writeCheckpoint("r1", {
      checkpoint: {
        runId: "r1",
        chapter: 12,
        stage: "auditing",
        agent: "auditor",
        attempt: 1,
        status: "failed",
        productKind: "audit-report",
        productRef: "checkpoints/auditing-attempt-1.json",
        startedAt: 0,
      },
      productJson: { reportId: "a1" },
    });

    const cps = store.readCheckpoints("r1");
    expect(latestCheckpoint(cps, "chapter-draft")?.attempt).toBe(2);
    expect(latestCheckpoint(cps, "audit-report")?.productKind).toBe("audit-report");
    expect(latestCheckpoint(cps, "revision-draft")).toBeUndefined();
  });
});

describe("isReleasableDraft", () => {
  it("accepts a non-empty draft above the hard floor", () => {
    expect(
      isReleasableDraft({
        chapterTitle: "T",
        chapterText: "字".repeat(RELEASE_HARD_FLOOR),
      }),
    ).toBe(true);
  });

  it("rejects empty / below-floor / missing text", () => {
    expect(isReleasableDraft({ chapterTitle: "T", chapterText: "" })).toBe(false);
    expect(
      isReleasableDraft({
        chapterTitle: "T",
        chapterText: "字".repeat(RELEASE_HARD_FLOOR - 1),
      }),
    ).toBe(false);
    expect(isReleasableDraft(undefined)).toBe(false);
    expect(isReleasableDraft({ chapterTitle: "T" })).toBe(false);
  });
});

describe("buildResumeFromCheckpoints", () => {
  it("appends cumulative receipt/route/count evidence after a cold writing restart", async () => {
    const store = new InMemoryRunArchiveStore();
    const runId = "cold-writing";
    const oldRecorder = new RunRecorder({
      runId,
      chapter: 12,
      bookId: "b1",
      store,
      broadcast: () => {},
      now: () => 1000,
    });
    oldRecorder.begin();
    const archived = phase1Snapshot(runId);
    oldRecorder.phase1Guardrail(archived);
    for (const [stage, productKind, productJson] of [
      ["planning", "plan", { body: "memo" }],
      ["composing", "composer-context", { phase1RequiredContext: {} }],
    ] as const) {
      oldRecorder.checkpoint({
        checkpoint: {
          runId,
          chapter: 12,
          stage,
          agent: stage,
          attempt: 1,
          status: "completed",
          productKind,
          productRef: `checkpoints/${stage}-attempt-1.json`,
          startedAt: 0,
        },
        productJson,
      });
    }
    oldRecorder.stage({
      reason: "stage-error",
      phase: "writing",
      recoverable: true,
      availableActions: ["retry", "purge"],
    }, { tokens: { prompt: 0, completion: 0 }, cost: 0, durationMs: 1 });

    const resume = buildResumeFromCheckpoints(store, runId, "writing");
    const receipt = finalizeEmergencyPrompt({
      promptPrefix: "prefix",
      promptSuffix: "suffix",
      requiredProjections: [],
      promptSerializationVersion: "phase-1-restart-v1",
      rendererRegistry: {},
    }).receipt;
    const bus = new EventBus();
    const registry = new AgentRegistry();
    registry.register({
      name: "writer",
      invoke: async (_input, ctx) => {
        ctx.bus.emit({
          type: "llm.call",
          eventId: "cold-provider",
          timestamp: "2026-08-09T00:00:00.000Z",
          bookId: ctx.bookId,
          chapter: ctx.chapter,
          agent: "writer",
          stage: "writing",
          route: ctx.route,
          promptHash: "cold-prompt",
          durationMs: 1,
          status: "success",
          providerRequestCount: 2,
        });
        return {
          chapterTitle: "恢复稿",
          chapterText: "字".repeat(2500),
          emergencyContextReceipt: receipt,
        };
      },
    });
    const pipeline = new Pipeline({
      bus,
      router: new Router({
        schemaVersion: 2,
        agents: {},
        defaults: { provider: "mock", model: "restart-model", temperature: 0 },
        allowStyleClassMixing: false,
      } satisfies RouterConfig),
      snapshotStore: new InMemorySnapshotStore(),
      registry,
      runtime: new MockAgentRuntime(),
      bookId: "b1",
    });
    pipeline.setActiveRunId(runId);
    pipeline.rehydrateForRetry(resume.rehydrate);
    pipeline.rehydratePhase1GuardrailSnapshot(resume.phase1Guardrail!);
    const restartRecorder = new RunRecorder({
      runId,
      chapter: 12,
      bookId: "b1",
      store,
      broadcast: () => {},
      startedAt: 1000,
      now: () => 1010,
    });
    restartRecorder.reopenForRetry({ stage: "writing", previousAttempt: 1, nextAttempt: 2 });
    const unsubscribe = bus.on("pipeline.phase1Guardrail", (event) =>
      restartRecorder.phase1Guardrail(event.snapshot));
    try {
      await pipeline.write({ targetWords: 2500 });
    } finally {
      unsubscribe();
    }

    const guardrails = store.readEvents(runId).filter(
      (event): event is Extract<typeof event, { type: "phase1-guardrail" }> =>
        event.type === "phase1-guardrail",
    );
    expect(guardrails[0]?.snapshot).toEqual(archived);
    expect(guardrails.at(-1)?.snapshot).toMatchObject({
      lifecycleStatus: "PROMPT_VERIFIED",
      writerInvocationCount: 2,
      writerModelCallCount: 4,
      selectedRoute: { model: "restart-model" },
      emergencyContextReceipt: receipt,
    });
    expect(guardrails.at(-1)?.seq).toBeGreaterThan(guardrails[0]?.seq ?? -1);
  });

  it("includes the latest validated Phase -1 archive snapshot in resume planning", () => {
    const store = new InMemoryRunArchiveStore();
    seedRun(store, "r1");
    store.appendEvent("r1", {
      type: "phase1-guardrail",
      t: 10,
      snapshot: phase1Snapshot("r1"),
    });
    store.appendEvent("r1", {
      type: "phase1-guardrail",
      t: 20,
      snapshot: {
        ...phase1Snapshot("r1"),
        writerInvocationCount: 2,
        writerModelCallCount: 4,
      },
    });

    const resume = buildResumeFromCheckpoints(store, "r1", "writing");

    expect(resume.phase1Guardrail).toMatchObject({
      runId: "r1",
      chapter: 12,
      writerInvocationCount: 2,
      writerModelCallCount: 4,
    });
  });

  it("rejects an archived Phase -1 snapshot for another run or chapter", () => {
    const store = new InMemoryRunArchiveStore();
    seedRun(store, "r1");
    store.appendEvent("r1", {
      type: "phase1-guardrail",
      t: 10,
      snapshot: phase1Snapshot("other-run"),
    });

    expect(() => buildResumeFromCheckpoints(store, "r1", "writing"))
      .toThrow(/guardrail identity mismatch/);
  });

  it("reconstructs auditing-retry rehydration + inputs (v3: no proposal rehydration)", () => {
    const store = new InMemoryRunArchiveStore();
    seedRun(store, "r1");

    const resume = buildResumeFromCheckpoints(store, "r1", "auditing");

    expect(resume.fromStage).toBe("auditing");
    expect(resume.targetPhase).toBe("awaiting_audit");
    expect(resume.rehydrate.chapterTitle).toBe("T");
    expect(resume.rehydrate.chapterText).toBe("正文草稿");
    // Component 5 v3: extract/reconcile re-derive in the post-accept 后处理 —
    // an auditing retry carries no stale proposal back into the pipeline.
    expect(resume.rehydrate.reconcilerProposal).toBeUndefined();
    expect(resume.products.memo).toBe("memo text");
    expect(resume.products.chapterTitle).toBe("T");
    expect(resume.products.chapterText).toBe("正文草稿");
  });

  it("an auditing retry needs no extract/reconcile checkpoints (v3 audit-first)", () => {
    const store = new InMemoryRunArchiveStore();
    // plan + composer + draft only — no extractor/reconciler checkpoints
    store.beginRun({
      runId: "r1b",
      chapter: 12,
      bookId: "b1",
      startedAt: 1000,
      status: "staged",
      staged: {
        reason: "stage-error",
        phase: "auditing",
        recoverable: true,
        availableActions: ["purge", "retry"],
      },
      recordingComplete: true,
    });
    const write = (productKind: string, stage: string, product: unknown) =>
      store.writeCheckpoint("r1b", {
        checkpoint: {
          runId: "r1b",
          chapter: 12,
          stage: stage as never,
          agent: stage,
          attempt: 1,
          status: "completed",
          productKind: productKind as never,
          productRef: `checkpoints/${stage}-attempt-1.json`,
          startedAt: 0,
        },
        productJson: product,
      });
    write("plan", "planning", { body: "memo text" });
    write("composer-context", "composing", { sources: [], assembledContext: "ctx" });
    write("chapter-draft", "writing", { chapterTitle: "T", chapterText: "正文草稿" });

    const resume = buildResumeFromCheckpoints(store, "r1b", "auditing");

    expect(resume.fromStage).toBe("auditing");
    expect(resume.rehydrate.chapterText).toBe("正文草稿");
    expect(resume.rehydrate.reconcilerProposal).toBeUndefined();
  });

  it("throws when a required upstream checkpoint is missing", () => {
    const store = new InMemoryRunArchiveStore();
    store.beginRun({
      runId: "r2",
      chapter: 12,
      bookId: "b1",
      startedAt: 1000,
      status: "staged",
      staged: {
        reason: "stage-error",
        phase: "auditing",
        recoverable: true,
        availableActions: ["purge"],
      },
      recordingComplete: true,
    });

    expect(() => buildResumeFromCheckpoints(store, "r2", "auditing")).toThrow(/checkpoint/i);
  });

  it("throws for revising retry when the plan checkpoint is missing", () => {
    const store = new InMemoryRunArchiveStore();
    const runId = "r3";
    store.beginRun({
      runId,
      chapter: 12,
      bookId: "b1",
      startedAt: 1000,
      status: "staged",
      staged: {
        reason: "stage-error",
        phase: "revising",
        recoverable: true,
        availableActions: ["purge", "retry"],
      },
      recordingComplete: true,
    });
    store.writeCheckpoint(runId, {
      checkpoint: {
        runId,
        chapter: 12,
        stage: "writing",
        agent: "writer",
        attempt: 1,
        status: "completed",
        productKind: "chapter-draft",
        productRef: "checkpoints/writing-attempt-1.json",
        startedAt: 0,
      },
      productJson: { chapterTitle: "T", chapterText: "正文草稿" },
    });
    store.writeCheckpoint(runId, {
      checkpoint: {
        runId,
        chapter: 12,
        stage: "auditing",
        agent: "auditor",
        attempt: 1,
        status: "completed",
        productKind: "audit-report",
        productRef: "checkpoints/auditing-attempt-1.json",
        startedAt: 0,
      },
      productJson: { reportId: "a1" },
    });

    expect(() => buildResumeFromCheckpoints(store, runId, "revising")).toThrow(/checkpoint.*plan/i);
  });

  it("recovers revising retry audit report from run events when the checkpoint is missing", () => {
    const store = new InMemoryRunArchiveStore();
    const runId = "r4";
    seedRun(store, runId);
    store.finalizeRun({
      ...store.readMeta(runId),
      status: "staged",
      staged: {
        reason: "stage-error",
        phase: "revising",
        recoverable: true,
        availableActions: ["resume", "retry", "purge"],
      },
    });
    const report = auditReport([auditIssue()]);
    store.appendEvent(runId, { type: "audit-report", t: 10, report });

    const resume = buildResumeFromCheckpoints(store, runId, "revising");

    expect(resume.rehydrate.auditReport?.reportId).toBe("audit-1");
    expect(resume.rehydrate.auditReport?.issues.map((issue) => issue.id)).toEqual(["i1"]);
  });

  it("ignores an unused malformed reconciler checkpoint when retry will rederive it", () => {
    const store = new InMemoryRunArchiveStore();
    seedRun(store, "bad-reconciler");
    store.writeCheckpoint("bad-reconciler", {
      checkpoint: {
        runId: "bad-reconciler",
        chapter: 12,
        stage: "reconciling",
        agent: "reconciler",
        attempt: 2,
        status: "completed",
        productKind: "reconciler-proposal",
        productRef: "checkpoints/reconciling-attempt-2.json",
        startedAt: 0,
      },
      productJson: {
        proposalId: "malformed",
        // Deliberately missing generatedBy/diffView/rationale and carrying an
        // invalid emission. The retry path must not treat this as typed state.
        jsonDelta: {},
        codexEmission: { intents: [{ action: "update" }] },
      },
    });

    expect(() => buildResumeFromCheckpoints(store, "bad-reconciler", "auditing"))
      .not.toThrow();
  });

  it("recovers revising retry audit report from staged recovery revise input", () => {
    const store = new InMemoryRunArchiveStore();
    const runId = "r5";
    seedRun(store, runId);
    const issue = auditIssue("selected-1");
    store.finalizeRun({
      ...store.readMeta(runId),
      status: "staged",
      staged: {
        reason: "stage-error",
        phase: "revising",
        recoverable: true,
        availableActions: ["resume", "retry", "purge"],
        gateSurface: {
          kind: "revising-recovery",
          reviseInput: {
            mode: "auto",
            issues: [issue],
            chapterText: "正文草稿",
            chapterNumber: 12,
            chapterTitle: "T",
          },
        },
      },
    });

    const resume = buildResumeFromCheckpoints(store, runId, "revising");

    expect(resume.rehydrate.auditReport?.reportId).toBe("recovered-revising-audit:r5");
    expect(resume.rehydrate.auditReport?.issues).toEqual([issue]);
  });
});

describe("extractStagePartial", () => {
  it("concatenates text deltas for the failed stage", () => {
    const store = new InMemoryRunArchiveStore();
    store.beginRun({
      runId: "rp",
      chapter: 5,
      bookId: "b",
      startedAt: 0,
      status: "staged",
      staged: {
        reason: "stage-error",
        phase: "writing",
        recoverable: true,
        availableActions: ["resume", "retry", "purge"],
      },
      recordingComplete: true,
    });
    store.appendEvent("rp", {
      type: "stage-entered",
      t: 1,
      stage: "writing",
      agent: "writer",
    });
    store.appendEvent("rp", {
      type: "delta",
      t: 2,
      stage: "writing",
      agent: "writer",
      kind: "text",
      text: "第一段。",
    });
    store.appendEvent("rp", {
      type: "delta",
      t: 3,
      stage: "writing",
      agent: "writer",
      kind: "thinking",
      text: "(思考)",
    });
    store.appendEvent("rp", {
      type: "delta",
      t: 4,
      stage: "writing",
      agent: "writer",
      kind: "text",
      text: "第二段。",
    });
    store.appendEvent("rp", {
      type: "delta",
      t: 5,
      stage: "auditing",
      agent: "auditor",
      kind: "text",
      text: "无关",
    });

    expect(extractStagePartial(store, "rp", "writing")).toBe("第一段。第二段。");
  });

  it("only includes text deltas after the latest retry boundary", () => {
    const store = new InMemoryRunArchiveStore();
    store.beginRun({
      runId: "rp-boundary",
      chapter: 5,
      bookId: "b",
      startedAt: 0,
      status: "staged",
      staged: {
        reason: "stage-error",
        phase: "writing",
        recoverable: true,
        availableActions: ["resume", "retry", "purge"],
      },
      recordingComplete: true,
    });
    store.appendEvent("rp-boundary", {
      type: "delta",
      t: 1,
      stage: "writing",
      agent: "writer",
      kind: "text",
      text: "旧稿",
    });
    store.appendEvent("rp-boundary", {
      type: "stage-retry-started",
      t: 2,
      runId: "rp-boundary",
      stage: "writing",
      previousAttempt: 1,
      nextAttempt: 2,
    });
    store.appendEvent("rp-boundary", {
      type: "delta",
      t: 3,
      stage: "writing",
      agent: "writer",
      kind: "text",
      text: "新稿A",
    });
    store.appendEvent("rp-boundary", {
      type: "delta",
      t: 4,
      stage: "writing",
      agent: "writer",
      kind: "text",
      text: "新稿B",
    });

    expect(extractStagePartial(store, "rp-boundary", "writing")).toBe("新稿A新稿B");
  });
});
