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
  CompiledContext,
  ContextItem,
  Hook,
  RuntimeState,
  StyleBaseline,
} from "@muses/writing-contracts";
import {
  compileContext,
  effectiveSecrets,
  effectiveTasteRules,
  parseRoles,
  protagonistName,
  renderSecretsForWriter,
  renderTasteSpec,
  selectRelevantRoles,
  type AgentContext,
  type AgentHandler,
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
}

export interface ComposerOutput {
  readonly contextPackage: {
    readonly plan: PlannerOutput;
    readonly recentSummaries: ReadonlyArray<ChapterSummary>;
    readonly relevantHooks: ReadonlyArray<Hook>;
    readonly relevantCharacters: ReadonlyArray<Character>;
    readonly relevantRoles: ReadonlyArray<{ name: string; content: string }>;
    readonly relevantFacts: ReadonlyArray<ContextItem>;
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

export class ComposerAgent
  implements AgentHandler<ComposerInput, ComposerOutput>
{
  readonly name: AgentName = "composer";

  async invoke(
    input: ComposerInput,
    _ctx: AgentContext,
  ): Promise<ComposerOutput> {
    const atChapter = input.plan.frontmatter.chapter;
    const state = input.runtimeState;
    const compiled = compileContext({
      state,
      plan: input.plan,
      atChapter,
      ...(input.recentChapterCount !== undefined
        ? { recentSummaryCount: input.recentChapterCount }
        : {}),
    });

    // Map compiled layers back to the Writer-facing shapes (selection now
    // comes from the three-layer compiler instead of threadRefs/substring).
    const summaryChapters = new Set(
      [...compiled.longTerm, ...compiled.recent]
        .filter((i) => i.sourceKind === "summary")
        .map((i) => Number(i.sourceId.split("/")[1])),
    );
    const recentSummaries = state.summaries.filter((s) =>
      summaryChapters.has(s.chapter),
    );
    const hookIds = new Set(
      compiled.recent
        .filter((i) => i.sourceKind === "hook")
        .map((i) => i.sourceId.split("/")[1]),
    );
    const relevantHooks = state.hooks.filter((h) =>
      hookIds.has(h.id),
    );
    const characterIds = new Set(
      [...compiled.longTerm, ...compiled.query]
        .filter((i) => i.sourceKind === "character")
        .map((i) => i.sourceId.split("/")[1]),
    );
    const relevantCharacters = state.characters.filter(
      (c) => c.role === "protagonist" || characterIds.has(c.id),
    );
    const relevantFacts = [...compiled.longTerm, ...compiled.query].filter(
      (i) => i.sourceKind === "fact",
    );
    const bookBible =
      (state as { bookBible?: Partial<RuntimeState["bookBible"]> }).bookBible
      ?? {};
    const relevantRoles = selectRelevantRoles(
      parseRoles(bookBible.roles ?? ""),
      protagonistName(bookBible.bookRules ?? ""),
      input.plan.body,
      6,
    ).map((role) => ({ name: role.name, content: role.content }));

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
        relevantCharacters,
        relevantRoles,
        relevantFacts,
      },
      ruleStack: {
        hard: [
          "不在背后修改 state — 任何 state mutation 必须走 proposal pattern",
          "Writer 写完正文立即停止，不追加 settler/observer/normalizer",
          "advance/resolve 的 hook 必须在正文里有 ≥60 字可定位兑现段",
          ...renderSecretsForWriter(effectiveSecrets(state), state.worldClock.currentChapter),
        ],
        soft: [
          "段落 3-5 行手机阅读节奏",
          "每章章末留钩子",
        ],
        diagnostic: [
          "去 AI 味：转折标记词全章 ≤ 每 3000 字 1 次",
        ],
        styleSpec,
      },
      styleAnchors,
      compiled,
    };
  }
}
