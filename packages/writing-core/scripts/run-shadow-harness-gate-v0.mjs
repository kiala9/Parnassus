#!/usr/bin/env node
/**
 * Shadow harness gate runner (Task 21 rework).
 *
 * Validates:
 *   1) green fixture dual-runs produce a passing evaluateShadowGateV0 ledger
 *   2) must-fail fixtures produce a failing gate (proves the gate can fail)
 *
 * Coverage this runner does NOT have, stated up front so a green exit code
 * cannot be read as more than it is:
 *   - It does not replay a live Electron SHADOW session.
 *   - Live SHADOW currently yields NO comparable v2 result (0%): the v2 side
 *     needs a frozen Writer-context input, which is only reachable through an
 *     accepted ChapterSpec, i.e. through authority. `liveShadowComparability`
 *     below reports that measured number, and the gate FAILS such a ledger
 *     rather than passing it. See task-21-report.md item 1.
 *
 * Usage:
 *   node packages/writing-core/scripts/run-shadow-harness-gate-v0.mjs
 *   pnpm --filter @muses/writing-core exec node scripts/run-shadow-harness-gate-v0.mjs
 */
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

async function loadDistOrSrc(relDist, relSrc) {
  try {
    return await import(pathToFileURL(join(here, relDist)).href);
  } catch {
    try {
      return require(join(here, relSrc));
    } catch (error) {
      throw new Error(
        `Unable to load shadow harness modules. Build @muses/writing-core first.\n${String(error)}`,
      );
    }
  }
}

function appendDualRunLedger(deps, fixture, harness) {
  const {
    WriterContextLaunchTelemetryLedgerV0,
    buildWriterContextLaunchTelemetryV0,
    buildShadowPlanTelemetryV0,
    buildShadowCompileTelemetryV0,
    sha256CanonicalJson,
  } = deps;
  const ledger = new WriterContextLaunchTelemetryLedgerV0();
  const runId = fixture.input.v2.runId;
  const bookId = fixture.input.bookId;
  const chapter = fixture.input.chapter;
  const launch = buildWriterContextLaunchTelemetryV0({
    schemaVersion: "writer-context-launch-telemetry-v0",
    runId,
    bookId,
    chapter,
    stage: "LAUNCH",
    mode: "SHADOW",
    launchConfigHash: sha256CanonicalJson({ mode: "SHADOW", fixture: fixture.id }),
  });
  ledger.accept(launch);
  const plan = buildShadowPlanTelemetryV0({
    runId,
    bookId,
    chapter,
    parentLaunchRecordHash: launch.recordHash,
    frozenInputHash: fixture.input.frozenInputHash,
    candidateHash: fixture.input.candidateHash,
    legacyOutputHash: harness.legacyPromptHash ?? fixture.input.frozenInputHash,
    harness,
  });
  ledger.accept(plan);
  ledger.accept(buildShadowCompileTelemetryV0({
    runId,
    bookId,
    chapter,
    parentLaunchRecordHash: launch.recordHash,
    parentPlanRecordHash: plan.recordHash,
    harness,
  }));
  return ledger;
}

