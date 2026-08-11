import type {
  WriterContextLaunchTelemetryV0,
  WriterContextShadowAuthorityIsolationV0,
  WriterContextShadowCompileTelemetryV0,
  WriterContextShadowIsolationObservationV0,
  WriterContextShadowPlanTelemetryV0,
} from "@muses/writing-contracts";

/**
 * What the gate actually looked at. Reported alongside the verdict so a green
 * gate can never be mistaken for coverage it does not have.
 */
export interface ShadowGateCoverageV0 {
  /** Dual runs where both sides produced a comparable result. */
  readonly comparableDualRuns: number;
  /** Dual runs where the v2 side never ran at all. */
  readonly v2UnavailableRuns: number;
  /** Dual runs where the legacy side never ran at all. */
  readonly legacyUnavailableRuns: number;
  /** Dual runs where a real legacy route fingerprint was diffed against v2's. */
  readonly routeFingerprintComparedRuns: number;
  readonly totalDualRuns: number;
}

export interface ShadowGateResultV0 {
  readonly ok: boolean;
  readonly failures: readonly string[];
  readonly coverage: ShadowGateCoverageV0;
}

const ISOLATION_FIELDS_V0 = [
  "chapterSpecAcceptance",
  "readyManifestWrite",
  "archiveWrite",
  "authorityMint",
  "runStateMutation",
] as const;

function shadowCompileRecords(
  records: readonly WriterContextLaunchTelemetryV0[],
): WriterContextShadowCompileTelemetryV0[] {
  return records.filter(
    (record): record is WriterContextShadowCompileTelemetryV0 => record.stage === "SHADOW_COMPILE",
  );
}

function shadowPlanRecords(
  records: readonly WriterContextLaunchTelemetryV0[],
): WriterContextShadowPlanTelemetryV0[] {
  return records.filter(
    (record): record is WriterContextShadowPlanTelemetryV0 => record.stage === "SHADOW_PLAN",
  );
}

function describeObservation(
  observation: WriterContextShadowIsolationObservationV0,
): string | undefined {
  if (observation === "NO_WRITE_OBSERVED") return undefined;
  return observation === "WRITE_OBSERVED"
    ? "observed a forbidden write"
    : "was never instrumented (unmeasured)";
}

function verifyAuthorityIsolation(
  isolation: WriterContextShadowAuthorityIsolationV0 | undefined,
  expected: {
    readonly bookId: string;
    readonly runId: string;
    readonly chapter: number;
    readonly frozenInputHash: string;
    readonly candidateHash: string | null;
  },
): string[] {
  const failures: string[] = [];
  const where = `${expected.runId}@${expected.chapter}`;
  if (isolation === undefined) {
    return [`${where}: missing authorityIsolation evidence`];
  }
  if (
    isolation.bookId !== expected.bookId
    || isolation.runId !== expected.runId
    || isolation.chapter !== expected.chapter
  ) {
    failures.push(`${where}: authorityIsolation identity diverges from ledger`);
  }
  if (isolation.frozenInputHash !== expected.frozenInputHash) {
    failures.push(`${where}: authorityIsolation.frozenInputHash unbound from SHADOW_PLAN`);
  }
  if (isolation.candidateHash !== expected.candidateHash) {
    failures.push(`${where}: authorityIsolation.candidateHash unbound from SHADOW_PLAN`);
  }
  // Unmeasured is treated exactly as harshly as an observed write: the gate
  // may only pass on evidence that something watched the boundary.
  for (const field of ISOLATION_FIELDS_V0) {
    const detail = describeObservation(isolation[field]);
    if (detail !== undefined) {
      failures.push(`${where}: authorityIsolation.${field} ${detail}`);
    }
  }
  if (isolation.observedBoundaries.length === 0) {
    failures.push(`${where}: authorityIsolation lists no instrumented boundary`);
  }
  return failures;
}

