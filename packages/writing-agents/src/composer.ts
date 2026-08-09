/**
 * ComposerAgent — deterministic context assembly. NO LLM CALL.
 *
 * Takes the planner output + current RuntimeState and selects the
 * relevant slices (recent summaries, active hooks, current characters)
 * for the Writer. The selection logic is intentionally simple in P0:
 *   - last N chapter summaries
 *   - hooks referenced in plan.threadRefs (plus stale promoted ones)
 *   - characters mentioned in the plan
 *
 * The rule stack is built from a small set of always-on entries; P1
 * will expand this with book_rules-driven overrides.
 *
 * Subproject G — Style Consistency Guard, Layers 2 & 3:
 *
 *   Layer 2 (style spec): When the caller passes a StyleBaseline, the
 *   composer renders its quantitative fingerprint as a human-readable
 *   ruleStack.styleSpec array. Writer reads these alongside hard/soft
 *   constraints. Empty when no baseline is frozen yet.
 *
 *   Layer 3 (few-shot anchoring): When the caller passes styleAnchors
 *   (recent committed-chapter excerpts), the composer folds them into
 *   the output. Writer's prompt assembler later renders them as in-
 *   context style examples.
 */

import type {
  AgentName,
  Character,
  ChapterSummary,
  CodexEntry,
  CompiledContext,
  ContextItem,
  Hook,
  OpeningContractTask,
  RuntimeState,
  StyleBaseline,
  WriterCodexContext,
  WriterContextBuildResultV0,
} from "@muses/writing-contracts";
import { openingPromiseStatusAtLeast } from "@muses/writing-contracts";
import {
  classifyPredicateFamily,
  CHARACTER_LEGACY_PREFIX,
  compileRequiredCodexContext,
  compileWriterCodexContext,
  compileContext,
  effectiveTasteRules,
  filterNarrativeReadModelForCodexChapter,
  renderTasteSpec,
  HOOK_LEGACY_PREFIX,
  PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION,
  projectReaderSafeOptionalWriterCodex,
  SECRET_LEGACY_PREFIX,
  runtimeIdForEntry,
  type AgentContext,
  type AgentHandler,
  type NarrativeReadModel,
  type Phase1RequiredContext,
  type RequiredCodexBlocker,
} from "@muses/writing-core";
import type { PlannerOutput } from "./planner.js";

/**
 * One previously-committed chapter excerpt that Writer should mimic in
 * voice/cadence. Excerpts are typically the first ~500 chars of the
 * most recent committed chapters — enough signal for stylistic anchoring
 * without inflating the prompt with full prose.
 */
export interface StyleAnchor {
  readonly chapter: number;
  readonly excerpt: string;
}

export interface ComposerInput {
  readonly plan: PlannerOutput;
  readonly runtimeState: RuntimeState;
  readonly recentChapterCount?: number;
  /**
   * Subproject G-2: when provided, the baseline's quantitative axes
   * (avg sentence length, dialogue ratio, paragraph shape) are rendered
   * as a styleSpec rule block in the ComposerOutput. The Pipeline pulls
   * this from its StyleBaselineStore; standalone callers can leave it
   * undefined and the output's styleSpec will be empty.
   */
  readonly styleBaseline?: StyleBaseline;
  /**
   * Subproject G-3: pre-built few-shot anchors. Pipeline.compose builds
   * these from the SnapshotStore; standalone callers may pass them
   * directly or omit (styleAnchors in the output will be []).
   */
  readonly styleAnchors?: ReadonlyArray<StyleAnchor>;
  readonly codex?: readonly CodexEntry[];
  readonly codexSelectIds?: readonly string[];
  /** Canonical entry ids linked from the active Outline node / plan. */
  readonly outlineCodexEntryIds?: readonly string[];
  /** Full Composer context budget; the required lane may consume the full cap. */
  readonly totalContextBudgetTokens?: number;
  /**
   * Narrative read model for the three-layer compiler. Required at invoke time
   * (Codex projection is unconditional). Optional on the type only so older
   * call sites typecheck until they pass Pipeline.compose's always-supplied
   * readModel; missing values fail loud below.
   */
  readonly readModel?: NarrativeReadModel;
  /** Architect-owned opening promises carried into Writer's immutable package. */
  readonly openingContractTasks?: readonly OpeningContractTask[];
}

