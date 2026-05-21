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
 */

import type {
  AgentName,
  Character,
  ChapterSummary,
  Hook,
  RuntimeState,
} from "@muses/writing-contracts";
import type { AgentContext, AgentHandler } from "@muses/writing-core";
import type { PlannerOutput } from "./planner.js";

export interface ComposerInput {
  readonly plan: PlannerOutput;
  readonly runtimeState: RuntimeState;
  readonly recentChapterCount?: number;
}

export interface ComposerOutput {
  readonly contextPackage: {
    readonly plan: PlannerOutput;
    readonly recentSummaries: ReadonlyArray<ChapterSummary>;
    readonly relevantHooks: ReadonlyArray<Hook>;
    readonly relevantCharacters: ReadonlyArray<Character>;
  };
  readonly ruleStack: {
    readonly hard: ReadonlyArray<string>;
    readonly soft: ReadonlyArray<string>;
    readonly diagnostic: ReadonlyArray<string>;
  };
}

export class ComposerAgent
  implements AgentHandler<ComposerInput, ComposerOutput>
{
  readonly name: AgentName = "composer";

  async invoke(
    input: ComposerInput,
    _ctx: AgentContext,
  ): Promise<ComposerOutput> {
    const recentN = input.recentChapterCount ?? 5;
    const recentSummaries = input.runtimeState.summaries
      .slice()
      .sort((a, b) => a.chapter - b.chapter)
      .slice(-recentN);

    const threadRefs = new Set(input.plan.frontmatter.threadRefs);
    const relevantHooks = input.runtimeState.hooks.filter(
      (h) =>
        threadRefs.has(h.id) ||
        h.coreHook ||
        h.status === "pressured" ||
        h.status === "near_payoff",
    );

    // Character relevance: protagonist + anyone mentioned in plan.body
    const planBody = input.plan.body;
    const relevantCharacters = input.runtimeState.characters.filter(
      (c) => c.role === "protagonist" || planBody.includes(c.name),
    );

    return {
      contextPackage: {
        plan: input.plan,
        recentSummaries,
        relevantHooks,
        relevantCharacters,
      },
      ruleStack: {
        hard: [
          "不在背后修改 state — 任何 state mutation 必须走 proposal pattern",
          "Writer 写完正文立即停止，不追加 settler/observer/normalizer",
          "advance/resolve 的 hook 必须在正文里有 ≥60 字可定位兑现段",
        ],
        soft: [
          "段落 3-5 行手机阅读节奏",
          "每章章末留钩子",
        ],
        diagnostic: [
          "去 AI 味：转折标记词全章 ≤ 每 3000 字 1 次",
        ],
      },
    };
  }
}
