# Task 20 Report — LegacyTagAdapter + stop-write chapterTag

Branch: `codex/wcc-task-20`  
Base: `6b143cca`

## Scope delivered

### 1. LegacyTagAdapter (display/telemetry only)

- `packages/writing-core/src/routing/legacy-tag-adapter.ts`
  - `deriveLegacyChapterTagFromRouteSignals()` — maps typed `narrativeFunctions` + chapter-scoped opening signals → `ChapterTag`
  - `resolveDisplayChapterTag()` — prefers derived tag, falls back to `storedLegacyTag` for old archives
  - `LEGACY_GOLDEN_OPENING_MAX_CHAPTER` (= 3) gates opening derivation
- Named exports from `packages/writing-core/src/index.ts:80-85` (`resolveDisplayChapterTag`, `deriveLegacyChapterTagFromRouteSignals`, input types only — no dead `deriveLegacyChapterTagFromExecutionContext`)
- Unit tests: `packages/writing-core/src/routing/legacy-tag-adapter.test.ts` (**43 cases total**, including **22 import-guard cases**)
  - Predicate matrix, early-chapter opening gating, late-chapter REVERSAL + opening-contract → `climax`
  - Import guard: `routing/*`, `pipeline/pipeline.ts`, `pipeline/agent-dispatcher.ts`, `context/*.ts` (non-test)

**Derivation priority (display only):**

1. `isGoldenOpening` or opening-contract ref/id **only when `chapterNumber` ≤ 3** → `opening`
2. `REVERSAL`, or `ESCALATION+PAYOFF`, or `REVEAL+PAYOFF` → `climax`
3. `PAYOFF` / `RECOVERY` → `aftermath`
4. lone `TRANSITION` → `transit`
5. `HOOK` / `SETUP` / `ESCALATION` / `REVEAL` / mixed `TRANSITION+*` → `buildup`
6. non-empty but unmatched function sets → `undefined` (falls through to stored legacy tag)
7. **`filler` is not derivable from typed signals** — it can only appear via legacy `storedLegacyTag` fallback (e.g. old archives with non-enum tags like `"rising"`)

### 2. Stop writing `chapterTag` (new artifacts)

| Location | Change |
|---|---|
| `packages/writing-agents/src/planner.ts:229-245` | Legacy frontmatter tolerated read-only; no `chapterTag` in output |
| `packages/writing-agents/src/planner-chapter-spec-v2.ts` | Already stop-write clean |
| `packages/writing-core/src/outline/outline-migration.ts:485-486` | `convertPlannerOutputToPlan` no longer copies planner tag |
| `packages/writing-core/src/outline/outline-bridge.ts:41` | **Read-only pass-through** of *existing* `plan.chapterTag` into staged outline (inert display metadata — not fabricated) |
| `packages/writing-core/src/outline/outline-migration.ts:315,456` | **Preserved** — legacy migration inert stored strings |
| `packages/desktop/main/ipc/session-handlers.ts:4219-4241,4333-4338` | Staging / outline plan frontmatter no longer writes fresh tag |

### 3. IPC/UI adapter routing

| Location | Change |
|---|---|
| `pipeline-handlers.ts:4454-4482` | `resolvePlannerDisplayChapterTag` / `resolveStagedDisplayChapterTag` pass authoritative run `chapterNumber` |
| `pipeline-handlers.ts:4481-4493` | `stagedPlanTranscriptText` derives tag for display transcript |
| `pipeline-handlers.ts:7478-7485` | `activeRun.tag` refreshed post-planning from adapter |
| `pipeline-handlers.ts:8747-8760` | `auditChapter` uses `ChapterTagSchema.safeParse` — non-enum stored strings omitted from auditor input |
| `pipeline-handlers.ts:2110` | `pipeline:status` surfaces adapter-derived `activeRun.tag` |

**Known display quirk:** fresh-run staged-plan synthesis (`pipeline-handlers.ts:7450-7461`) builds frontmatter without `chapterTag`; display tag comes from adapter + `staged.chapterTag` stored fallback. Resume/rehydrate paths may lack planner frontmatter to derive from — stored outline tag pass-through (`outline-bridge.ts:41`) covers pre-Task-20 outline plans.

UI readers (`LogsContext`, `PlanCards`, `plan-memo`, `ChapterPanel`) unchanged — consume stored transcript/frontmatter.

## Open scope — archive `input.tag` persistence (deferred)

Spec §9.2 step 5 ("停止写新 chapterTag") is **not fully satisfied** on this branch. Caller/UI-supplied `input.tag` is still persisted into run archives and replayed on recovery. **Not code-fixed this round** — recovery-area lines are actively rewritten on main; fix deferred to avoid rebase conflicts.

| File:line | Behavior |
|---|---|
| `pipeline-handlers.ts:2514` | `activeRun.tag = input.tag ?? null` on fresh run |
| `pipeline-handlers.ts:2539` | `RunRecorder` constructed with `{ tag: input.tag }` |
| `run-recorder.ts:160,441,484,524,556` | Tag written into run meta / archive events |
| `pipeline-handlers.ts:6951,6985,7010` | Tag re-persisted on recovery relaunch |
| `pipeline-handlers.ts:7041` | Recovered run feeds `runInput.tag` back into handlers |
| Derived tag in plan transcript | Adapter-derived tag still lands in archived plan transcript text |