export interface ComposerOutput {
  /** Runtime-attached publication metadata. The Writer never consumes this
   * compatibility field; Pipeline supplies the reverified issuance directly. */
  readonly formalWriterContextBuild?: WriterContextBuildResultV0;
  readonly contextPackage: {
    readonly plan: PlannerOutput;
    readonly recentSummaries: ReadonlyArray<ChapterSummary>;
    readonly relevantHooks: ReadonlyArray<Hook>;
    readonly relevantCharacters: ReadonlyArray<Character>;
    readonly relevantRoles: ReadonlyArray<{ name: string; content: string }>;
    readonly relevantFacts: ReadonlyArray<ContextItem>;
    readonly relevantWorldRules: ReadonlyArray<CodexEntry>;
    readonly relevantCheats: ReadonlyArray<CodexEntry>;
    readonly openingContractTasks: readonly OpeningContractTask[];
  };
  readonly ruleStack: {
    readonly hard: ReadonlyArray<string>;
    readonly soft: ReadonlyArray<string>;
    readonly diagnostic: ReadonlyArray<string>;
    /**
     * Subproject G-2: rendered StyleBaseline indicators. Each line is a
     * human-readable rule (not raw JSON) tagged `[style]` so the Writer
     * prompt assembler can group them into a "## 风格约束" section.
     * Empty when no baseline was passed in.
     */
    readonly styleSpec: ReadonlyArray<string>;
  };
  /**
   * Subproject G-3: few-shot anchors propagated from input. Empty when
   * none were supplied. Writer's prompt assembler renders them as a
   * "## 前文锚定" section.
   */
  readonly styleAnchors: ReadonlyArray<StyleAnchor>;
  readonly compiled: CompiledContext;
  /**
   * P9 Writer's sole Codex injection package. RETIRE-b/P7: the Composer now
   * fail-louds when `input.codex` is absent, so live composes always produce
   * this. It stays optional only so persisted pre-P9 composer checkpoints
   * (serialized before this field existed) still deserialize.
   */
  readonly writerCodexContext?: WriterCodexContext;
  /**
   * Phase -1 exact-ref lane. Optional only for persisted pre-field checkpoints;
   * every live ComposerAgent invocation emits it, including an empty set.
   */
  readonly phase1RequiredContext?: Phase1RequiredContext;
}

export class RequiredCodexContextBlockedError extends Error {
  readonly code: RequiredCodexBlocker["code"];
  readonly reason: string;
  readonly refId?: string;
  readonly resolvedRefIds: readonly string[];
  readonly requiredRefSetHash?: string;
  readonly requiredTokens?: number;
  readonly limitTokens?: number;

  constructor(blocker: RequiredCodexBlocker) {
    super(`${blocker.code}: ${blocker.reason}${blocker.refId ? ` [${blocker.refId}]` : ""}`);
    this.name = "RequiredCodexContextBlockedError";
    this.code = blocker.code;
    this.reason = blocker.reason;
    if (blocker.refId !== undefined) this.refId = blocker.refId;
    this.resolvedRefIds = blocker.resolvedRefIds ?? [];
    if (blocker.requiredRefSetHash !== undefined) {
      this.requiredRefSetHash = blocker.requiredRefSetHash;
    }
    if (blocker.requiredTokens !== undefined) this.requiredTokens = blocker.requiredTokens;
    if (blocker.limitTokens !== undefined) this.limitTokens = blocker.limitTokens;
  }
}

/**
 * Render a frozen StyleBaseline as a human-readable bullet list. Numbers
 * are rounded to one decimal place; ratios are shown as percentages.
 * Returns [] when called with `undefined` (so callers don't have to
 * special-case the no-baseline path).
 */
