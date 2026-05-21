/**
 * ConsolidatorAgent — fold N chapter summaries into one consolidated entry.
 *
 * Plan §2 + §3.5: Consolidator MUST run as a proposal, not auto-apply.
 * Plan §2: "卷尾摘要压缩，每 ~20 章触发，user 审过才 apply".
 *
 * The agent strictly:
 *   - Receives an explicit range + the source summaries
 *   - Refuses if the range is empty or the summaries don't cover it
 *   - Never invents characters / events / hooks (must reference the inputs)
 *   - Outputs a StatePatchProposal whose delta has ONE summaryConsolidation
 *     op that removes the source summaries and appends the new one
 */

import {
  ChapterSummarySchema,
  type AgentName,
  type ChapterSummary,
  type StatePatchProposal,
} from "@muses/writing-contracts";
import { genId, generateDiffView, nowIso } from "@muses/writing-core";
import type { AgentContext } from "@muses/writing-core";
import { BaseAgent, extractJsonObject, extractSection } from "./base.js";

export interface ConsolidatorInput {
  readonly rangeStart: number;
  readonly rangeEnd: number;
  /** Inputs the user explicitly selected. Must cover [rangeStart..rangeEnd]
   *  inclusive — the agent checks this and refuses otherwise. */
  readonly summaries: ReadonlyArray<ChapterSummary>;
  /** Optional human-supplied label for the consolidated entry. */
  readonly volumeTitle?: string;
  /** Snapshot of current truth — used to compute the diff view. */
  readonly currentTruth: import("@muses/writing-contracts").RuntimeState;
}

export class ConsolidatorAgent
  extends BaseAgent<ConsolidatorInput, StatePatchProposal>
{
  override readonly name: AgentName = "consolidator";

  protected override buildUserMessage(input: ConsolidatorInput): string {
    if (input.rangeEnd < input.rangeStart) {
      throw new Error(
        `ConsolidatorAgent: invalid range [${input.rangeStart}..${input.rangeEnd}]`,
      );
    }
    // Spot-check coverage: every chapter in the range needs a source summary.
    const present = new Set(input.summaries.map((s) => s.chapter));
    const missing: number[] = [];
    for (let c = input.rangeStart; c <= input.rangeEnd; c++) {
      if (!present.has(c)) missing.push(c);
    }
    if (missing.length > 0) {
      throw new Error(
        `ConsolidatorAgent: source summaries missing chapters ${missing.join(", ")}`,
      );
    }

    const lines: string[] = [
      `请压缩第 ${input.rangeStart} – ${input.rangeEnd} 章的章节摘要为单条 consolidated 摘要。`,
      ``,
      `## 范围（caller 指定，必须回显）`,
      `rangeStart=${input.rangeStart}, rangeEnd=${input.rangeEnd}`,
    ];
    if (input.volumeTitle) {
      lines.push(``, `## 卷标题（caller 指定）`, input.volumeTitle);
    }
    lines.push(``, `## 源摘要（按 chapter 升序）`);
    for (const s of [...input.summaries].sort((a, b) => a.chapter - b.chapter)) {
      lines.push(
        `- 第 ${s.chapter} 章「${s.title}」: events=${s.events}; hooks=${s.hookActivity ?? "—"}; mood=${s.mood ?? "—"}`,
      );
    }
    lines.push(
      ``,
      `按 prompt 指定的四个 === 区块输出。**只输出指定区块**。`,
    );
    return lines.join("\n");
  }

  protected override parseResponse(
    raw: string,
    input: ConsolidatorInput,
    ctx: AgentContext,
  ): StatePatchProposal {
    const rangeConfirmed = extractSection(raw, "RANGE_CONFIRMED").trim();
    if (rangeConfirmed.startsWith("REFUSED")) {
      throw new Error(`ConsolidatorAgent refused: ${rangeConfirmed}`);
    }
    const expected = `rangeStart=${input.rangeStart}, rangeEnd=${input.rangeEnd}`;
    if (!rangeConfirmed.includes(expected)) {
      // No silent fallback — surface the disagreement.
      throw new Error(
        `ConsolidatorAgent: range mismatch — expected "${expected}", got "${rangeConfirmed}"`,
      );
    }

    const summaryBlock = extractSection(raw, "CONSOLIDATED_SUMMARY");
    if (!summaryBlock) {
      throw new Error("ConsolidatorAgent: missing CONSOLIDATED_SUMMARY block");
    }
    const parsedSummary = ChapterSummarySchema.safeParse(
      extractJsonObject(summaryBlock),
    );
    if (!parsedSummary.success) {
      throw new Error(
        `ConsolidatorAgent: consolidated summary failed schema validation — ${parsedSummary.error.message}`,
      );
    }
    const consolidated = parsedSummary.data;
    if (consolidated.kind !== "consolidated") {
      throw new Error(
        `ConsolidatorAgent: summary kind must be "consolidated", got "${consolidated.kind}"`,
      );
    }
    if (
      !consolidated.coversRange
      || consolidated.coversRange.start !== input.rangeStart
      || consolidated.coversRange.end !== input.rangeEnd
    ) {
      throw new Error(
        "ConsolidatorAgent: coversRange must match the requested range exactly",
      );
    }
    if (consolidated.chapter !== input.rangeEnd) {
      throw new Error(
        `ConsolidatorAgent: consolidated.chapter must equal rangeEnd (${input.rangeEnd}), got ${consolidated.chapter}`,
      );
    }

    const removeBlock = extractSection(raw, "REMOVE_CHAPTERS");
    let removeChapters: number[];
    try {
      const parsed = JSON.parse(removeBlock);
      if (!Array.isArray(parsed) || parsed.some((n) => typeof n !== "number")) {
        throw new Error("not a number[]");
      }
      removeChapters = parsed as number[];
    } catch (e) {
      throw new Error(
        `ConsolidatorAgent: REMOVE_CHAPTERS must be a JSON array of integers — ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    // Must cover the full closed range, nothing extra.
    const expectedRange = new Set<number>();
    for (let c = input.rangeStart; c <= input.rangeEnd; c++) expectedRange.add(c);
    const gotRange = new Set(removeChapters);
    if (
      gotRange.size !== expectedRange.size
      || [...expectedRange].some((c) => !gotRange.has(c))
    ) {
      throw new Error(
        `ConsolidatorAgent: REMOVE_CHAPTERS must be exactly [${input.rangeStart}..${input.rangeEnd}], got [${removeChapters.join(",")}]`,
      );
    }

    const rationale = extractSection(raw, "RATIONALE").trim() || "(no rationale supplied)";

    const delta = {
      chapter: input.rangeEnd,
      summaryAppends: [],
      summaryConsolidations: [
        { removeChapters, appendSummary: consolidated },
      ],
      notes: [],
    };

    const diffView = generateDiffView(input.currentTruth, delta);

    return {
      proposalId: genId("cons"),
      generatedAt: nowIso(),
      generatedBy: {
        agent: this.name,
        agentVersion: "0.0.1",
        promptVersion: this.promptVersion,
        model: ctx.route.model,
        provider: ctx.route.provider,
      },
      chapter: input.rangeEnd,
      jsonDelta: delta,
      diffView,
      rationale,
      crossVersionWarnings: [],
      decision: "pending",
    };
  }
}
