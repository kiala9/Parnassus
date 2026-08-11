import { describe, expect, it } from "vitest";
import type {
  WriterContextLaunchTelemetryV0,
  WriterContextShadowAuthorityIsolationV0,
  WriterContextShadowCompileTelemetryV0,
  WriterContextShadowRoutePlanDiffV0,
} from "@muses/writing-contracts";
import { sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import { evaluateShadowGateV0 } from "./shadow-gate-v0.js";

const HASH = `sha256:${"a".repeat(64)}` as const;
const HASH_B = `sha256:${"b".repeat(64)}` as const;

function withHash<T extends Omit<WriterContextLaunchTelemetryV0, "recordHash">>(
  payload: T,
): WriterContextLaunchTelemetryV0 {
  return {
    ...payload,
    recordHash: sha256CanonicalJson(payload as unknown as JsonValue),
  } as WriterContextLaunchTelemetryV0;
}

function isolation(
  overrides: Partial<WriterContextShadowAuthorityIsolationV0> = {},
): WriterContextShadowAuthorityIsolationV0 {
  return {
    schemaVersion: "shadow-authority-isolation-v0",
    bookId: "book-1",
    runId: "run-1",
    chapter: 1,
    frozenInputHash: HASH,
    candidateHash: null,
    observedBoundaries: [
      "ARCHIVE:test-store",
      "AUTHORITY_MINT:test-cas",
      "CHAPTER_SPEC_ACCEPTANCE:test-spec",
      "READY_MANIFEST:test-manifest",
      "RUN_STATE:test-state",
    ],
    chapterSpecAcceptance: "NO_WRITE_OBSERVED",
    readyManifestWrite: "NO_WRITE_OBSERVED",
    archiveWrite: "NO_WRITE_OBSERVED",
    authorityMint: "NO_WRITE_OBSERVED",
    runStateMutation: "NO_WRITE_OBSERVED",
    ...overrides,
  };
}

function routeDiff(
  overrides: Partial<WriterContextShadowRoutePlanDiffV0> = {},
): WriterContextShadowRoutePlanDiffV0 {
  return {
    unexplainedDivergenceCodes: [],
    postPlanConsistentWithSignals: true,
    legacyRequiredRefSetHash: HASH,
    v2RequiredRefSetHash: HASH,
    legacyBlocked: false,
    v2Blocked: false,
    legacyComparability: "COMPARED",
    v2Comparability: "COMPARED",
    legacyRouteFingerprint: null,
    v2RouteFingerprint: HASH,
    routeFingerprintCompared: false,
    ...overrides,
  };
}

function launch(mode: "SHADOW" | "LEGACY" = "SHADOW", bookId = "book-1") {
  return withHash({
    schemaVersion: "writer-context-launch-telemetry-v0",
    runId: "run-1",
    bookId,
    chapter: 1,
    stage: "LAUNCH",
    mode,
    launchConfigHash: HASH,
  });
}

function shadowPlan(
  overrides: {
    readonly blocker?: { code: string; detail: string } | null;
    readonly bookId?: string;
    readonly compileHash?: string | null;
    readonly candidateHash?: string | null;
    readonly frozenInputHash?: string;
  } = {},
) {
  return withHash({
    schemaVersion: "writer-context-launch-telemetry-v0",
    runId: "run-1",
    bookId: overrides.bookId ?? "book-1",
    chapter: 1,
    stage: "SHADOW_PLAN",
    mode: "SHADOW",
    frozenInputHash: overrides.frozenInputHash ?? HASH,
    candidateHash: overrides.candidateHash === undefined ? null : overrides.candidateHash,
    compileHash: overrides.compileHash === undefined ? HASH : overrides.compileHash,
    legacyOutputHash: HASH,
    blocker: overrides.blocker === undefined ? null : overrides.blocker,
  });
}

function shadowCompile(
  overrides: Partial<Omit<WriterContextShadowCompileTelemetryV0, "recordHash" | "stage" | "mode" | "schemaVersion">> = {},
): WriterContextLaunchTelemetryV0 {
  return withHash({
    schemaVersion: "writer-context-launch-telemetry-v0",
    runId: "run-1",
    bookId: "book-1",
    chapter: 1,
    stage: "SHADOW_COMPILE",
    mode: "SHADOW",
    legacyPromptHash: HASH,
    v2BundleHash: HASH,
    routePlanDiff: routeDiff(),
    blockerCodes: [],
    authorityIsolation: isolation(),
    ...overrides,
  });
}

describe("evaluateShadowGateV0", () => {
  it("passes when dual-run telemetry is complete and aligned", () => {
    const result = evaluateShadowGateV0([launch(), shadowPlan(), shadowCompile()]);
    expect(result.failures).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("reports what it actually compared, so a pass cannot overstate coverage", () => {
    const compared = evaluateShadowGateV0([launch(), shadowPlan(), shadowCompile()]);
    expect(compared.coverage).toEqual({
      comparableDualRuns: 1,
      v2UnavailableRuns: 0,
      legacyUnavailableRuns: 0,
      routeFingerprintComparedRuns: 0,
      totalDualRuns: 1,
    });

    const withRouteComparison = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({
        routePlanDiff: routeDiff({
          legacyRouteFingerprint: HASH,
          routeFingerprintCompared: true,
        }),
      }),
    ]);
    expect(withRouteComparison.ok).toBe(true);
    expect(withRouteComparison.coverage.routeFingerprintComparedRuns).toBe(1);
  });

  it("fails closed when SHADOW_COMPILE is missing", () => {
    const result = evaluateShadowGateV0([launch(), shadowPlan()]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => f.includes("SHADOW_COMPILE"))).toBe(true);
  });

  it("fails when v2 is blocked while legacy is not", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan({ compileHash: null }),
      shadowCompile({
        v2BundleHash: null,
        routePlanDiff: routeDiff({ v2Blocked: true, v2RouteFingerprint: null }),
        blockerCodes: ["UNSUPPORTED_CANON_CONSTRAINT"],
      }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => /v2.*blocked/i.test(f))).toBe(true);
  });

  it("passes when both legacy and v2 are blocked with sourced codes", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan({ compileHash: null }),
      shadowCompile({
        v2BundleHash: null,
        routePlanDiff: routeDiff({
          legacyBlocked: true,
          v2Blocked: true,
          v2RouteFingerprint: null,
        }),
        blockerCodes: ["UNRESOLVED_REF"],
      }),
    ]);
    expect(result.failures).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("fails when a side produced no comparable result at all", () => {
    const v2Missing = evaluateShadowGateV0([
      launch(),
      shadowPlan({ compileHash: null }),
      shadowCompile({
        v2BundleHash: null,
        routePlanDiff: routeDiff({
          v2Comparability: "UNAVAILABLE",
          v2Blocked: true,
          v2RequiredRefSetHash: null,
          v2RouteFingerprint: null,
        }),
        blockerCodes: ["SHADOW_V2_FROZEN_INPUT_REQUIRES_ACCEPTED_CHAPTER_SPEC"],
      }),
    ]);
    expect(v2Missing.ok).toBe(false);
    expect(v2Missing.failures.some((f) => /v2 produced no comparable result/i.test(f))).toBe(true);
    expect(v2Missing.coverage).toEqual({
      comparableDualRuns: 0,
      v2UnavailableRuns: 1,
      legacyUnavailableRuns: 0,
      routeFingerprintComparedRuns: 0,
      totalDualRuns: 1,
    });

    const legacyMissing = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({
        legacyPromptHash: null,
        routePlanDiff: routeDiff({
          legacyComparability: "UNAVAILABLE",
          legacyBlocked: true,
          legacyRequiredRefSetHash: null,
        }),
        blockerCodes: ["LEGACY_COMPILE_INPUT_UNAVAILABLE"],
      }),
    ]);
    expect(legacyMissing.ok).toBe(false);
    expect(legacyMissing.failures.some((f) => /legacy produced no comparable result/i.test(f))).toBe(true);
    expect(legacyMissing.coverage.legacyUnavailableRuns).toBe(1);
  });

  it("fails when a route fingerprint comparison is claimed without both fingerprints", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({
        routePlanDiff: routeDiff({ routeFingerprintCompared: true }),
      }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => /route fingerprint comparison/i.test(f))).toBe(true);
  });

  it("fails when required-ref sets diverge", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({ routePlanDiff: routeDiff({ v2RequiredRefSetHash: HASH_B }) }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => /required-ref/i.test(f))).toBe(true);
  });

  it("fails when postPlanRoutePlan is inconsistent with typed signals", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({ routePlanDiff: routeDiff({ postPlanConsistentWithSignals: false }) }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => /postPlan/i.test(f))).toBe(true);
  });

  it("requires authorityIsolation evidence bound to SHADOW_PLAN identity (preferred)", () => {
    const { authorityIsolation: _omit, ...withoutIsolation } = shadowCompile() as WriterContextShadowCompileTelemetryV0 & {
      authorityIsolation: WriterContextShadowAuthorityIsolationV0;
    };
    const missing = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      withoutIsolation as WriterContextLaunchTelemetryV0,
    ]);
    expect(missing.ok).toBe(false);
    expect(missing.failures.some((f) => /authorityIsolation/i.test(f))).toBe(true);

    const unbound = evaluateShadowGateV0([
      launch(),
      shadowPlan({ frozenInputHash: HASH }),
      shadowCompile({
        authorityIsolation: isolation({ frozenInputHash: HASH_B }),
      }),
    ]);
    expect(unbound.ok).toBe(false);
    expect(unbound.failures.some((f) => /frozenInputHash unbound/i.test(f))).toBe(true);
  });

  it("fails on an unmeasured isolation boundary exactly as hard as on a write", () => {
    const unmeasured = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({ authorityIsolation: isolation({ archiveWrite: "UNOBSERVED" }) }),
    ]);
    expect(unmeasured.ok).toBe(false);
    expect(unmeasured.failures.some((f) => /archiveWrite was never instrumented/i.test(f))).toBe(true);

    const observedWrite = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({ authorityIsolation: isolation({ authorityMint: "WRITE_OBSERVED" }) }),
    ]);
    expect(observedWrite.ok).toBe(false);
    expect(observedWrite.failures.some((f) => /authorityMint observed a forbidden write/i.test(f))).toBe(true);

    const noEvidenceIds = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({ authorityIsolation: isolation({ observedBoundaries: [] }) }),
    ]);
    expect(noEvidenceIds.ok).toBe(false);
    expect(noEvidenceIds.failures.some((f) => /no instrumented boundary/i.test(f))).toBe(true);
  });

  it("does not fail merely because SHADOW_PLAN carries a non-authority blocker", () => {
    // Preferred isolation: SHADOW_AUTHORITY_DISABLED_V0 is no longer a gate poison pill.
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan({ blocker: { code: "NO_STRICT_CANDIDATE", detail: "legacy only" } }),
      shadowCompile(),
    ]);
    expect(result.failures).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("fails on unexplained routing divergence", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({
        routePlanDiff: routeDiff({ unexplainedDivergenceCodes: ["ROUTE_OWNER_DRIFT"] }),
      }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => /routing divergence/i.test(f))).toBe(true);
  });

  it("fails closed on empty or non-SHADOW ledger", () => {
    expect(evaluateShadowGateV0([]).ok).toBe(false);
    expect(evaluateShadowGateV0([launch("LEGACY")]).ok).toBe(false);
  });

  it("fails closed when SHADOW_COMPILE fields are ambiguous (null bundle without blocked)", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan({ compileHash: null }),
      shadowCompile({ v2BundleHash: null }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => /ambiguous|missing/i.test(f))).toBe(true);
  });

  it("P1-3(a) fails: missing SHADOW_PLAN + LAUNCH/COMPILE bookId mismatch", () => {
    const result = evaluateShadowGateV0([
      launch("SHADOW", "book-launch"),
      shadowCompile({ bookId: "book-compile" }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => /missing SHADOW_PLAN/i.test(f))).toBe(true);
    expect(result.failures.some((f) => /bookId mismatch/i.test(f))).toBe(true);
  });

  it("P1-3(b) fails: neither blocked yet INCOMPLETE_CONTEXT_CONTRACT present", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({
        blockerCodes: ["INCOMPLETE_CONTEXT_CONTRACT"],
      }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => /self-contradictory blockerCodes/i.test(f))).toBe(true);
  });

  it("P1-3(c) fails: both blocked but no blocker code anywhere", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan({ compileHash: null }),
      shadowCompile({
        v2BundleHash: null,
        routePlanDiff: routeDiff({
          legacyBlocked: true,
          v2Blocked: true,
          v2RouteFingerprint: null,
        }),
        blockerCodes: [],
      }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => /lacks sourced blockerCodes/i.test(f))).toBe(true);
  });
});
