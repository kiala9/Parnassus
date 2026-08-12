# Task 21 report — Shadow harness v0 (round 3: measured evidence)

## Status

Round 3 on `codex/wcc-task-21`, base `dd93f3ab`. Addresses the reviewer's single root cause across both prior
rejections: **self-reported constants standing in for measured evidence**.

Round 3 rule applied everywhere: *a value that was not measured is represented as unknown/unavailable and FAILS the
gate; it is never defaulted to the safe-looking value.* One consequence is that the live SHADOW path — which round 2
reported as clean — now **fails the gate**, because it cannot produce a comparable v2 result. That is the honest
result, not a regression.

## Verdict per item

| # | Item | Verdict |
|---|---|---|
| 1 | Live SHADOW comparable v2 result | **NOT DONE — architecturally blocked.** Blocker + minimal change below. Legacy side of item 1 **is** done (real Composer inputs). Measured: **0/3 live runs comparable**, and the gate now refuses that ledger. |
| 2 | `authorityIsolation` measured | **DONE.** Tri-state observations derived from instrumentation; positive-control tests flip each field and fail the gate. |
| 3 | Sinks wired to real boundaries | **DONE.** Fixtures instrument the real in-memory stores; live SHADOW watches the real Pipeline state. |
| 4 | Legacy route fingerprint | **DONE.** Fake fingerprint deleted; real legacy `RoutePlan` captured and compared, with a `routeFingerprintCompared` flag so "not compared" cannot read as "compared and equal". |
| 5 | Deleted `SHADOW_AUTHORITY_DISABLED_V0` assertion | **DONE.** Equivalent assertion restored under the new evidence scheme. |

---

## 1. Live SHADOW comparable v2 result — NOT DONE (blocked), reported honestly

### Measured result

**0 of 3 live SHADOW runs (0%) produce a comparable v2 result. 3 of 3 produce a comparable, real legacy result.**

Verified by `packages/writing-core/src/pipeline/pipeline.shadow-live-coverage.test.ts` — a new test that drives three
real `Pipeline.plan()` calls in `SHADOW` mode against a shared `EventBus`, collects the `SHADOW_COMPILE` ledger, and
counts comparability instead of asserting it:

- `:103-123` — counts `v2Comparability === "COMPARED"` (0) and `legacyComparability === "COMPARED"` (3), and asserts
  every record carries `SHADOW_V2_FROZEN_INPUT_REQUIRES_ACCEPTED_CHAPTER_SPEC` with `v2BundleHash === null`.
- `:161-174` — feeds the same live ledger to `evaluateShadowGateV0` and asserts **`gate.ok === false`** with coverage
  `{ comparableDualRuns: 0, v2UnavailableRuns: 3, totalDualRuns: 3 }`. The live path does not print ok.

### What blocks it

A frozen v2 materialization input is reachable only through an **accepted** ChapterSpec, and acceptance is authority:

- `pipeline.ts:2776-2777` — `buildPipelineFrozenInput(chapterSpecId)` starts with
  `loadPipelineAcceptedChapterSpec(chapterSpecId)`.
- `pipeline.ts:2691-2697` — that loader goes through `activeFormalCapabilityView().chapterSpecOwner.loadAcceptedArtifact`,
  and `:3090-3101` admits the formal capability only under `FORMAL_CANARY`.
- `pipeline.ts:2776` sits **inside** `installWriterContextFormalRuntime`, whose body only runs when a
  `writerContextRuntimeRootDir` exists (`:2725`) and which is assigned only for `FORMAL_CANARY` (`:2978`). It also
  issues formal chain persistence (`:2728`) and filesystem artifact-commit persistence (`:2685-2690`) as part of the
  same closure — construction and authority installation are one unit.
- `pipeline.ts:2979-2987` — a `SHADOW` Pipeline that is even *handed* the formal dependencies throws
  `CONTRACT_EDGE_MISMATCH: formal dependencies cannot authorize LEGACY or SHADOW`. So under SHADOW the closure that
  builds the frozen input does not exist at all.

