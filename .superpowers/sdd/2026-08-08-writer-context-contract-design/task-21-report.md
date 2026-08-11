# Task 21 report — Shadow harness v0 (rework after NOT PASS)

## Status

Rework on `codex/wcc-task-21` (base `1812c399`) addressing independent review **5×P1 + 2×P2**. Tree left clean after this report commit.

## Verdict after rework

Harness now (1) runs on the live SHADOW `plan()` path and emits real `SHADOW_COMPILE`, (2) reuses production materializer pre-publish checks for v2 dry-run, (3) fail-closes on missing/contradictory ledger evidence, (4) genuinely diffs legacy-vs-v2 routing / typed-signal consistency, and (5) requires positive `authorityIsolation` evidence (preferred option).

## Per-finding fixes (file:line)

### [P1] 1. Live SHADOW dual-run
- `packages/writing-core/src/pipeline/pipeline.ts`
  - `runLiveShadowHarnessV0` (~4327): builds legacy hash-chain from planner output + empty Phase-1 compile input; v2 uses `kind:"UNAVAILABLE"` when formal frozen input is absent (SHADOW installs no formal runtime).
  - `emitShadowPlannerTelemetry` (~4385): **always** runs the harness and emits `SHADOW_PLAN` + `SHADOW_COMPILE` (via `buildShadowCompileTelemetryV0`).
  - `plan()` call site still invokes `emitShadowPlannerTelemetry(plannerInput, result)` — now produces `SHADOW_COMPILE`.
- Live SHADOW with legacy-only planner: `v2Blocked=true`, `blockerCodes=["INCOMPLETE_CONTEXT_CONTRACT"]`, `compileHash=null`, `authorityIsolation` all side-effect flags `false`.
- **Non-goal (explicit):** reconstructing a READY v2 frozen materializer input under live SHADOW without installing formal persistence. Gate runner sets `validatesLiveShadowSession:false` and does not claim to replay Electron SHADOW sessions.

### [P1] 2. Dry-run production parity
- `packages/writing-core/src/context/materialize-writer-context-v0.ts`
  - `assessWriterContextMaterializationDryRunV0` (~998): same repeatable-read / compile / scalar-shape / exact validator set / compilation-key / post-plan / bundle-envelope / pin-fence path as production materializer, **stops before any store write**.
- `packages/writing-core/src/context/shadow-harness-v0.ts` — `runShadowHarnessV0` calls that assessor (not a hand-built happy path).
- Regression: scalar fixture with `validators:[]` → shadow `INCOMPLETE_CONTEXT_CONTRACT` / `v2Blocked=true` (matches production). Covered in `shadow-harness-v0.test.ts` and must-fail fixture `fail-empty-validators-incomplete-contract`.

### [P1] 3. Gate fail-closed evidence
- `packages/writing-core/src/context/shadow-gate-v0.ts` — requires `SHADOW_PLAN`, bookId consistency across LAUNCH/PLAN/COMPILE, `compileHash === v2BundleHash` (incl. null↔null), `authorityIsolation` bound to plan identity, empty `blockerCodes` when unblocked, sourced codes when blocked, route/fingerprint ambiguity checks.
- Empirical reviewer ledgers (now tests):
  - (a) no `SHADOW_PLAN` + LAUNCH/COMPILE bookId mismatch → **FAIL**
  - (b) neither blocked + `INCOMPLETE_CONTEXT_CONTRACT` in codes → **FAIL**
  - (c) both blocked + empty `blockerCodes` → **FAIL**

### [P1] 4. Real routing divergence
- Harness compares typed-signal canonical post-plan (`deriveShadowPostPlanRoutePlanV0`) vs supplied derive; ignores → `POST_PLAN_IGNORES_TYPED_SIGNALS`.
- Cross-path required-ref set divergence → `REQUIRED_REF_SET_DIVERGENCE` + gate fail.
- Must-fail fixtures: `fail-postplan-ignores-typed-signals`, `fail-legacy-vs-v2-required-ref-divergence`, plus v2-only-blocked via empty validators.

