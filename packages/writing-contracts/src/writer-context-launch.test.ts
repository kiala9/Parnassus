import { describe, expect, it } from "vitest";
import {
  WriterContextLaunchModeV0Schema,
  WriterContextLaunchTelemetryV0Schema,
} from "./writer-context-launch.js";
import { RunMetaSchema } from "./run-archive.js";

const HASH = `sha256:${"1".repeat(64)}`;

describe("writer context launch contracts", () => {
  it("defaults are a host concern and the contract rejects unknown modes", () => {
    expect(WriterContextLaunchModeV0Schema.parse("LEGACY")).toBe("LEGACY");
    expect(() => WriterContextLaunchModeV0Schema.parse("FORMAL")).toThrow();
  });

  it("binds launch mode in canonical RunMeta while preserving old archives", () => {
    const base = {
      runId: "run-1",
      chapter: 1,
      bookId: "book-1",
      startedAt: 1,
      status: "running",
      recordingComplete: true,
    } as const;
    expect(RunMetaSchema.parse(base).writerContextLaunchMode).toBeUndefined();
    expect(RunMetaSchema.parse({ ...base, writerContextLaunchMode: "FORMAL_CANARY" }).writerContextLaunchMode)
      .toBe("FORMAL_CANARY");
    expect(RunMetaSchema.safeParse({ ...base, writerContextLaunchMode: "FORMAL" }).success).toBe(false);
  });

  it("accepts one closed record shape per launch stage", () => {
    const common = {
      schemaVersion: "writer-context-launch-telemetry-v0",
      runId: "run-1",
      bookId: "book-1",
      chapter: 1,
      recordHash: HASH,
    } as const;

    expect(
      WriterContextLaunchTelemetryV0Schema.parse({
        ...common,
        stage: "LAUNCH",
        mode: "LEGACY",
        launchConfigHash: HASH,
      }).stage,
    ).toBe("LAUNCH");
    expect(
      WriterContextLaunchTelemetryV0Schema.parse({
        ...common,
        stage: "SHADOW_PLAN",
        mode: "SHADOW",
        parentLaunchRecordHash: HASH,
        frozenInputHash: HASH,
        candidateHash: null,
        compileHash: null,
        legacyCompileHash: null,
        legacyOutputHash: HASH,
        blocker: { code: "NO_STRICT_CANDIDATE", detail: "legacy only" },
      }).stage,
    ).toBe("SHADOW_PLAN");
    expect(
      WriterContextLaunchTelemetryV0Schema.parse({
        ...common,
        stage: "SHADOW_COMPILE",
        mode: "SHADOW",
        parentLaunchRecordHash: HASH,
        parentPlanRecordHash: HASH,
        legacyPromptHash: HASH,
        v2BundleHash: HASH,
        routePlanDiff: {
          unexplainedDivergenceCodes: [],
          postPlanConsistentWithSignals: true,
          legacyRequiredRefSetHash: HASH,
          v2RequiredRefSetHash: HASH,
          legacyBlocked: false,
          v2Blocked: false,
          legacyComparability: "COMPARED",
          v2Comparability: "COMPARED",
          legacyRouteFingerprint: HASH,
          v2RouteFingerprint: HASH,
          routeFingerprintCompared: true,
        },
        blockerCodes: [],
        authorityIsolation: {
          schemaVersion: "shadow-authority-isolation-v0",
          bookId: "book-1",
          runId: "run-1",
          chapter: 1,
          frozenInputHash: HASH,
          candidateHash: null,
          observedBoundaries: [
            "ARCHIVE:store",
            "CHAPTER_SPEC_ACCEPTANCE:spec",
            "READY_MANIFEST:manifest",
            "RUN_STATE:state",
          ],
          chapterSpecAcceptance: "NO_WRITE_OBSERVED",
          readyManifestWrite: "NO_WRITE_OBSERVED",
          archiveWrite: "NO_WRITE_OBSERVED",
          // No AUTHORITY_MINT evidence, so the only honest value is UNOBSERVED.
          authorityMint: "UNOBSERVED",
          runStateMutation: "WRITE_OBSERVED",
        },
      }).stage,
    ).toBe("SHADOW_COMPILE");
    expect(
      WriterContextLaunchTelemetryV0Schema.parse({
        ...common,
        stage: "CANARY_PREFLIGHT",
        mode: "FORMAL_CANARY",
        frozenInputHash: HASH,
        universe: "EMPTY",
        eligible: true,
        planningCatalogHash: HASH,
        validationSupportHash: HASH,
        blocker: null,
      }).stage,
    ).toBe("CANARY_PREFLIGHT");
  });

  it("refuses to express isolation as a self-declared boolean", () => {
    const shadowCompile = (isolation: Record<string, unknown>) => ({
      schemaVersion: "writer-context-launch-telemetry-v0",
      runId: "run-1",
      bookId: "book-1",
      chapter: 1,
      recordHash: HASH,
      stage: "SHADOW_COMPILE",
      mode: "SHADOW",
      parentLaunchRecordHash: HASH,
      parentPlanRecordHash: HASH,
      legacyPromptHash: HASH,
      v2BundleHash: null,
      routePlanDiff: {
        unexplainedDivergenceCodes: [],
        postPlanConsistentWithSignals: true,
        legacyRequiredRefSetHash: HASH,
        v2RequiredRefSetHash: null,
        legacyBlocked: false,
        v2Blocked: false,
        legacyComparability: "COMPARED",
        v2Comparability: "UNAVAILABLE",
        legacyRouteFingerprint: null,
        v2RouteFingerprint: null,
        routeFingerprintCompared: false,
      },
      blockerCodes: ["SHADOW_V2_FROZEN_INPUT_REQUIRES_ACCEPTED_CHAPTER_SPEC"],
      authorityIsolation: {
        schemaVersion: "shadow-authority-isolation-v0",
        bookId: "book-1",
        runId: "run-1",
        chapter: 1,
        frozenInputHash: HASH,
        candidateHash: null,
        observedBoundaries: [],
        chapterSpecAcceptance: "UNOBSERVED",
        readyManifestWrite: "UNOBSERVED",
        archiveWrite: "UNOBSERVED",
        authorityMint: "UNOBSERVED",
        runStateMutation: "UNOBSERVED",
        ...isolation,
      },
    });

    // An unmeasured boundary is representable; it is the gate's job to reject it.
    expect(WriterContextLaunchTelemetryV0Schema.safeParse(shadowCompile({})).success).toBe(true);
    // The pre-rework shape — "no write happened, trust me" — no longer parses.
    expect(
      WriterContextLaunchTelemetryV0Schema.safeParse(shadowCompile({ archiveWrite: false })).success,
    ).toBe(false);
    expect(
      WriterContextLaunchTelemetryV0Schema.safeParse(shadowCompile({ archiveWritten: false })).success,
    ).toBe(false);

    // Nor does the self-declared shape that replaced it: a boundary evidence
    // string that names no real boundary is not evidence.
    expect(
      WriterContextLaunchTelemetryV0Schema.safeParse(shadowCompile({
        observedBoundaries: ["FAKE:any"],
        archiveWrite: "NO_WRITE_OBSERVED",
      })).success,
    ).toBe(false);
    // A measurement with no seam behind it, and a seam with no measurement,
    // are both rejected: the two have to agree boundary by boundary.
    expect(
      WriterContextLaunchTelemetryV0Schema.safeParse(shadowCompile({
        observedBoundaries: ["ARCHIVE:store"],
        readyManifestWrite: "NO_WRITE_OBSERVED",
        archiveWrite: "NO_WRITE_OBSERVED",
      })).success,
    ).toBe(false);
    expect(
      WriterContextLaunchTelemetryV0Schema.safeParse(shadowCompile({
        observedBoundaries: ["ARCHIVE:store"],
      })).success,
    ).toBe(false);
    expect(
      WriterContextLaunchTelemetryV0Schema.safeParse(shadowCompile({
        observedBoundaries: ["ARCHIVE:store"],
        archiveWrite: "NO_WRITE_OBSERVED",
      })).success,
    ).toBe(true);
    expect(
      WriterContextLaunchTelemetryV0Schema.safeParse(shadowCompile({
        observedBoundaries: ["ARCHIVE:   "],
        archiveWrite: "NO_WRITE_OBSERVED",
      })).success,
    ).toBe(false);
  });

  it("rejects extra authority fields and contradictory eligibility", () => {
    const base = {
      schemaVersion: "writer-context-launch-telemetry-v0",
      runId: "run-1",
      bookId: "book-1",
      chapter: 1,
      recordHash: HASH,
      stage: "CANARY_PREFLIGHT",
      mode: "FORMAL_CANARY",
      frozenInputHash: HASH,
      universe: "INELIGIBLE",
      eligible: false,
      planningCatalogHash: null,
      validationSupportHash: null,
      blocker: { code: "UNSUPPORTED_UNIVERSE", detail: "closed canary" },
    } as const;

    expect(WriterContextLaunchTelemetryV0Schema.safeParse(base).success).toBe(true);
    expect(
      WriterContextLaunchTelemetryV0Schema.safeParse({
        ...base,
        eligible: true,
      }).success,
    ).toBe(false);
    expect(
      WriterContextLaunchTelemetryV0Schema.safeParse({
        ...base,
        acceptedChapterSpecHash: HASH,
      }).success,
    ).toBe(false);
  });
});