The suggested "reuse the FORMAL_CANARY input-construction path in a dry/no-authority mode" is therefore not a wiring
change on this branch: the input constructor is defined inside the authority-installing closure and its first step
reads an artifact that only acceptance can produce.

### Minimal architectural change required

1. Extract frozen-input construction out of `installWriterContextFormalRuntime` into a pure builder that takes
   `(acceptedChapterSpec, routeAuthority, codexEntry, readerState, ledgerBases)` and returns
   `FrozenWriterContextMaterializationInputV0`. Today those are closure captures; this is the bulk of the work.
2. Introduce an **unaccepted** ChapterSpec projection — a candidate spec good enough to build a frozen input but which
   never enters acceptance, is never journaled, and mints no revision. Without this, SHADOW has no `accepted.artifact`
   to feed step 1, and the alternative (accepting under SHADOW) is exactly the authority grant §10.4 forbids.
3. Give SHADOW an in-memory, non-persisting store set (CAS / manifest / artifact-commit) so the builder's reader-state
   and ledger-base reads resolve without a runtime root, and relax `:2979-2987` to admit that store set while still
   rejecting the filesystem one.

That is a Task-20-sized change to the formal runtime's construction boundary, not a Task 21 wiring fix.

### Descope proposal

Task 21 delivers: real legacy compile inputs, measured isolation, a real route comparison, and a fail-closed gate whose
coverage numbers are honest — including **refusing** the live ledger while v2 is unavailable. The live comparable dual
run should move to a follow-up task that owns the three changes above. Nothing here silently reports success in the
meantime: live SHADOW carries `SHADOW_V2_FROZEN_INPUT_REQUIRES_ACCEPTED_CHAPTER_SPEC`
(`pipeline.ts:4477-4488`) and the gate fails on it (`shadow-gate-v0.ts:141`).

### What IS done in item 1: the legacy side is real

- `pipeline.ts:4374-4405` — `liveShadowLegacyComposerInputV0` builds the legacy side from
  `enrichComposerInputWithCodex` plus real `state`, real codex entries, real read model, and the chapter's real
  `outlineCodexEntryIds`. No empty state, no fixed budget.
- `shadow-harness-v0.ts:382` — `compileLegacyShadowHashChainV0` hashes the actual Composer chain.
- Parity is **measured**, not asserted: `packages/writing-agents/src/composer.shadow-parity.test.ts` runs a real
  `ComposerAgent` over four input shapes (no codex / optional lane / required lane / both) and asserts the harness
  reproduces `compiledHash`, `writerCodexContextHash` and `phase1RequiredProjectionSetHash` exactly, and that the
  harness records `UNRESOLVED_REF` precisely where ComposerAgent throws.
- Reproducibility of the live hash is checked by recomputing it from the Pipeline's own runtime state
  (`pipeline.shadow-live-coverage.test.ts:125-147`), and a seeded-codex variant (`:149-159`) proves the hash tracks
  real book content instead of being a constant.

---

## 2. `authorityIsolation` is now measured

- Contracts `writer-context-launch.ts:142-180` — the five booleans are gone. Each boundary is
  `WriterContextShadowIsolationObservationV0` = `NO_WRITE_OBSERVED | WRITE_OBSERVED | UNOBSERVED`, plus
  `observedBoundaries: string[]` naming what was actually instrumented. `UNOBSERVED` is the value for a boundary
  nothing bound, and the gate treats it exactly as harshly as an observed write.
- Harness `shadow-harness-v0.ts:85-166` — `ShadowIsolationProbeV0` / `createShadowIsolationProbeV0`. `instrument()`
  registers a bound boundary; `watch()` snapshots serializable state at open and reports any later change as a write;
  `observe()` derives the tri-state. `shadow-harness-v0.ts:644-659` builds the telemetry purely from `probe.observe()`
  — no literal in the object.
