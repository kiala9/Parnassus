import { describe, expect, it } from "vitest";
import type {
  WriterContextLaunchTelemetryV0,
  WriterContextShadowCompileTelemetryV0,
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

function launch(mode: "SHADOW" | "LEGACY" = "SHADOW") {
  return withHash({
    schemaVersion: "writer-context-launch-telemetry-v0",
    runId: "run-1",
    bookId: "book-1",
    chapter: 1,
    stage: "LAUNCH",
    mode,
    launchConfigHash: HASH,
  });
}

function shadowPlan(blocker: { code: string; detail: string } | null = null) {
  return withHash({
    schemaVersion: "writer-context-launch-telemetry-v0",
    runId: "run-1",
    bookId: "book-1",
    chapter: 1,
    stage: "SHADOW_PLAN",
    mode: "SHADOW",
    frozenInputHash: HASH,
    candidateHash: null,
    compileHash: null,
    legacyOutputHash: HASH,
    blocker,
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
    routePlanDiff: {
      unexplainedDivergenceCodes: [],
      postPlanConsistentWithSignals: true,
      legacyRequiredRefSetHash: HASH,
      v2RequiredRefSetHash: HASH,
      legacyBlocked: false,
      v2Blocked: false,
    },
    blockerCodes: [],
    ...overrides,
  });
}

describe("evaluateShadowGateV0", () => {
  it("passes when dual-run telemetry is complete and aligned", () => {
    const result = evaluateShadowGateV0([launch(), shadowPlan(), shadowCompile()]);
    expect(result).toEqual({ ok: true, failures: [] });
  });

  it("fails closed when SHADOW_COMPILE is missing", () => {
    const result = evaluateShadowGateV0([launch(), shadowPlan()]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => f.includes("SHADOW_COMPILE"))).toBe(true);
  });

  it("fails when v2 is blocked while legacy is not", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({
        v2BundleHash: null,
        routePlanDiff: {
          unexplainedDivergenceCodes: [],
          postPlanConsistentWithSignals: true,
          legacyRequiredRefSetHash: HASH,
          v2RequiredRefSetHash: HASH,
          legacyBlocked: false,
          v2Blocked: true,
        },
        blockerCodes: ["UNSUPPORTED_CANON_CONSTRAINT"],
      }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => /v2.*blocked/i.test(f))).toBe(true);
  });

  it("passes when both legacy and v2 are blocked", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({
        v2BundleHash: null,
        routePlanDiff: {
          unexplainedDivergenceCodes: [],
          postPlanConsistentWithSignals: true,
          legacyRequiredRefSetHash: HASH,
          v2RequiredRefSetHash: HASH,
          legacyBlocked: true,
          v2Blocked: true,
        },
        blockerCodes: ["UNRESOLVED_REF"],
      }),
    ]);
    expect(result).toEqual({ ok: true, failures: [] });
  });

  it("fails when required-ref sets diverge", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({
        routePlanDiff: {
          unexplainedDivergenceCodes: [],
          postPlanConsistentWithSignals: true,
          legacyRequiredRefSetHash: HASH,
          v2RequiredRefSetHash: HASH_B,
          legacyBlocked: false,
          v2Blocked: false,
        },
      }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => /required-ref/i.test(f))).toBe(true);
  });

  it("fails when postPlanRoutePlan is inconsistent with typed signals", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({
        routePlanDiff: {
          unexplainedDivergenceCodes: [],
          postPlanConsistentWithSignals: false,
          legacyRequiredRefSetHash: HASH,
          v2RequiredRefSetHash: HASH,
          legacyBlocked: false,
          v2Blocked: false,
        },
      }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => /postPlan/i.test(f))).toBe(true);
  });

  it("fails on SHADOW_AUTHORITY_DISABLED_V0 anywhere in the ledger", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan({ code: "SHADOW_AUTHORITY_DISABLED_V0", detail: "disabled" }),
      shadowCompile(),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => f.includes("SHADOW_AUTHORITY_DISABLED_V0"))).toBe(true);
  });

  it("fails on unexplained routing divergence", () => {
    const result = evaluateShadowGateV0([
      launch(),
      shadowPlan(),
      shadowCompile({
        routePlanDiff: {
          unexplainedDivergenceCodes: ["ROUTE_OWNER_DRIFT"],
          postPlanConsistentWithSignals: true,
          legacyRequiredRefSetHash: HASH,
          v2RequiredRefSetHash: HASH,
          legacyBlocked: false,
          v2Blocked: false,
        },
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
      shadowPlan(),
      shadowCompile({
        v2BundleHash: null,
        routePlanDiff: {
          unexplainedDivergenceCodes: [],
          postPlanConsistentWithSignals: true,
          legacyRequiredRefSetHash: HASH,
          v2RequiredRefSetHash: HASH,
          legacyBlocked: false,
          v2Blocked: false,
        },
      }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => /ambiguous|missing/i.test(f))).toBe(true);
  });
});