Follow-up: stop persisting `input.tag` into archive authority once recovery worker lands; derive display tag exclusively at read time via adapter.

## Fix round (review NOT PASS → addressed)

| Severity | Item | Fix |
|---|---|---|
| Critical | `pipeline-handlers.reaudit.test.ts:5529` asserted removed `chapterTag` frontmatter | Dropped `chapterTag` from `toMatchObject` (`:5525-5530`) |
| Important | Archive `input.tag` write path | Documented in **Open scope** above — no code change |
| Minor 1 | Opening precedence unscoped | `legacy-tag-adapter.ts:27-48,59-61` — gate on `chapterNumber ≤ 3`; tests for ch.50 + opening contract → `climax` |
| Minor 2 | Dead `transit`/`filler` branches | Removed; `TRANSITION+*` → `buildup` via unified `buildupSignals`; unmatched → `undefined` |
| Minor 3 | Import guard too narrow | Guard now scans `routing/*`, `pipeline/pipeline.ts`, `agent-dispatcher.ts`, `context/*.ts` |
| Minor 4 | `as ChapterTag` cast | `ChapterTagSchema.safeParse` at `pipeline-handlers.ts:8749-8758` |
| Minor 5 | Lost stored-tag display on outline promote | Restored read-only pass-through `outline-bridge.ts:41`; tests in `outline-stop-write.test.ts`, `outline-bridge.test.ts` |
| Minor 6 | Report + dead API | Named exports `index.ts:80-85`; removed `deriveLegacyChapterTagFromExecutionContext`; fingerprint refreshed |

### Reaudit staged-plan test verification

```
pnpm --filter @muses/desktop test -- --run main/ipc/pipeline-handlers.reaudit.test.ts \
  -t "fresh run with a staged outline skips the planner via skipPlanning and uses the memo"
```

**Result:** fails at `pipeline-handlers.ts:2533` — `writerContextHostLaunchMode is not a function` (pre-existing launch/recovery baseline mock gap). **`chapterTag: 'opening'` assertion removed**; test no longer contradicts stop-write frontmatter shape once baseline is fixed.

## Commits

| Hash | Title |
|---|---|
| `2be6c6e9` | feat: add LegacyTagAdapter for display-only chapterTag derivation |
| `b8d7831f` | fix: stop writing chapterTag in planner and outline propagation |
| `e0a95ea3` | fix: route desktop IPC chapterTag reads through LegacyTagAdapter |
| `88f9edc7` | docs: add Task 20 LegacyTagAdapter implementation report |
| `746628e0` | fix: tighten LegacyTagAdapter and extend import guard |
| `039c3fae` | fix: restore stored chapterTag pass-through for outline display |
| `ed5c58e2` | fix: address Task 20 review findings in desktop IPC |
| `714d42c6` | docs: update Task 20 report with fix round and open scope |
| `58210375` | fix: prefer authoritative chapter for display tag |
| `ce75c50f` | docs: polish Task 20 report after re-review PASS |

## Micro polish (re-review PASS)

| Item | Fix |
|---|---|
| Doc filler + guard counts + commit hash | `task-20-report.md` mapping §7; guard **22 cases / 43 total**; hash `714d42c6` |
| NEW-1 authoritative chapter | `planner-display-chapter-tag.ts` — `authoritativeChapterNumber` preferred over frontmatter (`:11-13`); call site `pipeline-handlers.ts:7482-7487` passes `input.chapter`; test `planner-display-chapter-tag.test.ts` |

## Gate results (micro polish)

| Gate | Result |
|---|---|
| `legacy-tag-adapter.test.ts` | **43 passed** (22 import-guard cases) |
| `planner-display-chapter-tag.test.ts` | **1 passed** |
| `pnpm --filter @muses/writing-core typecheck` | **pass** |
| `pnpm --filter @muses/desktop typecheck` | **pass** |

## Gate results (fix round)

| Gate | Result |
|---|---|
| `legacy-tag-adapter.test.ts` | **43 passed** |
| `outline-stop-write.test.ts` | **3 passed** |
| `outline-bridge.test.ts` | **18 passed** |
| `planner.test.ts` | **25 passed** |
| reaudit staged-plan case | **baseline fail** (`writerContextHostLaunchMode`); `chapterTag` assertion gone |
| `pnpm -r typecheck` | **7/7 pass** |
| `pnpm --filter @muses/writing-core build` | **pass** (fingerprint verified) |

## Deviations

- Scoping memo missing at base SHA; consumer inventory via `rg chapterTag`.
- Tag mapping inferred from `ChapterTagSchema` + §9.1; opening gated to ch.1–3 (not unscoped opening-contract presence).
- RoutePlan does not carry tag semantics; adapter reads typed route signals.

## Out of scope (untouched)

Shadow harness (T21), legacy renderer (T22), Composer retirement (T23), default mode flip (T24), launch-mode / recovery / journal / archive authority code paths.
