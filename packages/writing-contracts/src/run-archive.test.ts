import { describe, it, expect } from "vitest";
import { RunArchiveEventSchema, RunMetaSchema, RunStageCheckpointSchema, GateSurfaceSchema } from "./run-archive.js";

describe("RunArchiveEvent", () => {
  it("parses each event variant by discriminator", () => {
    const variants = [
      { type: "run-started", t: 0, runId: "r1", chapter: 12, bookId: "b1" },
      { type: "stage-entered", t: 100, stage: "planning", agent: "planner" },
      { type: "delta", t: 110, stage: "planning", agent: "planner", kind: "thinking", text: "想…" },
      { type: "delta", t: 220, stage: "writing", agent: "writer", kind: "text", text: "夜色…" },
      { type: "stage-exited", t: 500, stage: "writing", model: "m", tokens: { prompt: 1, completion: 2 }, cost: 0.01 },
      { type: "run-ended", t: 900, terminated: "completed", totals: { tokens: { prompt: 3, completion: 4 }, cost: 0.02, durationMs: 900 } },
    ];
    for (const v of variants) expect(RunArchiveEventSchema.parse(v).type).toBe(v.type);
  });

  it("preserves optional seq on archived event variants while accepting old events without seq", () => {
    const withSeq = RunArchiveEventSchema.parse({
      type: "run-started",
      t: 0,
      runId: "r1",
      chapter: 12,
      bookId: "b1",
      seq: 7,
    });
    expect((withSeq as { seq?: number }).seq).toBe(7);

    const withoutSeq = RunArchiveEventSchema.parse({
      type: "stage-entered",
      t: 100,
      stage: "writing",
      agent: "writer",
    });
    expect((withoutSeq as { seq?: number }).seq).toBeUndefined();

    const runEnded = RunArchiveEventSchema.parse({
      type: "run-ended",
      t: 200,
      terminated: "completed",
      totals: {
        tokens: { prompt: 1, completion: 2 },
        cost: 0.01,
        durationMs: 200,
      },
      seq: 8,
    });
    expect((runEnded as { seq?: number }).seq).toBe(8);

    const draftAttempt = RunArchiveEventSchema.parse({
      type: "draft-attempt",
      t: 300,
      runId: "r1",
      chapter: 12,
      attemptId: "attempt-1",
      agent: "writer",
      stage: "writing",
      status: "working",
    });
    expect((draftAttempt as { seq?: number }).seq).toBeUndefined();

    const editOp = RunArchiveEventSchema.parse({
      type: "edit-op",
      t: 400,
      runId: "r1",
      stage: "revising",
      agent: "reviser",
      attemptId: "attempt-1",
      attempt: 1,
      opId: "op-1",
      state: "proposed",
      tool: "replace_range",
      summary: "replace wording",
    });
    expect((editOp as { seq?: number }).seq).toBeUndefined();
  });

  it("preserves audited draft attempt id on audit-report events while accepting legacy reports", () => {
    const report = {
      reportId: "audit-1",
      generatedAt: "2026-06-10T00:00:00Z",
      chapter: 12,
      passed: true,
      issues: [],
      summary: "ok",
      generatedBy: {
        agent: { name: "auditor", version: "0.0.1" },
        promptRef: { agent: "auditor", version: "0.0.1", language: "zh", domain: "webnovel" },
        model: "mock-model",
        provider: "mock",
      },
    };
    const withAttemptId = RunArchiveEventSchema.parse({
      type: "audit-report",
      t: 500,
      attemptId: "attempt-reviser-1",
      report,
    });
    expect((withAttemptId as { attemptId?: string }).attemptId).toBe("attempt-reviser-1");

    const legacy = RunArchiveEventSchema.parse({
      type: "audit-report",
      t: 501,
      report,
    });
    expect((legacy as { attemptId?: string }).attemptId).toBeUndefined();
  });

  it("rejects an unknown event type", () => {
    expect(() => RunArchiveEventSchema.parse({ type: "bogus", t: 0 })).toThrow();
  });

  it("parses RunMeta", () => {
    const meta = RunMetaSchema.parse({
      runId: "r1",
      chapter: 12,
      bookId: "b1",
      startedAt: 1000,
      status: "running",
      recordingComplete: true,
    });
    expect(meta.status).toBe("running");
  });

  it("keeps an optional chapter tag in RunMeta", () => {
    const meta = RunMetaSchema.parse({
      runId: "r-tagged",
      chapter: 12,
      bookId: "b1",
      tag: "opening",
      startedAt: 1000,
      status: "staged",
      staged: {
        reason: "stage-error",
        phase: "writing",
        recoverable: true,
        availableActions: ["retry", "purge"],
      },
      recordingComplete: true,
    });
    expect((meta as { tag?: string }).tag).toBe("opening");

    const untagged = RunMetaSchema.parse({
      runId: "r-untagged",
      chapter: 12,
      bookId: "b1",
      startedAt: 1000,
      status: "running",
      recordingComplete: true,
    });
    expect((untagged as { tag?: string }).tag).toBeUndefined();
  });

  it("keeps an optional model override in RunMeta", () => {
    const meta = RunMetaSchema.parse({
      runId: "r-model-override",
      chapter: 12,
      bookId: "b1",
      tag: "opening",
      modelOverride: "opencode-go::deepseek-v4-flash",
      startedAt: 1000,
      status: "running",
      recordingComplete: true,
    });

    expect((meta as { modelOverride?: string }).modelOverride).toBe("opencode-go::deepseek-v4-flash");
  });

  it("parses staged and purged run metadata", () => {
    const staged = RunMetaSchema.parse({
      runId: "r-stage",
      chapter: 12,
      bookId: "b1",
      startedAt: 1000,
      endedAt: 2000,
      status: "staged",
      staged: {
        reason: "stage-error",
        phase: "auditing",
        message: "auditor JSON failed",
        recoverable: true,
        availableActions: ["purge"],
      },
      recordingComplete: true,
    });
    expect(staged.status).toBe("staged");
    expect(staged.staged?.availableActions).toEqual(["purge"]);

    const purged = RunMetaSchema.parse({
      runId: "r-purged",
      chapter: 12,
      bookId: "b1",
      startedAt: 1000,
      endedAt: 2100,
      status: "purged",
      recordingComplete: true,
    });
    expect(purged.status).toBe("purged");
  });

  it("parses recovery archive events", () => {
    const staged = RunArchiveEventSchema.parse({
      type: "run-staged",
      t: 25,
      runId: "r1",
      reason: "contract-violation",
      phase: "writing",
      message: "WriterAgent: chapterText below softMin",
      recoverable: true,
      availableActions: ["purge"],
      gateSurface: { pending: { kind: "continuity" }, source: "serial-gate" },
      at: 1782993814559,
    });
    expect(staged.type).toBe("run-staged");
    expect(staged.gateSurface).toEqual({ pending: { kind: "continuity" }, source: "serial-gate" });
    expect(staged.type === "run-staged" && staged.at).toBe(1782993814559);

    expect(RunArchiveEventSchema.parse({
      type: "run-purged",
      t: 30,
      runId: "r1",
      chapter: 12,
      purgedRefs: 0,
    }).type).toBe("run-purged");

    expect(RunArchiveEventSchema.parse({
      type: "run-ended",
      t: 31,
      terminated: "staged",
      totals: { tokens: { prompt: 1, completion: 2 }, cost: 0.01, durationMs: 31 },
    }).terminated).toBe("staged");
  });

  it("parses a stage checkpoint", () => {
    const cp = RunStageCheckpointSchema.parse({
      runId: "r1",
      chapter: 12,
      stage: "writing",
      agent: "writer",
      attempt: 1,
      status: "completed",
      productKind: "chapter-draft",
      productRef: "checkpoints/writing-attempt-1.json",
      startedAt: 1000,
      endedAt: 2000,
    });
    expect(cp.productKind).toBe("chapter-draft");
    expect(cp.attempt).toBe(1);
  });

  it("parses a continuity patch guard checkpoint", () => {
    const cp = RunStageCheckpointSchema.parse({
      runId: "r-guard",
      chapter: 12,
      stage: "revising",
      agent: "reviser",
      attempt: 1,
      status: "completed",
      productKind: "continuity-patch-guard",
      productRef: "checkpoints/revising-continuity-patch-guard-attempt-1.json",
      startedAt: 1000,
      endedAt: 2000,
    });

    expect(cp.productKind).toBe("continuity-patch-guard");
  });

  it("rejects a non-positive checkpoint attempt", () => {
    expect(() =>
      RunStageCheckpointSchema.parse({
        runId: "r1",
        chapter: 12,
        stage: "writing",
        agent: "writer",
        attempt: 0,
        status: "completed",
        productKind: "chapter-draft",
        productRef: "checkpoints/writing-attempt-0.json",
        startedAt: 1000,
      }),
    ).toThrow();
  });

  it("parses a checkpoint-written archive event", () => {
    expect(
      RunArchiveEventSchema.parse({
        type: "checkpoint-written",
        t: 40,
        runId: "r1",
        stage: "auditing",
        attempt: 1,
        productKind: "audit-report",
        productRef: "checkpoints/auditing-attempt-1.json",
        status: "completed",
      }).type,
    ).toBe("checkpoint-written");
  });

  it("parses a stage-retry-started event", () => {
    expect(
      RunArchiveEventSchema.parse({
        type: "stage-retry-started",
        t: 50,
        runId: "r1",
        stage: "auditing",
        previousAttempt: 1,
        nextAttempt: 2,
      }).type,
    ).toBe("stage-retry-started");
  });

  it("parses a stage-resume-started event", () => {
    expect(
      RunArchiveEventSchema.parse({
        type: "stage-resume-started",
        t: 60,
        runId: "r1",
        stage: "writing",
        attempt: 2,
        degraded: true,
      }).type,
    ).toBe("stage-resume-started");
  });

  it("parses a stage-released event", () => {
    expect(
      RunArchiveEventSchema.parse({
        type: "stage-released",
        t: 70,
        runId: "r1",
        stage: "writing",
        attempt: 1,
        reason: "writer below softMin",
        productRef: "checkpoints/writing-attempt-1.json",
      }).type,
    ).toBe("stage-released");
  });

  it("parses edit-op and draft-attempt archive events", () => {
    const edit = RunArchiveEventSchema.parse({
      type: "edit-op",
      t: 80,
      runId: "r1",
      stage: "revising",
      agent: "reviser",
      attemptId: "attempt-000002",
      attempt: 2,
      opId: "op-1",
      seq: 0,
      state: "applied",
      tool: "replace_range",
      issueIds: ["issue-1"],
      summary: "补一处行动过渡",
      range: {
        baselineRevision: "sha256:before",
        charStart: 10,
        charEnd: 20,
        lineStart: 3,
        lineEnd: 4,
      },
      oldSnippet: "她已经在门后。",
      newSnippet: "她绕过门槛，才在门后蹲下。",
      stats: { added: 8, removed: 2 },
    });
    expect(edit.type).toBe("edit-op");
    expect(edit.attemptId).toBe("attempt-000002");

    const attempt = RunArchiveEventSchema.parse({
      type: "draft-attempt",
      t: 81,
      runId: "r1",
      chapter: 12,
      attemptId: "attempt-000002",
      seq: 1,
      parentAttemptId: "attempt-000001",
      revision: "sha256:after",
      parentRevision: "sha256:before",
      agent: "reviser",
      stage: "revising",
      status: "committed",
      issueIds: ["issue-1"],
    });
    expect(attempt.type).toBe("draft-attempt");
    expect(attempt.status).toBe("committed");
  });

  it("rejects edit-op-delta archive events", () => {
    expect(() =>
      RunArchiveEventSchema.parse({
        type: "edit-op-delta",
        t: 82,
        runId: "r1",
        opId: "op-1",
        field: "newSnippet",
        delta: "她绕过门槛",
      }),
    ).toThrow();
  });

  it("enforces draft-attempt status-specific anchors", () => {
    const base = {
      type: "draft-attempt",
      t: 83,
      runId: "r1",
      chapter: 12,
      attemptId: "attempt-000003",
      seq: 2,
      issueIds: [],
    } as const;

    expect(
      RunArchiveEventSchema.parse({
        ...base,
        agent: "writer",
        stage: "writing",
        status: "working",
      }).type,
    ).toBe("draft-attempt");

    expect(() =>
      RunArchiveEventSchema.parse({
        ...base,
        agent: "reviser",
        stage: "revising",
        status: "working",
      }),
    ).toThrow();

    expect(() =>
      RunArchiveEventSchema.parse({
        ...base,
        agent: "reviser",
        stage: "revising",
        status: "committed",
        parentRevision: "sha256:before",
      }),
    ).toThrow();

    expect(() =>
      RunArchiveEventSchema.parse({
        ...base,
        agent: "reviser",
        stage: "revising",
        status: "committed",
        revision: "sha256:after",
      }),
    ).toThrow();

    expect(() =>
      RunArchiveEventSchema.parse({
        ...base,
        agent: "reviser",
        stage: "revising",
        status: "failed",
        parentRevision: "sha256:before",
      }),
    ).toThrow();

    expect(
      RunArchiveEventSchema.parse({
        ...base,
        agent: "reviser",
        stage: "revising",
        status: "failed",
        parentRevision: "sha256:before",
        reason: "stale_head",
      }).type,
    ).toBe("draft-attempt");
  });

  it("parses attempt-backed checkpoint product kinds", () => {
    const snapshot = RunStageCheckpointSchema.parse({
      runId: "r1",
      chapter: 12,
      stage: "writing",
      agent: "writer",
      attempt: 1,
      status: "completed",
      productKind: "draft-snapshot",
      productRef: "checkpoints/writing-draft-snapshot-attempt-1.json",
      startedAt: 1000,
      endedAt: 2000,
    });
    expect(snapshot.productKind).toBe("draft-snapshot");

    const revisionAttempt = RunStageCheckpointSchema.parse({
      runId: "r1",
      chapter: 12,
      stage: "revising",
      agent: "reviser",
      attempt: 2,
      status: "failed",
      productKind: "revision-attempt",
      productRef: "checkpoints/revising-revision-attempt-2.json",
      startedAt: 2000,
      endedAt: 2600,
      errorMessage: "stale_head",
    });
    expect(revisionAttempt.productKind).toBe("revision-attempt");
  });
});