export function renderStyleBaselineAsRules(
  baseline: StyleBaseline | undefined,
): ReadonlyArray<string> {
  if (!baseline) return [];
  const fp = baseline.fingerprint;
  const histogram = fp.sentenceLength.histogram;
  const histTotal =
    histogram.short + histogram.medium + histogram.long + histogram.huge;
  const pct = (n: number) =>
    histTotal > 0 ? Math.round((n / histTotal) * 100) : 0;
  const rules: string[] = [
    `[style] 平均句长 ${fp.sentenceLength.meanChars.toFixed(1)} 字（标准差 ${fp.sentenceLength.stdChars.toFixed(1)}）`,
    `[style] 句长分布：短句 ${pct(histogram.short)}% / 中句 ${pct(histogram.medium)}% / 长句 ${pct(histogram.long)}% / 超长句 ${pct(histogram.huge)}%`,
    `[style] 对话占比 ${Math.round(fp.dialogueRatio * 100)}%`,
    `[style] 段落平均字数 ${fp.avgParagraphChars.toFixed(0)} 字`,
    `[style] AI 味词密度 ${fp.aiTellsPer1k.toFixed(2)} 次/千字（仿佛/不禁/宛如/竟/猛地/不由）`,
  ];
  // Top bigrams: only show the 3 most distinctive ones to anchor cadence
  // without straitjacketing word choice.
  const topBigrams = [...fp.topBigrams]
    .slice(0, 3)
    .map((b) => `${b.bigram}（${b.ratePer1k.toFixed(1)}/千字）`);
  if (topBigrams.length > 0) {
    rules.push(`[style] 高频字组：${topBigrams.join("、")}`);
  }
  rules.push(
    `[style] 风格基线来自第 ${baseline.sourceChapters.join("、")} 章；偏离请有意识地服务剧情`,
  );
  return rules;
}

/**
 * P7-2 Ship 3a: surface OPEN narrative conflicts into the Writer's self-check
 * list. At compose-time the chapter isn't written yet, so we can't run a fresh
 * exclusive-state preflight (there are no new facts to test). Instead we read
 * the ledger directly: the Reconciler (Ship 2) downgrades a fact's `status` to
 * `candidate` when it collides with a live exclusive-state fact, so live
 * `candidate`/`contested` facts ARE the unresolved conflicts. We group them by
 * (subject, predicateFamily) and emit one concise Chinese line per group so the
 * Writer avoids deepening a contradiction the reconciler hasn't settled. Pure +
 * deterministic; empty array when nothing is contested.
 */
