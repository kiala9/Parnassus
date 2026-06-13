/**
 * ReconcilerWatchdogAgent — Component 5 v4 (spec §7.1) standby incremental
 * reconciler.
 *
 * Wakes only on feed-dog memo batches drained from the coalescing queue.
 * One shot per batch: memos + located revised-text clips + a pre-cut slice
 * of the round's extraction scratch in, a JSON list of WatchdogEditOps out
 * (applied deterministically by ExtractionWorkspace in core). Deliberately
 * NOT a multi-turn tool loop — ops are independent and the watchdog never
 * needs to observe intermediate state, so a single memo-sized call is the
 * cheapest correct shape (the whole point of the standby design: never a
 * candidates+truth full rebuild).
 *
 * Empty batch → short-circuit, zero LLM calls.
 */

import {
  CharacterSchema,
  HookSchema,
  TemporalFactSchema,
  type AgentName,
  type FeedDogMemo,
} from "@muses/writing-contracts";
import { z } from "zod";
import type {
  AgentContext,
  AgentHandler,
  WatchdogEditOp,
} from "@muses/writing-core";
import { extractJsonObject } from "./base.js";
import { loadPrompt, type LoadedPrompt } from "@muses/writing-prompts";

export interface WatchdogClip {
  readonly anchorText: string;
  /** Revised-text excerpt around the anchor. Absent for tombstone anchors
   *  (the source text was deleted; the memo's declaration carries the
   *  semantics). */
  readonly excerpt?: string;
}

export interface ReconcilerWatchdogInput {
  readonly chapterNumber: number;
  readonly memos: ReadonlyArray<FeedDogMemo>;
  readonly clips: ReadonlyArray<WatchdogClip>;
  /** Pre-cut rendering (core-side, deterministic) of the extraction-scratch
   *  entries whose evidence intersects the memo anchors — never the full
   *  extraction data, never a truth dump. */
  readonly extractionSlice: string;
}

export interface ReconcilerWatchdogOutput {
  readonly ops: ReadonlyArray<WatchdogEditOp>;
  readonly rationale: string;
  /** Per-op zod failures, surfaced (not swallowed) — the workflow logs a
   *  degradation and 小CA remains the backstop. */
  readonly parseWarnings: ReadonlyArray<string>;
}

const WatchdogOpSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fact.add"), fact: TemporalFactSchema }),
  z.object({
    kind: z.literal("fact.amend"),
    factId: z.string(),
    patch: TemporalFactSchema.partial(),
  }),
  z.object({ kind: z.literal("fact.drop"), factId: z.string() }),
  z.object({ kind: z.literal("fact.retract"), factId: z.string() }),
  z.object({ kind: z.literal("hook.upsert"), hook: HookSchema }),
  z.object({ kind: z.literal("hook.drop"), hookId: z.string() }),
  z.object({ kind: z.literal("character.upsert"), character: CharacterSchema }),
  z.object({ kind: z.literal("character.drop"), name: z.string() }),
  z.object({ kind: z.literal("summary.amend"), events: z.string() }),
]);

export class ReconcilerWatchdogAgent
  implements AgentHandler<ReconcilerWatchdogInput, ReconcilerWatchdogOutput>
{
  readonly name: AgentName = "reconciler-watchdog";

  private prompt: LoadedPrompt | undefined;

  async invoke(
    input: ReconcilerWatchdogInput,
    ctx: AgentContext,
  ): Promise<ReconcilerWatchdogOutput> {
    if (input.memos.length === 0) {
      return { ops: [], rationale: "(空批短路——无备忘，无 LLM 调用)", parseWarnings: [] };
    }

    const prompt = this.loadOwnPrompt();
    const result = await ctx.runtime.execute({
      agent: this.name,
      stage: ctx.stage,
      bookId: ctx.bookId,
      ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
      messages: [
        { role: "system", content: prompt.systemPrompt },
        { role: "user", content: buildUserMessage(input) },
      ],
      route: ctx.route,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });

    return parseWatchdogResponse(result.content);
  }

  private loadOwnPrompt(): LoadedPrompt {
    if (this.prompt) return this.prompt;
    this.prompt = loadPrompt({
      agent: "reconciler-watchdog",
      version: "0.1.0",
      language: "zh",
      domain: "webnovel",
    });
    return this.prompt;
  }
}

function buildUserMessage(input: ReconcilerWatchdogInput): string {
  const lines: string[] = [];
  lines.push(`第 ${input.chapterNumber} 章 — 改稿实体变更增量对账。`);
  lines.push("");
  lines.push("## 变更备忘（memos）");
  for (const memo of input.memos) {
    const spans = memo.spans
      .map((s) => `「${s.anchorText}」${s.note ? ` ${s.note}` : ""}`)
      .join("；");
    lines.push(
      `- [${memo.kind}] 实体：${memo.entities.join("、")} ｜ 锚点：${spans}${
        memo.note ? ` ｜ 备注：${memo.note}` : ""
      }`,
    );
  }
  lines.push("");
  lines.push("## 修改片段（clips —— 你能看到的全部正文）");
  if (input.clips.length === 0) {
    lines.push("(无可定位片段——全部为墓碑锚，按备忘申报处理)");
  }
  for (const clip of input.clips) {
    lines.push(`### 锚点「${clip.anchorText}」`);
    lines.push(clip.excerpt ?? "(原文已删除——墓碑锚)");
    lines.push("");
  }
  lines.push("## 当前提取数据切片（extractionSlice）");
  lines.push(input.extractionSlice || "(无相关既有条目)");
  return lines.join("\n");
}

export function parseWatchdogResponse(raw: string): ReconcilerWatchdogOutput {
  const parsed = extractJsonObject(raw) as Record<string, unknown>;
  const rationale = typeof parsed.rationale === "string" ? parsed.rationale : "";
  const rawOps = Array.isArray(parsed.ops) ? parsed.ops : [];

  const ops: WatchdogEditOp[] = [];
  const parseWarnings: string[] = [];
  rawOps.forEach((candidate, index) => {
    const checked = WatchdogOpSchema.safeParse(candidate);
    if (checked.success) ops.push(checked.data as WatchdogEditOp);
    else {
      parseWarnings.push(
        `ops[${index}] rejected: ${checked.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; ")}`,
      );
    }
  });

  return { ops, rationale, parseWarnings };
}