describe("GateSurfaceSchema (SP-D Task 5)", () => {
  it("parses a revise-gate surface (reviseIssues array, no kind)", () => {
    const surface = {
      runId: "r1",
      chapter: 5,
      auditReport: { moduleResults: [], totalIssues: 0, passed: true, overallScore: 90, severityCounts: { block: 0, warn: 0, info: 0 } },
      reviseIssues: [],
      suggestedReviseMode: "instruct",
      storyConflictWarnings: [],
      riskBrief: { riskLevel: "low", reasons: [] },
      continuitySettled: true,
      continuityAuditDue: false,
    };
    const parsed = GateSurfaceSchema.safeParse(surface);
    expect(parsed.success).toBe(true);
  });

  it("parses a coexisting-gates surface (kind: coexisting-gates)", () => {
    const surface = {
      kind: "coexisting-gates",
      reviseGate: {
        runId: "r1",
        chapter: 5,
        reviseIssues: [],
        continuitySettled: true,
      },
      continuityGate: {
        runId: "r1",
        chapter: 5,
        phase: "awaiting_decisions",
        pending: { kind: "continuity" },
      },
      continuitySettled: false,
    };
    const parsed = GateSurfaceSchema.safeParse(surface);
    expect(parsed.success).toBe(true);
  });

  it("parses a revising-recovery surface (kind: revising-recovery)", () => {
    const surface = {
      kind: "revising-recovery",
      reviseInput: {
        mode: "instruct",
        chapterNumber: 5,
        chapterTitle: "Ch5",
        chapterText: "draft text",
        instruction: "fix it",
      },
    };
    const parsed = GateSurfaceSchema.safeParse(surface);
    expect(parsed.success).toBe(true);
  });

  it("parses a continuity-gate surface (pending + source, no kind)", () => {
    const surface = {
      runId: "r1",
      chapter: 5,
      phase: "awaiting_continuity_acceptance",
      source: "serial-gate",
      requiresSecondConfirmation: false,
      pending: { kind: "continuity" },
      delegatedContinuityIssueIds: [],
    };
    const parsed = GateSurfaceSchema.safeParse(surface);
    expect(parsed.success).toBe(true);
  });

  it("rejects a continuity-gate surface without source (source is required)", () => {
    const surface = {
      runId: "r1",
      chapter: 5,
      pending: { kind: "continuity" },
    };
    expect(GateSurfaceSchema.safeParse(surface).success).toBe(false);
  });

  it("rejects an object with unknown kind discriminator even if it has pending or reviseIssues", () => {
    // This is the momo [Important2] case: {kind: 'unknown', pending: {}} must NOT
    // be accepted as a continuity-gate variant.
    expect(GateSurfaceSchema.safeParse({ kind: "unknown-kind", pending: {} }).success).toBe(false);
    expect(GateSurfaceSchema.safeParse({ kind: "unknown-kind", reviseIssues: [] }).success).toBe(false);
    expect(GateSurfaceSchema.safeParse({ kind: "unknown-kind", foo: "bar" }).success).toBe(false);
  });

  it("rejects a non-object surface", () => {
    expect(GateSurfaceSchema.safeParse("not-an-object").success).toBe(false);
    expect(GateSurfaceSchema.safeParse(42).success).toBe(false);
    expect(GateSurfaceSchema.safeParse(null).success).toBe(false);
    expect(GateSurfaceSchema.safeParse(undefined).success).toBe(false);
  });

  it("RunStagedInfoSchema parses with a formalized gateSurface", () => {
    const meta = RunMetaSchema.parse({
      runId: "r1",
      chapter: 5,
      bookId: "b1",
      startedAt: 1,
      status: "staged",
      recordingComplete: true,
      staged: {
        reason: "user-cancelled",
        phase: "awaiting_decisions",
        recoverable: true,
        availableActions: ["resume", "release"],
        gateSurface: {
          runId: "r1",
          chapter: 5,
          reviseIssues: [],
          continuitySettled: true,
        },
      },
    });
    expect(meta.staged?.gateSurface).toBeDefined();
  });

  it("RunStagedInfoSchema parses when gateSurface is absent (optional)", () => {
    const meta = RunMetaSchema.parse({
      runId: "r1",
      chapter: 5,
      bookId: "b1",
      startedAt: 1,
      status: "staged",
      recordingComplete: true,
      staged: {
        reason: "user-cancelled",
        phase: "writing",
        recoverable: true,
        availableActions: ["resume"],
      },
    });
    expect(meta.staged?.gateSurface).toBeUndefined();
  });

  it("RunStagedInfoSchema parses optional materialized partial fields", () => {
    const meta = RunMetaSchema.parse({
      runId: "r1",
      chapter: 5,
      bookId: "b1",
      startedAt: 1,
      status: "staged",
      recordingComplete: true,
      staged: {
        reason: "user-cancelled",
        phase: "writing",
        recoverable: true,
        availableActions: ["resume"],
        partialAttemptId: "attempt-000001",
        partialHash: "sha256:1234567890abcdef",
      },
    });
    expect(meta.staged?.partialAttemptId).toBe("attempt-000001");
    expect(meta.staged?.partialHash).toBe("sha256:1234567890abcdef");
  });

  it("run-staged event parses with a formalized gateSurface", () => {
    const event = RunArchiveEventSchema.parse({
      type: "run-staged",
      t: 100,
      runId: "r1",
      reason: "user-cancelled",
      phase: "awaiting_decisions",
      recoverable: true,
      availableActions: ["resume", "release"],
      gateSurface: {
        kind: "coexisting-gates",
        reviseGate: { reviseIssues: [] },
        continuityGate: { pending: {} },
        continuitySettled: false,
      },
    });
    expect(event.type).toBe("run-staged");
    expect(event.gateSurface).toBeDefined();
  });
});