function evaluateCompileRecord(
  record: WriterContextShadowCompileTelemetryV0,
  plan: WriterContextShadowPlanTelemetryV0 | undefined,
): string[] {
  const failures: string[] = [];
  const diff = record.routePlanDiff;
  const where = `${record.runId}@${record.chapter}`;

  if (plan === undefined) {
    failures.push(`${where}: SHADOW_COMPILE lacks matching SHADOW_PLAN`);
  } else {
    if (plan.bookId !== record.bookId) {
      failures.push(`${where}: SHADOW_PLAN/COMPILE bookId mismatch`);
    }
    // Fail-closed bind: planner compileHash must equal dual-run v2BundleHash
    // (including null↔null when v2 is blocked / unavailable).
    if (plan.compileHash !== record.v2BundleHash) {
      failures.push(`${where}: SHADOW_PLAN.compileHash unbound from SHADOW_COMPILE.v2BundleHash`);
    }
    failures.push(...verifyAuthorityIsolation(record.authorityIsolation, {
      bookId: plan.bookId,
      runId: plan.runId,
      chapter: plan.chapter,
      frozenInputHash: plan.frozenInputHash,
      candidateHash: plan.candidateHash,
    }));
  }

  if (record.authorityIsolation === undefined) {
    failures.push(`${where}: missing authorityIsolation evidence`);
  }

  // A dual run that only ran one side compared nothing. It is not evidence of
  // agreement and must never be counted as a pass.
  if (diff.v2Comparability !== "COMPARED") {
    failures.push(`${where}: v2 produced no comparable result (${diff.v2Comparability})`);
  }
  if (diff.legacyComparability !== "COMPARED") {
    failures.push(`${where}: legacy produced no comparable result (${diff.legacyComparability})`);
  }

  if (diff.v2Blocked && !diff.legacyBlocked) {
    failures.push(`${where}: v2 blocked while legacy is not blocked within admission universe`);
  }

  if (diff.legacyRequiredRefSetHash === null || diff.v2RequiredRefSetHash === null) {
    failures.push(`${where}: required-ref set comparison is missing a side`);
  } else if (diff.legacyRequiredRefSetHash !== diff.v2RequiredRefSetHash) {
    failures.push(`${where}: required-ref sets diverge between legacy and v2`);
  }

  if (!diff.postPlanConsistentWithSignals) {
    failures.push(`${where}: postPlanRoutePlan inconsistent with typed signals`);
  }

  if (diff.unexplainedDivergenceCodes.length > 0) {
    failures.push(
      `${where}: unexplained routing divergence: ${diff.unexplainedDivergenceCodes.join(",")}`,
    );
  }

  if (!diff.v2Blocked && (record.v2BundleHash === null || record.v2BundleHash.trim() === "")) {
    failures.push(`${where}: ambiguous/missing v2BundleHash while v2 is not blocked`);
  }

  if (diff.v2Blocked && record.v2BundleHash !== null) {
    failures.push(`${where}: ambiguous v2BundleHash present while v2Blocked=true`);
  }

  if (!diff.v2Blocked && diff.v2RouteFingerprint === null) {
    failures.push(`${where}: ambiguous/missing v2RouteFingerprint while v2 is not blocked`);
  }

  if (diff.routeFingerprintCompared
    && (diff.legacyRouteFingerprint === null || diff.v2RouteFingerprint === null)) {
    failures.push(`${where}: claims a route fingerprint comparison without both fingerprints`);
  }

  if (record.legacyPromptHash === null || record.legacyPromptHash.trim() === "") {
    failures.push(`${where}: missing legacyPromptHash`);
  }

  const eitherBlocked = diff.legacyBlocked || diff.v2Blocked;
  const bothUnblocked = !diff.legacyBlocked && !diff.v2Blocked;

  if (bothUnblocked && record.blockerCodes.length > 0) {
    failures.push(`${where}: self-contradictory blockerCodes present while neither side is blocked`);
  }

  if (eitherBlocked && record.blockerCodes.length === 0) {
    failures.push(`${where}: blocked dual-run lacks sourced blockerCodes`);
  }

  return failures;
}

function emptyCoverage(): ShadowGateCoverageV0 {
  return {
    comparableDualRuns: 0,
    v2UnavailableRuns: 0,
    legacyUnavailableRuns: 0,
    routeFingerprintComparedRuns: 0,
    totalDualRuns: 0,
  };
}

/**
 * Fail-closed shadow harness gate over collected launch telemetry (Task 21).
 * Ambiguous, one-sided or unmeasured dual-run evidence fails; the gate never
 * passes by omission.
 */
export function evaluateShadowGateV0(
  records: readonly WriterContextLaunchTelemetryV0[],
): ShadowGateResultV0 {
  const failures: string[] = [];

  if (records.length === 0) {
    return { ok: false, failures: ["empty telemetry ledger"], coverage: emptyCoverage() };
  }

  const shadowLaunches = records.filter(
    (record) => record.stage === "LAUNCH" && record.mode === "SHADOW",
  );
  if (shadowLaunches.length === 0) {
    return { ok: false, failures: ["no SHADOW LAUNCH record in ledger"], coverage: emptyCoverage() };
  }

  const plans = shadowPlanRecords(records);
  const compiles = shadowCompileRecords(records);

  let comparableDualRuns = 0;
  let v2UnavailableRuns = 0;
  let legacyUnavailableRuns = 0;
  let routeFingerprintComparedRuns = 0;

  for (const launch of shadowLaunches) {
    const plan = plans.find((item) => item.runId === launch.runId && item.chapter === launch.chapter);
    const compile = compiles.find((item) => item.runId === launch.runId && item.chapter === launch.chapter);

    if (plan === undefined) {
      failures.push(`${launch.runId}@${launch.chapter}: missing SHADOW_PLAN`);
    } else if (plan.bookId !== launch.bookId) {
      failures.push(`${launch.runId}@${launch.chapter}: LAUNCH/SHADOW_PLAN bookId mismatch`);
    }

    if (compile === undefined) {
      failures.push(`${launch.runId}@${launch.chapter}: missing SHADOW_COMPILE dual-run telemetry`);
    } else {
      if (compile.bookId !== launch.bookId) {
        failures.push(`${launch.runId}@${launch.chapter}: LAUNCH/SHADOW_COMPILE bookId mismatch`);
      }
      const diff = compile.routePlanDiff;
      if (diff.v2Comparability === "COMPARED" && diff.legacyComparability === "COMPARED") {
        comparableDualRuns += 1;
      }
      if (diff.v2Comparability !== "COMPARED") v2UnavailableRuns += 1;
      if (diff.legacyComparability !== "COMPARED") legacyUnavailableRuns += 1;
      if (diff.routeFingerprintCompared) routeFingerprintComparedRuns += 1;
      failures.push(...evaluateCompileRecord(compile, plan));
    }
  }

  // Orphan COMPILE records (no matching SHADOW LAUNCH) are also fail-closed.
  for (const compile of compiles) {
    const matchedLaunch = shadowLaunches.some(
      (launch) => launch.runId === compile.runId && launch.chapter === compile.chapter,
    );
    if (!matchedLaunch) {
      failures.push(`${compile.runId}@${compile.chapter}: orphan SHADOW_COMPILE without SHADOW LAUNCH`);
    }
  }

  return Object.freeze({
    ok: failures.length === 0,
    failures: Object.freeze([...failures]),
    coverage: Object.freeze({
      comparableDualRuns,
      v2UnavailableRuns,
      legacyUnavailableRuns,
      routeFingerprintComparedRuns,
      totalDualRuns: shadowLaunches.length,
    }),
  });
}
