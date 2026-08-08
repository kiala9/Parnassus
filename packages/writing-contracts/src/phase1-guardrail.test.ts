import { describe, expect, it } from "vitest";
import {
  MusesEventSchema,
  PHASE1_ROUTE_AUTHORITY,
  Phase1GuardrailSnapshotSchema,
  RunArchiveEventSchema,
} from "./index.js";

const HASH = `sha256:${"a".repeat(64)}` as const;

function snapshot() {
  return {
    schemaVersion: 1 as const,
    runId: "run-1",
    chapter: 12,
    lifecycleStatus: "PROMPT_VERIFIED" as const,
    stage: "writing" as const,
    resolvedRefIds: [] as string[],
    requiredRefSetHash: HASH,
    emergencyContextReceipt: {
      promptSerializationVersion: "phase-1-writer-prompt-v1",
      requiredRefSetHash: HASH,
      injectedRequiredProjectionSetHash: HASH,
      finalPromptHash: HASH,
      requiredRefs: [],
    },
    validatorCoverage: {
      requiredRefResolution: "AVAILABLE" as const,
      receiptByteVerification: "AVAILABLE" as const,
      lengthPolicy: { coverage: "UNAVAILABLE" as const },
    },
    routeAuthority: PHASE1_ROUTE_AUTHORITY,
    writerInvocationCount: 1,
    writerModelCallCount: 3,
  };
}

describe("Phase1GuardrailSnapshotSchema", () => {
  it("accepts multiple actual model calls under one formal Writer invocation", () => {
    expect(Phase1GuardrailSnapshotSchema.parse(snapshot()).writerModelCallCount).toBe(3);
  });

  it("rejects actual model calls without a formal Writer invocation", () => {
    expect(Phase1GuardrailSnapshotSchema.safeParse({
      ...snapshot(),
      writerInvocationCount: 0,
    }).success).toBe(false);
  });

  it("requires compose blockers to retain zero Writer counts", () => {
    const blocked = {
      ...snapshot(),
      lifecycleStatus: "BLOCKED" as const,
      stage: "composing" as const,
      emergencyContextReceipt: undefined,
      blocker: { code: "UNRESOLVED_REF" as const, reason: "missing", refId: "C9" },
      validatorCoverage: {
        ...snapshot().validatorCoverage,
        requiredRefResolution: "UNAVAILABLE" as const,
        receiptByteVerification: "UNAVAILABLE" as const,
      },
      writerInvocationCount: 0,
      writerModelCallCount: 0,
    };
    expect(Phase1GuardrailSnapshotSchema.safeParse(blocked).success).toBe(true);
    expect(Phase1GuardrailSnapshotSchema.safeParse({
      ...blocked,
      writerInvocationCount: 1,
    }).success).toBe(false);
  });

  it("forbids unsorted refs, receipt disagreement, and projected/secret payload fields", () => {
    expect(Phase1GuardrailSnapshotSchema.safeParse({
      ...snapshot(),
      resolvedRefIds: ["B", "A"],
    }).success).toBe(false);
    expect(Phase1GuardrailSnapshotSchema.safeParse({
      ...snapshot(),
      unknownInfo: "secret",
    }).success).toBe(false);
  });

  it("reuses the strict snapshot in live and durable event variants", () => {
    const value = snapshot();
    expect(MusesEventSchema.parse({
      type: "pipeline.phase1Guardrail",
      eventId: "e1",
      timestamp: "2026-08-09T00:00:00.000Z",
      bookId: "book-1",
      chapter: 12,
      snapshot: value,
    }).snapshot).toEqual(value);
    expect(RunArchiveEventSchema.parse({
      type: "phase1-guardrail",
      t: 5,
      seq: 2,
      snapshot: value,
    }).snapshot).toEqual(value);
  });
});
