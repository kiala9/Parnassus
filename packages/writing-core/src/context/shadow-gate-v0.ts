import type {
  WriterContextLaunchTelemetryV0,
  WriterContextShadowAuthorityIsolationV0,
  WriterContextShadowCompileTelemetryV0,
  WriterContextShadowPlanTelemetryV0,
} from "@muses/writing-contracts";

export interface ShadowGateResultV0 {
  readonly ok: boolean;
  readonly failures: readonly string[];
}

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
  if (isolation === undefined) {
    return [`${expected.runId}@${expected.chapter}: missing authorityIsolation evidence`];
  }
  if (
    isolation.bookId !== expected.bookId
    || isolation.runId !== expected.runId
    || isolation.chapter !== expected.chapter
  ) {
    failures.push(`${expected.runId}@${expected.chapter}: authorityIsolation identity diverges from ledger`);
  }
  if (isolation.frozenInputHash !== expected.frozenInputHash) {
    failures.push(`${expected.runId}@${expected.chapter}: authorityIsolation.frozenInputHash unbound from SHADOW_PLAN`);
  }
  if (isolation.candidateHash !== expected.candidateHash) {
    failures.push(`${expected.runId}@${expected.chapter}: authorityIsolation.candidateHash unbound from SHADOW_PLAN`);
  }
  if (
    isolation.acceptedChapterSpec !== false
    || isolation.readyManifestWritten !== false
    || isolation.archiveWritten !== false
    || isolation.authorityMinted !== false
    || isolation.runStateMutated !== false
  ) {
    failures.push(`${expected.runId}@${expected.chapter}: authorityIsolation claims a forbidden side effect`);
  }
  return failures;
}

function evaluateCompileRecord(
  record: WriterContextShadowCompileTelemetryV0,
  plan: WriterContextShadowPlanTelemetryV0 | undefined,
): string[] {
  const failures: string[] = [];
  const diff = record.routePlanDiff;

  if (plan === undefined) {
    failures.push(`${record.runId}@${record.chapter}: SHADOW_COMPILE lacks matching SHADOW_PLAN`);
  } else {
    if (plan.bookId !== record.bookId) {
      failures.push(`${record.runId}@${record.chapter}: SHADOW_PLAN/COMPILE bookId mismatch`);
    }
    // Fail-closed bind: planner compileHash must equal dual-run v2BundleHash
    // (including null↔null when v2 is blocked / unavailable).
    if (plan.compileHash !== record.v2BundleHash) {
      failures.push(
        `${record.runId}@${record.chapter}: SHADOW_PLAN.compileHash unbound from SHADOW_COMPILE.v2BundleHash`,
      );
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
    failures.push(`${record.runId}@${record.chapter}: missing authorityIsolation evidence`);
  }

  if (diff.v2Blocked && !diff.legacyBlocked) {
    failures.push(
      `${record.runId}@${record.chapter}: v2 blocked while legacy is not blocked within admission universe`,
    );
  }

  if (diff.legacyRequiredRefSetHash !== diff.v2RequiredRefSetHash) {
    failures.push(`${record.runId}@${record.chapter}: required-ref sets diverge between legacy and v2`);
  }

  if (!diff.postPlanConsistentWithSignals) {
    failures.push(`${record.runId}@${record.chapter}: postPlanRoutePlan inconsistent with typed signals`);
  }

  if (diff.unexplainedDivergenceCodes.length > 0) {
    failures.push(
      `${record.runId}@${record.chapter}: unexplained routing divergence: ${diff.unexplainedDivergenceCodes.join(",")}`,
    );
  }

  if (!diff.v2Blocked && (record.v2BundleHash === null || record.v2BundleHash.trim() === "")) {
    failures.push(
      `${record.runId}@${record.chapter}: ambiguous/missing v2BundleHash while v2 is not blocked`,
    );
  }

  if (diff.v2Blocked && record.v2BundleHash !== null) {
    failures.push(
      `${record.runId}@${record.chapter}: ambiguous v2BundleHash present while v2Blocked=true`,
    );
  }

  if (!diff.v2Blocked && diff.v2RouteFingerprint === null) {
    failures.push(
      `${record.runId}@${record.chapter}: ambiguous/missing v2RouteFingerprint while v2 is not blocked`,
    );
  }

  if (record.legacyPromptHash.trim() === "") {
    failures.push(`${record.runId}@${record.chapter}: missing legacyPromptHash`);
  }

  const eitherBlocked = diff.legacyBlocked || diff.v2Blocked;
  const bothUnblocked = !diff.legacyBlocked && !diff.v2Blocked;

  if (bothUnblocked && record.blockerCodes.length > 0) {
    failures.push(
      `${record.runId}@${record.chapter}: self-contradictory blockerCodes present while neither side is blocked`,
    );
  }

  if (eitherBlocked && record.blockerCodes.length === 0) {
    failures.push(
      `${record.runId}@${record.chapter}: blocked dual-run lacks sourced blockerCodes`,
    );
  }

  return failures;
}

/**
 * Fail-closed shadow harness gate over collected launch telemetry (Task 21).
 * Ambiguous or incomplete dual-run evidence fails; never passes by omission.
 */
export function evaluateShadowGateV0(
  records: readonly WriterContextLaunchTelemetryV0[],
): ShadowGateResultV0 {
  const failures: string[] = [];

  if (records.length === 0) {
    return { ok: false, failures: ["empty telemetry ledger"] };
  }

  const shadowLaunches = records.filter(
    (record) => record.stage === "LAUNCH" && record.mode === "SHADOW",
  );
  if (shadowLaunches.length === 0) {
    return { ok: false, failures: ["no SHADOW LAUNCH record in ledger"] };
  }

  const plans = shadowPlanRecords(records);
  const compiles = shadowCompileRecords(records);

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
  });
}