- Gate `shadow-gate-v0.ts:55-70` — a field that is not `NO_WRITE_OBSERVED` fails, with distinct messages
  (`observed a forbidden write` vs `was never instrumented (unmeasured)`).
- Positive controls (the check that used to pass vacuously):
  - `shadow-harness-v0.test.ts:361-401` — writing through the instrumented ARCHIVE / READY_MANIFEST / AUTHORITY_MINT
    boundary flips the corresponding field to `WRITE_OBSERVED`, raises `SHADOW_SIDE_EFFECT_VIOLATION_V0`, and the gate
    fails.
  - `:403-415` — mutating watched run state flips `runStateMutation` with **no** `noteWrite` call, proving the watch
    observes rather than trusts.
  - `:346-359` — a partially instrumented run leaves `authorityMint` `UNOBSERVED` and fails the gate.
  - `writer-context-launch.test.ts:112-161` (contracts) — the pre-rework shape (`archiveWrite: false`,
    `archiveWritten: false`) no longer parses; "trust me, no write" is now unrepresentable.

## 3. Sinks wired to real boundaries

- Fixtures: `shadow-harness-fixtures-v0.ts` — `instrumentShadowFixtureInputV0` wraps the real
  `InMemoryContentCasBackendV0`, `InMemoryExecutionManifestStoreV0` and `InMemoryArtifactCommitStoreV0` with
  `instrumentShadowWriteBoundaryV0` (`shadow-harness-v0.ts:168-190`), and the **wrapped** objects are the ones handed
  to the production materializer. The spies are no longer unused locals.
- Live: `pipeline.ts:4347-4367` — `openShadowIsolationWindowV0` watches the actual Pipeline surfaces for the whole
  `plan()` span: chapter-spec receipts, ready writer context + runtime installation, `archiveStore.list()`, formal
  persistence/capability handles, and `this.state`. Opened at `:4942` and passed through `:4951`.
- Measured, not claimed: live runs report all five boundaries in `observedBoundaries`
  (`pipeline.shadow-live-coverage.test.ts:176-184`), and the gate runner prints per-fixture
  `isolationWriteCounts` + `observedBoundaries`.
- Scope note (honest limit): the live window attests to the `plan()` span only, and to the boundaries named above. It
  does not attest to the rest of the run; that is stated in the code comment at `pipeline.ts:4338-4346`.

## 4. Legacy route fingerprint

The fake `{ owner: "router-config", chapter }` hash is deleted.

- `shadow-harness-v0.ts:629-642` — `legacyRouteFingerprint` is computed only from a supplied real `legacyRoutePlan`,
  otherwise `null`. When both sides exist, per-agent decisions are diffed and mismatches raise
  `LEGACY_V2_ROUTE_DIVERGENCE:<agent>`.
- Contracts `writer-context-launch.ts:121-137` — both fingerprints are nullable and a separate
  `routeFingerprintCompared: boolean` records whether a diff actually happened, so "not compared" can never read as
  "compared and equal".
- Live source: `pipeline.ts:4429-4451` — `liveShadowLegacyRoutePlanV0` captures real decisions from the live Router
  (`captureRoutes` + override), and returns `undefined` on failure rather than synthesizing one.
- Coverage is reported, not assumed: `shadow-gate-v0.ts:236-286` counts `routeFingerprintComparedRuns`. Fixtures
  currently supply no legacy route plan, so the gate runner honestly prints `routeFingerprintComparedRuns: 0` for them.
  The comparison itself is covered by `shadow-harness-v0.test.ts:484-509` (agreeing plan → compared; diverging writer
  route → `LEGACY_V2_ROUTE_DIVERGENCE:writer`).

## 5. Restored assertion

