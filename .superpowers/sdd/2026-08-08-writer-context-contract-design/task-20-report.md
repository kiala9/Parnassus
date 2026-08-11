# Task 20 Report — LegacyTagAdapter + stop-write chapterTag

Branch: `codex/wcc-task-20`  
Base: `6b143cca`

## Scope delivered

### 1. LegacyTagAdapter (display/telemetry only)

- `packages/writing-core/src/routing/legacy-tag-adapter.ts`
  - `deriveLegacyChapterTagFromRouteSignals()` — maps typed `narrativeFunctions` + opening signals → `ChapterTag`
  - `deriveLegacyChapterTagFromExecutionContext()` — thin wrapper over route signals
  - `resolveDisplayChapterTag()` — prefers derived tag, falls back to `storedLegacyTag` for old archives
- Exported from `packages/writing-core/src/index.ts`
- Unit tests: `packages/writing-core/src/routing/legacy-tag-adapter.test.ts` (23 tests)
  - Predicate combination matrix, golden-opening/opening-contract precedence, stored fallback
  - Import guard: routing modules + `agent-dispatcher.ts` must not import the adapter

**Derivation priority (display only):**

1. `openingContractRef` / `openingContractId` / `isGoldenOpening` → `opening`
2. `REVERSAL`, or `ESCALATION+PAYOFF`, or `REVEAL+PAYOFF` → `climax`
3. `PAYOFF` / `RECOVERY` → `aftermath`
4. lone `TRANSITION` → `transit`
5. `HOOK` / `SETUP` / `ESCALATION` / `REVEAL` → `buildup`
6. other non-empty function sets → `filler`

### 2. Stop writing `chapterTag`

| Location | Change |
|---|---|
| `packages/writing-agents/src/planner.ts:229-245` | Still parses legacy frontmatter; no longer writes `chapterTag` into `PlannerOutput.frontmatter` |
| `packages/writing-agents/src/planner-chapter-spec-v2.ts` | Already stop-write clean (no `chapterTag` in V2 frontmatter) |
| `packages/writing-core/src/outline/outline-bridge.ts:40-41` | `convertPlanToStagedOutline` no longer copies `plan.chapterTag` |
| `packages/writing-core/src/outline/outline-migration.ts:485-486` | `convertPlannerOutputToPlan` no longer copies planner `chapterTag` |
| `packages/writing-core/src/outline/outline-migration.ts:315,456` | **Preserved** — legacy migration keeps inert stored strings (`label` / `convertStagedOutlineToPlan`) |
| `packages/desktop/main/ipc/session-handlers.ts:4223-4241,4336-4338` | Staging / outline plan frontmatter no longer writes `chapterTag` |

Regression tests: `packages/writing-core/src/outline/outline-stop-write.test.ts`, `packages/writing-agents/src/planner.test.ts` (legacy read tolerance).

### 3. IPC/UI adapter routing

| Location | Change |
|---|---|
| `packages/desktop/main/ipc/pipeline-handlers.ts` | `resolvePlannerDisplayChapterTag` / `resolveStagedDisplayChapterTag`; `stagedPlanTranscriptText` derives tag; `auditChapter` takes adapter-resolved `displayChapterTag`; `activeRun.tag` refreshed after planning |
| `packages/desktop/main/ipc/pipeline-handlers.ts:2110` | `pipeline:status` continues to surface `activeRun.tag` (now adapter-derived post-planning) |

UI readers (`LogsContext`, `PlanCards`, `plan-memo`, `ChapterPanel`) unchanged — they already consume stored transcript/frontmatter strings; new runs no longer persist fresh tags, but adapter-derived transcript text keeps PlanCards working when typed signals exist.

### 4. Surface projector fingerprint

- `packages/writing-core/src/context/surface-projector-source-fingerprint-v0.ts` refreshed after `index.ts` export addition.

## Commits

| Hash | Title |
|---|---|
| `2be6c6e9` | feat: add LegacyTagAdapter for display-only chapterTag derivation |
| `b8d7831f` | fix: stop writing chapterTag in planner and outline propagation |
| `e0a95ea3` | fix: route desktop IPC chapterTag reads through LegacyTagAdapter |
| `b7ebd4f4` | docs: add Task 20 LegacyTagAdapter implementation report |

## Gate results

| Gate | Result |
|---|---|
| `pnpm --filter @muses/writing-core test` (focused) | **25 passed** (`legacy-tag-adapter` 23 + `outline-stop-write` 2) |
| `pnpm --filter @muses/writing-agents test` (focused) | **25 passed** (`planner.test.ts`) |
| `pnpm -r typecheck` | **pass** (7/7 workspace packages) |
| `pnpm -r build` | **pass** |
| Known baseline failures | Not re-run full core suite; `outline-migration.test.ts` unreadable-text case still fails on Windows (pre-existing baseline) |

## Deviations

- **Scoping memo missing** at `.superpowers/sdd/.../task-20-scoping-memo.md` (not in repo at base SHA). Consumer inventory re-verified via `rg chapterTag` on worktree.
- **Tag derivation table** inferred from spec §9.1 narrative functions + `ChapterTagSchema` comments; no explicit mapping table existed in spec. Golden test case #16 (`legacy tag=buildup` vs `HOOK+SETUP` + `openingContractRef`) informed opening-contract precedence over narrative functions.
- **RoutePlan** does not carry tag semantics directly; adapter inputs are `ChapterExecutionContext` / `TypedRouteSignalsV0` predicates, not `RoutePlan.decisions`.

## Out of scope (untouched)

Shadow harness (T21), legacy renderer (T22), Composer retirement (T23), default mode flip (T24), launch-mode / recovery / journal / archive authority files.

## Follow-ups / scope questions

- Desktop renderer could import `resolveDisplayChapterTag` for `ChapterPanel` / `PlanCards` when execution context becomes available client-side (currently still reads stored frontmatter — fine for old archives).
- `pipeline.beginChapter(chapter, input.tag)` still accepts user override tag for pipeline internal state; not removed (brief did not require removing user override path).