### [P1] 5. Authority isolation (preferred)
- Contracts: `WriterContextShadowAuthorityIsolationV0Schema` + mandatory `authorityIsolation` on `SHADOW_COMPILE`.
- Harness emits isolation bound to `(bookId, runId, chapter, frozenInputHash, candidateHash)` with all write flags literal `false`.
- Gate **requires** isolation evidence; absence / unbound hashes / claimed writes → FAIL.
- Did **not** restore `SHADOW_AUTHORITY_DISABLED_V0` as a poison pill (preferred positive proof instead).
- Structural gates unchanged (no formal runtime under SHADOW; no ChapterSpec accept under SHADOW).
- Fail-on-write: publication sinks observed; non-zero sinks → `SHADOW_SIDE_EFFECT_VIOLATION_V0`.

### [P2] 6. Side-effect tests
- Tests pass real `publicationSinks` into harness and assert `result.sideEffects === sinks.counts()` (not a hardcoded constant). Sink write → violation path covered.

### [P2] 7. Registry golden + fingerprint
- Source fingerprint refreshed to `sha256:b22ee926c4b127e1e469dbd39637b076e0d016c010cf479aeb77ce3070abfba5`.
- Registry golden refreshed to `sha256:99bf177574f56e561002968dcc0b1448c889e6e9adb357d57ee074642209a0b2` in `surface-projector-v0.test.ts:391`.
- **Merge conflict flag:** reviewer/sibling expected `sha256:a9a76b2457e5b51128c893cacf7a2d89b1be705ad42d94d7b944c94df7570703`. On this branch the registry hash moved again because the source-set fingerprint is part of registry identity after our public-surface changes. Expect conflict on this constant at merge; resolve by re-running registry snapshot + fingerprint `--write` on the merge result.

## Authority-isolation option chosen

**Preferred:** mandatory `authorityIsolation` evidence on every `SHADOW_COMPILE`, gate-fail on absence. Feasible because dry-run + sinks already prove zero writes; marker restore would keep the gate's pass condition tied to a non-enforcing telemetry string.

## Commits (rework)

1. `1ac22fa3` — `feat(contracts): require shadow authorityIsolation and route fingerprints`
2. `f8f1d9b0` — `feat(core): extract production writer-context materializer dry-run`
3. `108eb5e6` — `feat(core): rework shadow harness for production parity and route diff`
4. `a00ebc78` — `fix(core): harden shadow gate fail-closed evidence checks`
5. `bbd3d788` — `feat(core): wire live SHADOW dual-run into plan telemetry`
6. `64899882` — `chore(core): refresh surface fingerprint and registry golden`
7. (this) docs report update

## Gate / verification results

### Focused

- `writer-context-launch.test.ts` — PASS
- `shadow-gate-v0.test.ts` — 14 PASS (incl. P1-3 a/b/c)
- `shadow-harness-v0.test.ts` — 8 PASS (incl. empty validators + sink instrumentation + must-fail fixtures)
- `pipeline.writer-context-launch-mode.test.ts` — 16 PASS (SHADOW now emits `SHADOW_COMPILE`)
- `surface-projector-v0` registry golden + fingerprint self-check — PASS

### Shadow CI gate runner

`pnpm --filter @muses/writing-core gate:shadow-harness-v0` → **PASS**

- `ok: true`
- `validatesLiveShadowSession: false`
- `greenFixtureCount: 3` / `mustFailFixtureCount: 3` / `mustFailProofOk: true`
- Must-fail proofs:
  - empty validators → v2-only-blocked (`INCOMPLETE_CONTEXT_CONTRACT`)
  - postPlan ignores typed signals → `POST_PLAN_IGNORES_TYPED_SIGNALS`
  - required-ref divergence → `REQUIRED_REF_SET_DIVERGENCE`

### Typecheck / fingerprint

- `pnpm -r typecheck` — PASS
- fingerprint verify + `--self-check` — PASS

### Full `@muses/writing-core` suite

- **2764 passed / 1 skipped / 9 failed**
- Residuals (inherited, not this branch):
  - 8× `stale-field-audit` (`rg` regex parse / allowlist — base `1812c399`)
  - 1× Windows `outline-migration` “wordCount 0 when unreadable”
- No additional failures attributed to Task 21 rework.

## Deviations

1. Live SHADOW v2 path is `UNAVAILABLE` (INCOMPLETE) until a reconstructible frozen input exists without formal persistence — documented non-goal; still emits real `SHADOW_COMPILE`.
2. Gate runner validates fixture dual-run evidence + must-fail proofs; does not claim live session replay (`validatesLiveShadowSession:false`).
3. Registry golden landed at `99bf177…` rather than reviewer-cited `a9a76b…` because fingerprint moved with this branch’s public surface; merge must recompute.
