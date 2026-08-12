import { describe, expect, it } from "vitest";
import type {
  WriterContextLaunchTelemetryV0,
  WriterContextShadowAuthorityIsolationV0,
  WriterContextShadowRoutePlanDiffV0,
} from "@muses/writing-contracts";
import { sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import { evaluateShadowGateV0 } from "./shadow-gate-v0.js";
import {
  createShadowIsolationProbeV0,
  deriveShadowPostPlanRoutePlanV0,
  runShadowHarnessV0,
  type ShadowHarnessInputV0,
} from "./shadow-harness-v0.js";
import {
  instrumentShadowFixtureInputV0,
  shadowHarnessFixtureInputsV0,
} from "./shadow-harness-fixtures-v0.js";

/**
 * Every case here is a hole an independent review demonstrated by execution:
 * the gate passed on evidence it never measured. Each `it` is red before the
 * evidence-integrity rework and green after it.
 */

const HASH = `sha256:${"a".repeat(64)}` as const;
const HASH_B = `sha256:${"b".repeat(64)}` as const;
const LEGACY_HASH = `sha256:${"c".repeat(64)}` as const;

const HONEST_BOUNDARIES = Object.freeze([
  "ARCHIVE:test-store",
  "AUTHORITY_MINT:test-cas",
  "CHAPTER_SPEC_ACCEPTANCE:test-spec",
  "READY_MANIFEST:test-manifest",
  "RUN_STATE:test-state",
]);

function withHash<T extends object>(payload: T): T & { readonly recordHash: string } {
  return {
    ...payload,
    recordHash: sha256CanonicalJson(payload as unknown as JsonValue),
  };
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
    observedBoundaries: [...HONEST_BOUNDARIES],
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

function launchRecord(overrides: { readonly runId?: string; readonly launchConfigHash?: string } = {}) {
  return withHash({
    schemaVersion: "writer-context-launch-telemetry-v0",
    runId: overrides.runId ?? "run-1",
    bookId: "book-1",
    chapter: 1,
    stage: "LAUNCH",
    mode: "SHADOW",
    launchConfigHash: overrides.launchConfigHash ?? HASH,
  }) as unknown as WriterContextLaunchTelemetryV0;
}

function planRecord(
  launch: WriterContextLaunchTelemetryV0,
  overrides: Record<string, unknown> = {},
) {
  return withHash({
    schemaVersion: "writer-context-launch-telemetry-v0",
    runId: launch.runId,
    bookId: "book-1",
    chapter: 1,
    stage: "SHADOW_PLAN",
    mode: "SHADOW",
    parentLaunchRecordHash: launch.recordHash,
    frozenInputHash: HASH,
    candidateHash: null,
    compileHash: HASH,
    legacyCompileHash: LEGACY_HASH,
    legacyOutputHash: HASH,
    blocker: null,
    ...overrides,
  }) as unknown as WriterContextLaunchTelemetryV0;
}

function compileRecord(
  launch: WriterContextLaunchTelemetryV0,
  plan: WriterContextLaunchTelemetryV0,
  overrides: Record<string, unknown> = {},
) {
  return withHash({
    schemaVersion: "writer-context-launch-telemetry-v0",
    runId: launch.runId,
    bookId: "book-1",
    chapter: 1,
    stage: "SHADOW_COMPILE",
    mode: "SHADOW",
    parentLaunchRecordHash: launch.recordHash,
    parentPlanRecordHash: plan.recordHash,
    legacyPromptHash: LEGACY_HASH,
    v2BundleHash: HASH,
    routePlanDiff: routeDiff(),
    blockerCodes: [],
    authorityIsolation: isolation(),
    ...overrides,
  }) as unknown as WriterContextLaunchTelemetryV0;
}

/** An honest ledger, so every rejection below is attributable to its defect. */
function honestLedger(): readonly WriterContextLaunchTelemetryV0[] {
  const launch = launchRecord();
  const plan = planRecord(launch);
  return [launch, plan, compileRecord(launch, plan)];
}

describe("H1 — isolation evidence cannot be self-declared", () => {
  it("accepts the honest control ledger", () => {
    const result = evaluateShadowGateV0(honestLedger());
    expect(result.failures).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("rejects fabricated boundary evidence that names no real boundary", () => {
    const launch = launchRecord();
    const plan = planRecord(launch);
    const result = evaluateShadowGateV0([
      launch,
      plan,
      compileRecord(launch, plan, {
        authorityIsolation: isolation({ observedBoundaries: ["FAKE:any"] }),
      }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.join(" | ")).toContain("FAKE:any");
  });

  it("rejects a boundary claimed measured with no matching evidence entry", () => {
    const launch = launchRecord();
    const plan = planRecord(launch);
    const result = evaluateShadowGateV0([
      launch,
      plan,
      compileRecord(launch, plan, {
        authorityIsolation: isolation({
          observedBoundaries: HONEST_BOUNDARIES.filter((entry) => !entry.startsWith("ARCHIVE:")),
        }),
      }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.join(" | ")).toContain("archiveWrite");
  });

  it("rejects evidence for a boundary the record reports as unobserved", () => {
    const launch = launchRecord();
    const plan = planRecord(launch);
    const result = evaluateShadowGateV0([
      launch,
      plan,
      compileRecord(launch, plan, {
        authorityIsolation: isolation({ archiveWrite: "UNOBSERVED" }),
      }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.join(" | ")).toContain("archiveWrite");
  });

  it("refuses to register boundary evidence without a live wrapper or watch seam", () => {
    const probe = createShadowIsolationProbeV0();
    const forge = probe as unknown as {
      instrument: (boundary: string, evidenceId: string, seam?: unknown) => void;
    };
    expect(() => forge.instrument("ARCHIVE", "declared-by-hand")).toThrow();
    expect(() => forge.instrument("ARCHIVE", "declared-by-hand", {
      brand: "shadow-isolation-seam-v0",
      seam: "WRITE_WRAPPER",
    })).toThrow();
    expect(probe.observe().archiveWrite).toBe("UNOBSERVED");
    expect(probe.observe().observedBoundaries).toEqual([]);
  });

  it("refuses a hand-rolled probe that would report its own isolation", () => {
    const green = shadowHarnessFixtureInputsV0()[1];
    if (green === undefined) throw new Error("expected the empty-canary fixture");
    const forged = {
      instrument: () => undefined,
      watch: () => undefined,
      noteWrite: () => undefined,
      writeCounts: () => ({
        CHAPTER_SPEC_ACCEPTANCE: 0,
        READY_MANIFEST: 0,
        ARCHIVE: 0,
        AUTHORITY_MINT: 0,
        RUN_STATE: 0,
      }),
      observe: () => ({
        observedBoundaries: [...HONEST_BOUNDARIES],
        chapterSpecAcceptance: "NO_WRITE_OBSERVED",
        readyManifestWrite: "NO_WRITE_OBSERVED",
        archiveWrite: "NO_WRITE_OBSERVED",
        authorityMint: "NO_WRITE_OBSERVED",
        runStateMutation: "NO_WRITE_OBSERVED",
      }),
    };
    expect(() => runShadowHarnessV0({
      ...green.input,
      isolationProbe: forged as unknown as ShadowHarnessInputV0["isolationProbe"],
    })).toThrow();
  });
});

describe("H2 — route comparison must actually compare", () => {
  function comparableInput(): {
    readonly input: ShadowHarnessInputV0;
    readonly v2Plan: ReturnType<typeof deriveShadowPostPlanRoutePlanV0>;
  } {
    const green = shadowHarnessFixtureInputsV0()[1];
    if (green === undefined) throw new Error("expected the empty-canary fixture");
    const input = green.input;
    if (input.v2.kind === "UNAVAILABLE") throw new Error("expected a frozen v2 input");
    const baseline = runShadowHarnessV0(input);
    if (baseline.routeSignals === null) throw new Error("expected v2 route signals");
    return {
      input,
      v2Plan: deriveShadowPostPlanRoutePlanV0(
        baseline.routeSignals,
        input.v2.frozenInput.runProtocolFence,
      ),
    };
  }

  it("does not claim a comparison when the legacy decision set is empty", () => {
    const { input, v2Plan } = comparableInput();
    const result = runShadowHarnessV0({
      ...input,
      legacyRoutePlan: { ...v2Plan, decisions: [] },
    });
    expect(result.routePlanDiff.unexplainedDivergenceCodes.length).toBeGreaterThan(0);
    expect(result.routePlanDiff.unexplainedDivergenceCodes.join(" | ")).toContain("writer");
  });

  it("surfaces an agent missing from the legacy side", () => {
    const { input, v2Plan } = comparableInput();
    const result = runShadowHarnessV0({
      ...input,
      legacyRoutePlan: {
        ...v2Plan,
        decisions: v2Plan.decisions.filter((decision) => decision.agent !== "auditor"),
      },
    });
    expect(result.routePlanDiff.routeFingerprintCompared).toBe(true);
    expect(result.routePlanDiff.unexplainedDivergenceCodes)
      .toContain("LEGACY_V2_ROUTE_AGENT_MISSING_IN_LEGACY:auditor");
  });

  it("surfaces an agent the legacy side has and v2 does not", () => {
    const { input, v2Plan } = comparableInput();
    const result = runShadowHarnessV0({
      ...input,
      legacyRoutePlan: {
        ...v2Plan,
        decisions: [
          ...v2Plan.decisions,
          { agent: "composer", route: "composer-route-legacy-only", reasons: ["extra"] },
        ],
      },
    });
    expect(result.routePlanDiff.routeFingerprintCompared).toBe(true);
    expect(result.routePlanDiff.unexplainedDivergenceCodes)
      .toContain("LEGACY_V2_ROUTE_AGENT_MISSING_IN_V2:composer");
  });

  it("still surfaces a differing route for an agent present on both sides", () => {
    const { input, v2Plan } = comparableInput();
    const result = runShadowHarnessV0({
      ...input,
      legacyRoutePlan: {
        ...v2Plan,
        decisions: v2Plan.decisions.map((decision) => decision.agent === "writer"
          ? { ...decision, route: "writer-route-legacy-only" }
          : decision),
      },
    });
    expect(result.routePlanDiff.routeFingerprintCompared).toBe(true);
    expect(result.routePlanDiff.unexplainedDivergenceCodes)
      .toContain("LEGACY_V2_ROUTE_DIVERGENCE:writer");
  });

  it("rejects a record that holds both fingerprints yet reports no comparison", () => {
    const launch = launchRecord();
    const plan = planRecord(launch);
    const result = evaluateShadowGateV0([
      launch,
      plan,
      compileRecord(launch, plan, {
        routePlanDiff: routeDiff({
          legacyRouteFingerprint: HASH,
          v2RouteFingerprint: HASH,
          routeFingerprintCompared: false,
        }),
      }),
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.join(" | ")).toMatch(/no comparison/i);
  });
});

describe("H3 — telemetry records must form an evidence chain", () => {
  it("rejects a SHADOW_PLAN spliced from another launch", () => {
    const launch = launchRecord();
    const otherLaunch = launchRecord({ launchConfigHash: HASH_B });
    const plan = planRecord(otherLaunch);
    const result = evaluateShadowGateV0([launch, plan, compileRecord(launch, plan)]);
    expect(result.ok).toBe(false);
    expect(result.failures.join(" | ")).toMatch(/parentLaunchRecordHash/);
  });

  it("rejects a SHADOW_COMPILE spliced onto a different plan record", () => {
    const launch = launchRecord();
    const plan = planRecord(launch);
    const otherPlan = planRecord(launch, { frozenInputHash: HASH_B });
    const result = evaluateShadowGateV0([launch, plan, compileRecord(launch, otherPlan)]);
    expect(result.ok).toBe(false);
    expect(result.failures.join(" | ")).toMatch(/parentPlanRecordHash/);
  });

  it("rejects a legacy compile hash that does not match the compiled legacy prompt", () => {
    const launch = launchRecord();
    const plan = planRecord(launch, { legacyCompileHash: HASH_B });
    const result = evaluateShadowGateV0([launch, plan, compileRecord(launch, plan)]);
    expect(result.ok).toBe(false);
    expect(result.failures.join(" | ")).toMatch(/legacyCompileHash/);
  });

  it("rejects a record whose recordHash was fabricated rather than derived", () => {
    const launch = launchRecord();
    const plan = planRecord(launch);
    const compile = compileRecord(launch, plan);
    const tampered = { ...compile, blockerCodes: ["INVENTED_AFTER_HASHING"] } as WriterContextLaunchTelemetryV0;
    const result = evaluateShadowGateV0([launch, plan, tampered]);
    expect(result.ok).toBe(false);
    expect(result.failures.join(" | ")).toMatch(/recordHash/);
  });

  it("rejects an orphan SHADOW_PLAN as hard as an orphan SHADOW_COMPILE", () => {
    const launch = launchRecord();
    const plan = planRecord(launch);
    const orphanLaunch = launchRecord({ runId: "run-orphan" });
    const orphanPlan = planRecord(orphanLaunch);
    const result = evaluateShadowGateV0([launch, plan, compileRecord(launch, plan), orphanPlan]);
    expect(result.ok).toBe(false);
    expect(result.failures.join(" | ")).toMatch(/orphan SHADOW_PLAN/i);
  });

  it("rejects duplicate stage records for one run/chapter", () => {
    const launch = launchRecord();
    const plan = planRecord(launch);
    const compile = compileRecord(launch, plan);
    const duplicateCompile = compileRecord(launch, plan, { blockerCodes: [] as string[], v2BundleHash: HASH });
    const result = evaluateShadowGateV0([
      launch,
      plan,
      compile,
      { ...duplicateCompile, recordHash: HASH_B } as WriterContextLaunchTelemetryV0,
    ]);
    expect(result.ok).toBe(false);
    expect(result.failures.join(" | ")).toMatch(/duplicate/i);
  });
});

describe("H4 — a watch-detected write is a side-effect violation", () => {
  it("raises SHADOW_SIDE_EFFECT_VIOLATION_V0 for a mutation only a watch can see", () => {
    const setup = instrumentShadowFixtureInputV0(
      structuredCloneInput(shadowHarnessFixtureInputsV0()[1]?.input),
    );
    const legacy = setup.input.legacy;
    if (legacy.kind === "UNAVAILABLE") throw new Error("expected a legacy compile input");
    (legacy.state as { chapter?: number }).chapter = 99;

    const result = runShadowHarnessV0(setup.input);

    expect(result.authorityIsolation.runStateMutation).toBe("WRITE_OBSERVED");
    // No `noteWrite` ran, so `writeCounts()` alone still reports nothing.
    expect(result.isolationWriteCounts.RUN_STATE).toBe(0);
    expect(result.blockerCodes).toContain("SHADOW_SIDE_EFFECT_VIOLATION_V0");
    expect(result.v2Blocked).toBe(true);
    expect(result.v2BundleHash).toBeNull();
    expect(result.routePlanDiff.v2Comparability).toBe("UNAVAILABLE");
  });
});

function structuredCloneInput(input: ShadowHarnessInputV0 | undefined): ShadowHarnessInputV0 {
  if (input === undefined) throw new Error("expected a fixture input");
  if (input.legacy.kind === "UNAVAILABLE") return input;
  return {
    ...input,
    legacy: {
      ...input.legacy,
      state: JSON.parse(JSON.stringify(input.legacy.state)) as typeof input.legacy.state,
    },
  };
}
