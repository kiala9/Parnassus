#!/usr/bin/env node
/**
 * Shadow harness gate runner (Task 21).
 * Dependency-light Windows-friendly entry: builds fixture telemetry ledger,
 * evaluates evaluateShadowGateV0, exits 0 on pass / 1 on fail.
 *
 * Usage (from repo root or package):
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
    // Dev path: vitest/tsx not required — prefer built dist.
    try {
      return require(join(here, relSrc));
    } catch (error) {
      throw new Error(
        `Unable to load shadow harness modules. Build @muses/writing-core first.\n${String(error)}`,
      );
    }
  }
}

async function main() {
  // Prefer package public surface after build.
  let evaluateShadowGateV0;
  let runShadowHarnessV0;
  let buildShadowCompileTelemetryV0;
  let shadowHarnessFixtureInputsV0;
  let SHADOW_HARNESS_FIXTURE_NOTE_V0;
  let WriterContextLaunchTelemetryLedgerV0;
  let buildWriterContextLaunchTelemetryV0;
  let sha256CanonicalJson;

  try {
    const core = await import("@muses/writing-core");
    evaluateShadowGateV0 = core.evaluateShadowGateV0;
    runShadowHarnessV0 = core.runShadowHarnessV0;
    buildShadowCompileTelemetryV0 = core.buildShadowCompileTelemetryV0;
    shadowHarnessFixtureInputsV0 = core.shadowHarnessFixtureInputsV0;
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
    buildShadowCompileTelemetryV0 = harness.buildShadowCompileTelemetryV0;
    shadowHarnessFixtureInputsV0 = fixtures.shadowHarnessFixtureInputsV0;
    SHADOW_HARNESS_FIXTURE_NOTE_V0 = fixtures.SHADOW_HARNESS_FIXTURE_NOTE_V0;
    WriterContextLaunchTelemetryLedgerV0 = launch.WriterContextLaunchTelemetryLedgerV0;
    buildWriterContextLaunchTelemetryV0 = launch.buildWriterContextLaunchTelemetryV0;
    sha256CanonicalJson = canonical.sha256CanonicalJson;
  }

  const fixtures = shadowHarnessFixtureInputsV0();
  const ledger = new WriterContextLaunchTelemetryLedgerV0();
  const reports = [];

  for (const fixture of fixtures) {
    const harness = runShadowHarnessV0(fixture.input);
    const runId = fixture.input.v2.runId;
    const bookId = "shadow-harness-gate-v0";
    const chapter = 1;
    ledger.accept(buildWriterContextLaunchTelemetryV0({
      schemaVersion: "writer-context-launch-telemetry-v0",
      runId,
      bookId,
      chapter,
      stage: "LAUNCH",
      mode: "SHADOW",
      launchConfigHash: sha256CanonicalJson({ mode: "SHADOW", fixture: fixture.id }),
    }));
    ledger.accept(buildWriterContextLaunchTelemetryV0({
      schemaVersion: "writer-context-launch-telemetry-v0",
      runId,
      bookId,
      chapter,
      stage: "SHADOW_PLAN",
      mode: "SHADOW",
      frozenInputHash: sha256CanonicalJson({ fixture: fixture.id }),
      candidateHash: null,
      compileHash: harness.v2BundleHash,
      legacyOutputHash: harness.legacyPromptHash,
      blocker: null,
    }));
    ledger.accept(buildShadowCompileTelemetryV0({
      runId,
      bookId,
      chapter,
      harness,
    }));
    reports.push({
      id: fixture.id,
      legacyBlocked: harness.legacyBlocked,
      v2Blocked: harness.v2Blocked,
      v2BundleHash: harness.v2BundleHash,
      blockerCodes: harness.blockerCodes,
      sideEffects: harness.sideEffects,
    });
  }

  const gate = evaluateShadowGateV0(ledger.list());
  const summary = {
    ok: gate.ok,
    fixtureCount: fixtures.length,
    fixtureNote: SHADOW_HARNESS_FIXTURE_NOTE_V0,
    fixtures: reports,
    failures: gate.failures,
    telemetryRecords: ledger.list().length,
  };
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  process.exitCode = gate.ok ? 0 : 1;
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
