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
  RuntimeState,
  StyleBaseline,
  WriterCodexContext,
} from "@muses/writing-contracts";
import {
  classifyPredicateFamily,
  compileWriterCodexContext,
  compileContext,
  effectiveSecrets,
  effectiveTasteRules,
  filterNarrativeReadModelForCodexChapter,
  parseRoles,
  protagonistName,
  renderSecretsForWriter,
  renderTasteSpec,
  selectRelevantRoles,
  shouldUseLegacyRoles,
  type AgentContext,
  type AgentHandler,
  type NarrativeReadModel,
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
  /** Full Composer context budget; Writer Codex receives at most one third. */
  readonly totalContextBudgetTokens?: number;
  /**
   * Narrative read model for the three-layer compiler. Optional on the type for
   * API compatibility, but resolvers fail loud without it (Codex projection is
   * unconditional). Pipeline.compose always supplies it from CodexStore.list().
   */
  readonly readModel?: NarrativeReadModel;
}

export interface ComposerOutput {
  readonly contextPackage: {
    readonly plan: PlannerOutput;
    readonly recentSummaries: ReadonlyArray<ChapterSummary>;
    readonly relevantHooks: ReadonlyArray<Hook>;
    readonly relevantCharacters: ReadonlyArray<Character>;
    readonly relevantRoles: ReadonlyArray<{ name: string; content: string }>;
    readonly relevantFacts: ReadonlyArray<ContextItem>;
    readonly relevantWorldRules: ReadonlyArray<CodexEntry>;
    readonly relevantCheats: ReadonlyArray<CodexEntry>;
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
   * P9 Writer's sole Codex injection package. Optional only so persisted
   * pre-P9 composer checkpoints can take the one legacy rendering path.
   */
  readonly writerCodexContext?: WriterCodexContext;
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
    const plannedChapter = input.plan.frontmatter.chapter;
    if (
      input.runtimeState.codexSeeded
      && input.codex !== undefined
      && ctx.chapter > 0
      && plannedChapter !== ctx.chapter
    ) {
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
    const readModel = input.readModel === undefined
      ? undefined
      : input.codex !== undefined
        ? filterNarrativeReadModelForCodexChapter(
            input.readModel,
            input.codex,
            atChapter,
          )
        : input.readModel;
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
      ...(readModel !== undefined ? { readModel } : {}),
    });

    // Compile the canonical Writer package exactly once. Codex is deliberately
    // absent from compileContext above: longTerm/ruleStack/relevantRoles must
    // not become parallel truth channels.
    // A CodexStore exists for every opened book, including legacy V1 books
    // that have not completed the one-time seed/migration yet.  Presence of
    // `input.codex` therefore does not by itself mean Codex is canonical.
    // Keep the single legacy compatibility path until the runtime truth says
    // the book has switched to Codex SSOT.
    const writerCodexContext = !state.codexSeeded || input.codex === undefined
      ? undefined
      : compileWriterCodexContext({
          entries: input.codex,
          planText: [input.plan.frontmatter.goal, input.plan.body]
            .filter((part): part is string => typeof part === "string" && part.length > 0)
            .join("\n"),
          atChapter,
          totalBudgetTokens: compiled.trace.budgetTokens,
          ...(input.outlineCodexEntryIds !== undefined
            ? { outlineLinkedEntryIds: input.outlineCodexEntryIds }
            : {}),
        });

    // Map compiled layers back to the Writer-facing shapes (selection now
    // comes from the three-layer compiler instead of threadRefs/substring).
    const summaryChapters = new Set(
      [...compiled.longTerm, ...compiled.recent]
        .filter((i) => i.sourceKind === "summary")
        .map((i) => Number(i.sourceId.split("/")[1])),
    );
    const effectiveSummaries = readModel?.summaries ?? state.summaries;
    const recentSummaries = effectiveSummaries.filter((s) =>
      summaryChapters.has(s.chapter),
    );
    const hookIds = new Set(
      compiled.recent
        .filter((i) => i.sourceKind === "hook")
        .map((i) => i.sourceId.split("/")[1]),
    );
    const effectiveHooks = readModel?.hooks ?? state.hooks;
    const relevantHooks = effectiveHooks.filter((h) =>
      hookIds.has(h.id),
    );
    const characterIds = new Set(
      [...compiled.longTerm, ...compiled.query]
        .filter((i) => i.sourceKind === "character")
        .map((i) => i.sourceId.split("/")[1]),
    );
    const legacyRelevantCharacters = state.characters.filter(
      (c) => c.role === "protagonist" || characterIds.has(c.id),
    );
    const relevantFacts = [...compiled.longTerm, ...compiled.query].filter(
      (i) => i.sourceKind === "fact",
    );
    const bookBible =
      (state as { bookBible?: Partial<RuntimeState["bookBible"]> }).bookBible
      ?? {};
    const relevantRoles = writerCodexContext === undefined
      ? selectRelevantRoles(
          shouldUseLegacyRoles(state) ? parseRoles(bookBible.roles ?? "") : [],
          protagonistName(bookBible.bookRules ?? ""),
          input.plan.body,
          6,
        ).map((role) => ({ name: role.name, content: role.content }))
      : [];

    const styleSpec = [
      ...renderStyleBaselineAsRules(input.styleBaseline),
      ...renderTasteSpec(effectiveTasteRules(state)),
    ];
    const styleAnchors: ReadonlyArray<StyleAnchor> = input.styleAnchors ?? [];

    return {
      contextPackage: {
        plan: input.plan,
        recentSummaries,
        relevantHooks,
        relevantCharacters:
          writerCodexContext === undefined
            ? legacyRelevantCharacters
            : [],
        relevantRoles,
        relevantFacts,
        relevantWorldRules: [],
        relevantCheats: [],
      },
      ruleStack: {
        hard: [
          "不在背后修改 state — 任何 state mutation 必须走 proposal pattern",
          "Writer 写完正文立即停止，不追加 settler/observer/normalizer",
          "advance/resolve 的 hook 必须在正文里有 ≥60 字可定位兑现段",
          ...(writerCodexContext === undefined
            ? renderSecretsForWriter(
                effectiveSecrets(state, input.readModel),
                state.worldClock.currentChapter,
              )
            : []),
        ],
        soft: [
          "段落 3-5 行手机阅读节奏",
          "每章章末留钩子",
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
      ...(writerCodexContext !== undefined ? { writerCodexContext } : {}),
    };
  }
}
