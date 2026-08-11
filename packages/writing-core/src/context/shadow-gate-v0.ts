import type {
  WriterContextLaunchTelemetryV0,
  WriterContextShadowCompileTelemetryV0,
} from "@muses/writing-contracts";

export interface ShadowGateResultV0 {
  readonly ok: boolean;
  readonly failures: readonly string[];
}

const AUTHORITY_DISABLED = "SHADOW_AUTHORITY_DISABLED_V0";

function collectAuthorityDisabled(records: readonly WriterContextLaunchTelemetryV0[]): string[] {
  const hits: string[] = [];
  for (const record of records) {
    if (record.stage === "SHADOW_PLAN" && record.blocker?.code === AUTHORITY_DISABLED) {
      hits.push(`${record.runId}@${record.chapter}: SHADOW_PLAN carries ${AUTHORITY_DISABLED}`);
    }
    if (record.stage === "SHADOW_COMPILE" && record.blockerCodes.includes(AUTHORITY_DISABLED)) {
      hits.push(`${record.runId}@${record.chapter}: SHADOW_COMPILE carries ${AUTHORITY_DISABLED}`);
    }
  }
  return hits;
}

function shadowCompileRecords(
  records: readonly WriterContextLaunchTelemetryV0[],
): WriterContextShadowCompileTelemetryV0[] {
  return records.filter(
    (record): record is WriterContextShadowCompileTelemetryV0 => record.stage === "SHADOW_COMPILE",
  );
}

function evaluateCompileRecord(record: WriterContextShadowCompileTelemetryV0): string[] {
  const failures: string[] = [];
  const diff = record.routePlanDiff;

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

  if (record.legacyPromptHash.trim() === "") {
    failures.push(`${record.runId}@${record.chapter}: missing legacyPromptHash`);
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

  failures.push(...collectAuthorityDisabled(records));

  const compiles = shadowCompileRecords(records);
  if (compiles.length === 0) {
    failures.push("missing SHADOW_COMPILE dual-run telemetry");
  } else {
    for (const compile of compiles) {
      failures.push(...evaluateCompileRecord(compile));
    }
  }

  // Every SHADOW launch chapter must have a matching SHADOW_COMPILE.
  for (const launch of shadowLaunches) {
    const matched = compiles.some(
      (compile) => compile.runId === launch.runId && compile.chapter === launch.chapter,
    );
    if (!matched) {
      failures.push(
        `${launch.runId}@${launch.chapter}: SHADOW LAUNCH lacks matching SHADOW_COMPILE`,
      );
    }
  }

  return Object.freeze({
    ok: failures.length === 0,
    failures: Object.freeze([...failures]),
  });
}
