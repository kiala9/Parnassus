# Task 21 report — Shadow harness v0

## Status

Implemented and committed on `codex/wcc-task-21` (base `1812c399`). Tree left clean after report commit.

## Design decisions

### Telemetry stage: new `SHADOW_COMPILE` (not bloating `SHADOW_PLAN`)

Chose a distinct `SHADOW_COMPILE` stage over extending `SHADOW_PLAN` fields in-place:

1. Launch telemetry ledger keys are write-once on `(runId, chapter, stage)`. Planner emit happens before dual-run compile inputs are always available; a later compile comparison cannot rewrite `SHADOW_PLAN`.
2. `SHADOW_PLAN` already reserved `compileHash` for planner-era diagnostics; compile comparison needs `legacyPromptHash`, `v2BundleHash`, `routePlanDiff`, and `blockerCodes` as a closed dual-run record.
3. Lower friction for CI: the gate runner builds `LAUNCH` + `SHADOW_PLAN` + `SHADOW_COMPILE` from fixtures without requiring a live Pipeline plan().

`emitShadowPlannerTelemetry` was still extended (not a parallel emit path): it keeps emitting `SHADOW_PLAN`, and when optional shadow-compile fields are supplied it also emits `SHADOW_COMPILE`. Live `plan()` currently emits plan-only telemetry; fixture/CI dual-run fills `SHADOW_COMPILE`.

### Authority / side-effect fencing

Shadow results never enter acceptance:

- Structural (unchanged): SHADOW mode does not accept/persist ChapterSpec candidates (`pipeline.ts` plan path still skips acceptance without a formal owner).
- Telemetry: removed the always-on `SHADOW_AUTHORITY_DISABLED_V0` blocker from `SHADOW_PLAN` (that code now fails the gate by design). Authority fencing is structural, not a telemetry blocker.
- Dry-run: `dryRunMaterializeWriterContextForShadowV0` runs `compileContextV0` + in-memory execution/bundle identity only. It never calls CAS `compareAndSetAbsent`, never publishes an ExecutionManifest READY, never mints launch genesis/authority, and never mutates run state. Side-effect counters are hard-zeroed and asserted in tests.

### Legacy vs v2 required-ref comparison

Both sides hash the admission-universe **entity/ref id set** (`sha256CanonicalJson(sorted ids)`), not Phase-1 receipt framing hashes, so empty/scalar dual-run fixtures can compare apples-to-apples.

## Per-scope implementation

| Scope item | Where |
|---|---|
| Harness module | `packages/writing-core/src/context/shadow-harness-v0.ts` — `compileLegacyShadowHashChainV0` (:176), `dryRunMaterializeWriterContextForShadowV0` (:269), `runShadowHarnessV0` (:417), `buildShadowCompileTelemetryV0` (:452) |
| Telemetry stage | `packages/writing-contracts/src/writer-context-launch.ts` — stage enum + `WriterContextShadowCompileTelemetryV0Schema` (:44, :122–132, union :179) |
| Emit path | `packages/writing-core/src/pipeline/pipeline.ts` — `emitShadowPlannerTelemetry` (:4327) extended; call site at `plan()` (:4790) |
| Pass/fail gate | `packages/writing-core/src/context/shadow-gate-v0.ts` — `evaluateShadowGateV0` (:81) fail-closed |
| Fixtures | `packages/writing-core/src/context/shadow-harness-fixtures-v0.ts` — `shadowHarnessFixtureInputsV0` (:249): Phase-1 empty + Task 17 empty/scalar. **No desensitized real outline snapshots (noted as future work).** |
| CI gate runner | `packages/writing-core/scripts/run-shadow-harness-gate-v0.mjs` + `package.json` script `gate:shadow-harness-v0` |
| Public surface | `packages/writing-core/src/index.ts` exports gate/harness/fixtures + ledger helpers; fingerprint refreshed to `sha256:96e3ebfbbcb3519d153ead2d8d9e1828d0999473b78db49cedd0f3b83bcf024d` |

## Commits

1. `ff68ede8` — `feat(contracts): add SHADOW_COMPILE launch telemetry stage`
2. `0d52179c` — `feat(core): add fail-closed shadow harness gate evaluator`
3. `4b6423d7` — `feat(core): add shadow harness v0 dual-run dry compile path`
4. `62f94d04` — `feat(core): wire shadow compile telemetry emit and CI gate runner`
5. (this) docs report commit

## Gate / verification results

### Focused tests

- `@muses/writing-contracts` `writer-context-launch.test.ts` — **4/4 PASS**
- `@muses/writing-core` shadow gate + harness + launch-mode — **31/31 PASS**
  - `shadow-gate-v0.test.ts` 10
  - `shadow-harness-v0.test.ts` 5
  - `pipeline.writer-context-launch-mode.test.ts` 16

### Shadow CI gate script

`pnpm --filter @muses/writing-core gate:shadow-harness-v0` → **PASS**

- `ok: true`
- `fixtureCount: 3`
- `telemetryRecords: 9` (3 fixtures × LAUNCH/SHADOW_PLAN/SHADOW_COMPILE)
- `failures: []`
- All three fixtures: `legacyBlocked=false`, `v2Blocked=false`, sideEffects all zeros

### Typecheck / fingerprint

- Touched packages typecheck PASS (`writing-contracts`, `writing-core`)
- `pnpm -r typecheck` PASS after building workspace package dists in this fresh worktree
- Surface projector fingerprint verify PASS after `--write`

## Deviations / scope notes

1. **Live Pipeline plan() does not yet auto-run dual compile.** `emitShadowPlannerTelemetry` accepts optional compile fields, but `plan()` still calls it without harness inputs (planner-time frozen v2 materialization inputs are not installed under SHADOW). CI/fixture dual-run is the v0 gate authority. Full Pipeline-attached dual-run can land when SHADOW gains a safe frozen-input source without minting formal persistence.
2. **Dry-run does not invoke `WriterContextMaterializerV0.materializeWriterContext`.** That class requires Pipeline construction authority and store backends. The dry-run mirrors its compile→route→bundle-hash chain in-process without stores, which better guarantees no READY/archive writes.
3. **CompilationKey in dry-run uses a shadow digest stand-in** for dependency-set slots (stable for bundle identity hashing). Exact production CompilationKey evidence reconstruction remains owned by the materializer.
4. **Desensitized real outline snapshots** are explicitly out of v0 fixtures (future work), matching the task note.
5. Did not touch launch-authority journal / fs-run-archive-store / recovery / legacy-tag-adapter / default launch mode.

## Possible mis-specification signals

- Spec §10.4 says shadow may dual-write telemetry but must not dual-read authority; the prior placeholder `SHADOW_AUTHORITY_DISABLED_V0` on every SHADOW_PLAN would have made the proposed gate permanently fail. Treating authority fencing as structural (non-acceptance) and removing that blocker is required for any green gate.
- “Extend `emitShadowPlannerTelemetry`” + “dual-run given pinned Planner output and run inputs” sits awkwardly at `plan()` time under SHADOW (no formal runtime root). Fixture/CI dual-run is the workable v0 seam; Pipeline auto dual-run needs a follow-up once frozen inputs can be built without formal canary install.