`shadow-harness-v0.test.ts:417-433` — "keeps the SHADOW-never-gains-authority assertion the deleted marker test used to
make": all five boundaries must be `NO_WRITE_OBSERVED`, no `SHADOW_SIDE_EFFECT_VIOLATION_V0`, gate green. Per the
reviewer's ruling the non-enforcing marker string is not restored; the safety claim is now carried by evidence that
can actually fail (items 2-3), and this test is its gate-level assertion.

---

## Commits (round 3)

| SHA | Title |
|---|---|
| `dd57e7bf` | `feat(shadow): derive SHADOW isolation and comparability from measurement` |
| `7daaf9f9` | `feat(pipeline): feed live SHADOW real Composer inputs and a measured isolation window` |
| `0207e5b2` | `test(shadow): measure the claims the gate runner used to assume` |
| `99528808` | `chore(core): refresh surface projection registry golden` |
| `f1cce395` | `test(contracts): lock SHADOW isolation to measured observations` |
| (this) | docs: Task 21 report — round 3 verdicts |

## Gate results

| Gate | Result |
|---|---|
| `pnpm -r typecheck` (7 projects) | **PASS** |
| `@muses/writing-contracts` suite | **PASS** — 601 tests, 42 files |
| `@muses/writing-core` full suite | 2782 passed / 1 skipped / **9 failed** — all 9 inherited (below) |
| `@muses/writing-core` `src/context` + `src/pipeline` | 878 passed / 1 skipped / 8 failed (the inherited `stale-field-audit` 8) |
| `@muses/writing-agents` suite | 45/45 files pass, incl. new `composer.shadow-parity.test.ts` (5) — see runner note below |
| `gate:shadow-harness-v0` | **PASS** — `ok:true`, 3 green fixtures, `comparableGreenRuns:3`, 3 must-fail fixtures, `mustFailProofOk:true` |
| Surface fingerprint verify | **PASS** |
| Registry golden | **PASS** after refresh (see conflict flag) |

Gate runner now also fails closed if a "green" fixture is green without being comparable
(`comparableGreenRuns !== greenFixtureCount`), and prints a `liveShadowComparability` block stating the measured 0%
and the blocker code rather than leaving live coverage unmentioned.

### Residuals, attributed

- 8× `src/pipeline/stale-field-audit.test.ts` — **inherited.** Verified directly: checked out base `dd93f3ab`'s
  `pipeline.ts` into the tree and reran the file — the identical 8 test names fail at base and at HEAD. These are
  line-keyed allowlists that were already stale at base; my `pipeline.ts` additions shift line numbers but add no new
  failures.
- 1× `src/outline/outline-migration.test.ts` "wordCount 0 when unreadable" — **inherited**, Windows-specific.
- `@muses/writing-agents`: every one of the 45 test files reports pass, but the vitest process exits 1 at teardown
  with no summary line. **Inherited** — reproduced with my new test file excluded from the run, same behaviour. Not
  investigated further; it is not this task's file.

## Deviations and flags

1. **Item 1 is not done.** Live SHADOW yields 0/3 comparable v2 results, blocked as analysed above. The path is not
   left inert-but-green: the gate fails on it and the runner prints the 0%.
2. **Registry golden merge conflict — flagged.** The constant moved again this round, to
   `sha256:b006aa623fe73826b6f138d36f455a67b4673d00d80eda4930111ca17655ca1a`
   (`surface-projector-v0.test.ts:391`), because the source-set digest is part of registry identity and the contracts
   surface changed. A sibling branch is changing the same constant; expect a conflict and resolve by re-running the
   fingerprint `--write` plus the registry snapshot on the merge result rather than by picking a side.
3. Route fingerprint comparison is exercised by unit tests but **not** by the fixtures, so the gate runner reports
   `routeFingerprintComparedRuns: 0`. Left honest rather than backfilled with a synthesized legacy plan.
4. Isolation attests to the `plan()` span and the five named boundaries only (§3 scope note).