export function openConflictDiagnostics(
  state: RuntimeState,
): ReadonlyArray<string> {
  const atChapter = state.worldClock.currentChapter;
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const fact of state.temporalFacts ?? []) {
    if (fact.status !== "candidate" && fact.status !== "contested") continue;
    // Only facts live at the current chapter matter for this chapter's prose.
    if (fact.validFrom > atChapter) continue;
    if (fact.validUntil !== null && fact.validUntil < atChapter) continue;
    const family = classifyPredicateFamily(fact.predicate);
    if (family === undefined) continue;
    const key = `${fact.subject}\u0000${family}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(
      `注意：${fact.subject} 的 ${family} 本章有争议，勿与既有设定矛盾`,
    );
  }
  return lines;
}

export class ComposerAgent
  implements AgentHandler<ComposerInput, ComposerOutput>
{
  readonly name: AgentName = "composer";

  async invoke(
    input: ComposerInput,
    ctx: AgentContext,
  ): Promise<ComposerOutput> {
    // RETIRE-b: Codex is required. A book cannot reach generation until its
    // Codex migration has committed, so a missing `codex` is a programming
    // error, not a legacy-compatibility case — fail loud instead of silently
    // resurrecting the retired runtime/Bible fallbacks.
    if (input.codex === undefined) {
      throw new Error(
        "ComposerAgent: input.codex is required — generation cannot run before the Codex migration commits",
      );
    }
    if (input.readModel === undefined) {
      throw new Error(
        "ComposerAgent: input.readModel is required — hooks/characters must come from the Codex narrative read model",
      );
    }
    const codex = input.codex;
    const plannedChapter = input.plan.frontmatter.chapter;
    if (ctx.chapter > 0 && plannedChapter !== ctx.chapter) {
      throw new Error(
        `ComposerAgent: plan chapter ${plannedChapter} does not match runtime chapter ${ctx.chapter}`,
      );
    }
    const atChapter = ctx.chapter > 0 ? ctx.chapter : plannedChapter;
    const state = input.runtimeState;
    // Projection is intentionally chapter-agnostic, so enforce the canonical
    // envelope before compileContext consumes projected characters/hooks.
    // Runtime-only proposal drafts are not Writer truth: until accepted they
    // remain represented only by chapter summaries/facts.
    const readModel = filterNarrativeReadModelForCodexChapter(
      input.readModel,
      codex,
      atChapter,
    );
    const declaredRequiredIds = new Set(
      (input.outlineCodexEntryIds ?? []).map((id) => id.trim()),
    );
    const requiredCharacterIds = new Set(
      codex
        .filter((entry) => declaredRequiredIds.has(entry.id) && entry.kind === "character")
        .map((entry) => runtimeIdForEntry(entry, CHARACTER_LEGACY_PREFIX)),
    );
    const requiredHookIds = new Set(
      codex
        .filter((entry) => declaredRequiredIds.has(entry.id) && entry.kind === "hook")
        .map((entry) => runtimeIdForEntry(entry, HOOK_LEGACY_PREFIX)),
    );
    const requiredSecretIds = new Set(
      codex
        .filter((entry) => declaredRequiredIds.has(entry.id) && entry.kind === "secret")
        .map((entry) => runtimeIdForEntry(entry, SECRET_LEGACY_PREFIX)),
    );
    const optionalReadModel: NarrativeReadModel = {
      ...readModel,
      characters: readModel.characters.filter((entry) => !requiredCharacterIds.has(entry.id)),
      hooks: readModel.hooks.filter((entry) => !requiredHookIds.has(entry.id)),
      secrets: readModel.secrets.filter((entry) => !requiredSecretIds.has(entry.id)),
    };
    const compiled = compileContext({
      state,
      plan: input.plan,
      atChapter,
      ...(input.recentChapterCount !== undefined
        ? { recentSummaryCount: input.recentChapterCount }
        : {}),
      ...(input.totalContextBudgetTokens !== undefined
        ? { budgetTokens: input.totalContextBudgetTokens }
        : {}),
      readModel: optionalReadModel,
    });

    // Phase -1 required refs are exact, already-resolved Outline/Plan ids. They
    // own the full Composer cap and fail closed before optional enrichment.
    const phase1Result = compileRequiredCodexContext({
      entries: codex,
      requiredEntryIds: input.outlineCodexEntryIds ?? [],
      atChapter,
      requiredCoreTokenCap: input.totalContextBudgetTokens ?? compiled.trace.budgetTokens,
      projectionRendererVersion: PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION,
    });
    if (phase1Result.status === "BLOCKED") {
      throw new RequiredCodexContextBlockedError(phase1Result.blockers[0]);
    }
    const phase1RequiredContext: Phase1RequiredContext =
      phase1Result.phase1RequiredContext;
    const requiredIds = new Set(
      phase1RequiredContext.requiredProjections.map((projection) => projection.refId),
    );
    const optionalCodex = projectReaderSafeOptionalWriterCodex(
      codex.filter((entry) => !requiredIds.has(entry.id)),
    );
    const optionalBudgetInput = Math.max(
      0,
      compiled.trace.budgetTokens - phase1RequiredContext.tokenStats.requiredTokens,
    );

    // Compile optional legacy enrichment exactly once. Required refs are
    // excluded from both its entry set and selected-id hints so they have one
    // prompt owner and can never be ranked, filtered, or truncated here.
    const writerCodexContext = compileWriterCodexContext({
      entries: optionalCodex,
      planText: [input.plan.frontmatter.goal, input.plan.body]
        .filter((part): part is string => typeof part === "string" && part.length > 0)
        .join("\n"),
      atChapter,
      totalBudgetTokens: optionalBudgetInput,
      ...(input.codexSelectIds !== undefined
        ? {
            selectedEntryIds: input.codexSelectIds.filter((id) => !requiredIds.has(id)),
          }
        : {}),
    });

    // Map compiled layers back to the Writer-facing shapes (selection now
    // comes from the three-layer compiler instead of threadRefs/substring).
    const summaryChapters = new Set(
      [...compiled.longTerm, ...compiled.recent]
        .filter((i) => i.sourceKind === "summary")
        .map((i) => Number(i.sourceId.split("/")[1])),
    );
    // Summaries are not Codex — keep readModel-first with RuntimeState fallback.
    const effectiveSummaries = optionalReadModel.summaries ?? state.summaries;
    const recentSummaries = effectiveSummaries.filter((s) =>
      summaryChapters.has(s.chapter),
    );
    const hookIds = new Set(
      compiled.recent
        .filter((i) => i.sourceKind === "hook")
        .map((i) => i.sourceId.split("/")[1]),
    );
    // Hooks are Codex-projected via readModel only — never fall back to runtime.
    const relevantHooks = optionalReadModel.hooks.filter((h) => hookIds.has(h.id));
    const relevantFacts = [...compiled.longTerm, ...compiled.query].filter(
      (i) => i.sourceKind === "fact",
    );

    const styleSpec = [
      ...renderStyleBaselineAsRules(input.styleBaseline),
      ...renderTasteSpec(effectiveTasteRules(state)),
    ];
    const styleAnchors: ReadonlyArray<StyleAnchor> = input.styleAnchors ?? [];
    const openingContractTasks = input.openingContractTasks ?? [];
    const requiredOpeningRules = openingContractTasks
      .filter((task) => task.due || task.overdue)
      .map(
        (task) =>
          `[简介契约:${task.promiseId}] ${
            task.overdue ? `已逾期（原定第 ${task.dueByChapter} 章）` : "本章到期"
          }：${task.claim}。正文必须提供可定位证据：${task.proofCriteria.join("；")}`,
      );
    const upcomingOpeningRules = openingContractTasks
      .filter(
        (task) =>
          !task.due
          && !task.overdue
          && !openingPromiseStatusAtLeast(task.currentStatus, task.targetStatus),
      )
      .map(
        (task) =>
          `[简介契约:${task.promiseId}] 最迟第 ${task.dueByChapter} 章达到 ${task.targetStatus}；本章若推进，须与契约一致：${task.claim}`,
      );

    return {
      contextPackage: {
        plan: input.plan,
        recentSummaries,
        relevantHooks,
        // Characters and roles reach the Writer only through writerCodexContext.
        // The legacy runtime/Bible fallbacks that used to fill these two fields
        // are gone: a book cannot reach generation until its Codex migration has
        // committed, so those paths were unreachable and are not to be revived.
        relevantCharacters: [],
        relevantRoles: [],
        relevantFacts,
        relevantWorldRules: [],
        relevantCheats: [],
        openingContractTasks,
      },
      ruleStack: {
        hard: [
          "不在背后修改 state — 任何 state mutation 必须走 proposal pattern",
          "Writer 写完正文立即停止，不追加 settler/observer/normalizer",
          "advance/resolve 的 hook 必须在正文里有 ≥60 字可定位兑现段",
          ...requiredOpeningRules,
          // Secrets reach the Writer only through writerCodexContext (always
          // present now that Codex is required).
        ],
        soft: [
          "段落 3-5 行手机阅读节奏",
          "每章章末留钩子",
          ...upcomingOpeningRules,
        ],
        diagnostic: [
          "去 AI 味：转折标记词全章 ≤ 每 3000 字 1 次",
          // P7-2 Ship 3a: open exclusive-state conflicts from the ledger.
          ...openConflictDiagnostics(state),
        ],
        styleSpec,
      },
      styleAnchors,
      compiled,
      writerCodexContext,
      phase1RequiredContext,
    };
  }
}