async function main() {
  let evaluateShadowGateV0;
  let runShadowHarnessV0;
  let buildShadowPlanTelemetryV0;
  let buildShadowCompileTelemetryV0;
  let shadowHarnessFixtureInputsV0;
  let shadowHarnessMustFailFixtureInputsV0;
  let SHADOW_HARNESS_FIXTURE_NOTE_V0;
  let WriterContextLaunchTelemetryLedgerV0;
  let buildWriterContextLaunchTelemetryV0;
  let sha256CanonicalJson;

  try {
    const core = await import("@muses/writing-core");
    evaluateShadowGateV0 = core.evaluateShadowGateV0;
    runShadowHarnessV0 = core.runShadowHarnessV0;
    buildShadowPlanTelemetryV0 = core.buildShadowPlanTelemetryV0;
    buildShadowCompileTelemetryV0 = core.buildShadowCompileTelemetryV0;
    shadowHarnessFixtureInputsV0 = core.shadowHarnessFixtureInputsV0;
    shadowHarnessMustFailFixtureInputsV0 = core.shadowHarnessMustFailFixtureInputsV0;
    SHADOW_HARNESS_FIXTURE_NOTE_V0 = core.SHADOW_HARNESS_FIXTURE_NOTE_V0;
    WriterContextLaunchTelemetryLedgerV0 = core.WriterContextLaunchTelemetryLedgerV0;
    buildWriterContextLaunchTelemetryV0 = core.buildWriterContextLaunchTelemetryV0;
    sha256CanonicalJson = core.sha256CanonicalJson;
  } catch {
    const gate = await loadDistOrSrc("../dist/context/shadow-gate-v0.js", "../src/context/shadow-gate-v0.ts");
    const harness = await loadDistOrSrc("../dist/context/shadow-harness-v0.js", "../src/context/shadow-harness-v0.ts");
    const fixtures = await loadDistOrSrc(
      "../dist/context/shadow-harness-fixtures-v0.js",
      "../src/context/shadow-harness-fixtures-v0.ts",
    );
    const launch = await loadDistOrSrc(
      "../dist/pipeline/writer-context-launch-v0.js",
      "../src/pipeline/writer-context-launch-v0.ts",
    );
    const canonical = await loadDistOrSrc("../dist/context/canonical-json.js", "../src/context/canonical-json.ts");
    evaluateShadowGateV0 = gate.evaluateShadowGateV0;
    runShadowHarnessV0 = harness.runShadowHarnessV0;
    buildShadowPlanTelemetryV0 = harness.buildShadowPlanTelemetryV0;
    buildShadowCompileTelemetryV0 = harness.buildShadowCompileTelemetryV0;
    shadowHarnessFixtureInputsV0 = fixtures.shadowHarnessFixtureInputsV0;
    shadowHarnessMustFailFixtureInputsV0 = fixtures.shadowHarnessMustFailFixtureInputsV0;
    SHADOW_HARNESS_FIXTURE_NOTE_V0 = fixtures.SHADOW_HARNESS_FIXTURE_NOTE_V0;
    WriterContextLaunchTelemetryLedgerV0 = launch.WriterContextLaunchTelemetryLedgerV0;
    buildWriterContextLaunchTelemetryV0 = launch.buildWriterContextLaunchTelemetryV0;
    sha256CanonicalJson = canonical.sha256CanonicalJson;
  }

  const deps = {
    WriterContextLaunchTelemetryLedgerV0,
    buildWriterContextLaunchTelemetryV0,
    buildShadowPlanTelemetryV0,
    buildShadowCompileTelemetryV0,
    sha256CanonicalJson,
  };

  const green = shadowHarnessFixtureInputsV0();
  const mustFail = shadowHarnessMustFailFixtureInputsV0();
  const greenReports = [];
  const mustFailReports = [];
  const greenFailures = [];

  let comparableGreenRuns = 0;
  for (const fixture of green) {
    const harness = runShadowHarnessV0(fixture.input);
    const ledger = appendDualRunLedger(deps, fixture, harness);
    const gate = evaluateShadowGateV0(ledger.list());
    comparableGreenRuns += gate.coverage.comparableDualRuns;
    greenReports.push({
      id: fixture.id,
      expectGateOk: true,
      gateOk: gate.ok,
      failures: gate.failures,
      coverage: gate.coverage,
      legacyBlocked: harness.legacyBlocked,
      v2Blocked: harness.v2Blocked,
      blockerCodes: harness.blockerCodes,
      isolationWriteCounts: harness.isolationWriteCounts,
      observedBoundaries: harness.authorityIsolation.observedBoundaries,
    });
    if (!gate.ok) {
      greenFailures.push(...gate.failures.map((f) => `${fixture.id}: ${f}`));
    }
  }
  // A green fixture that compared nothing is not a pass, even if no rule fired.
  if (comparableGreenRuns !== green.length) {
    greenFailures.push(
      `only ${comparableGreenRuns}/${green.length} green fixtures produced a comparable dual run`,
    );
  }

  let mustFailProofOk = true;
  for (const fixture of mustFail) {
    const harness = runShadowHarnessV0(fixture.input);
    const ledger = appendDualRunLedger(deps, fixture, harness);
    const gate = evaluateShadowGateV0(ledger.list());
    const provedFailure = gate.ok === false;
    mustFailReports.push({
      id: fixture.id,
      expectGateOk: false,
      gateOk: gate.ok,
      provedFailure,
      failures: gate.failures,
      legacyBlocked: harness.legacyBlocked,
      v2Blocked: harness.v2Blocked,
      blockerCodes: harness.blockerCodes,
    });
    if (!provedFailure) mustFailProofOk = false;
  }

  const ok = greenFailures.length === 0 && mustFailProofOk;
  const summary = {
    ok,
    validatesLiveShadowSession: false,
    fixtureNote: SHADOW_HARNESS_FIXTURE_NOTE_V0,
    liveShadowComparability: {
      comparableV2Runs: 0,
      totalRuns: 0,
      ratio: "0/0 sessions replayed here; measured 0% in pipeline.shadow-live-coverage.test.ts",
      blocker: "SHADOW_V2_FROZEN_INPUT_REQUIRES_ACCEPTED_CHAPTER_SPEC",
    },
    greenFixtureCount: green.length,
    comparableGreenRuns,
    mustFailFixtureCount: mustFail.length,
    green: greenReports,
    mustFail: mustFailReports,
    greenFailures,
    mustFailProofOk,
  };
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  process.exitCode = ok ? 0 : 1;
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
