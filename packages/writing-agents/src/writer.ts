/**
 * WriterAgent — produces CHAPTER_TITLE + CHAPTER_CONTENT, then stops.
 *
 * Core promise: Writer does NOT output state cards, hooks, summaries,
 * or any settlement data. Those are the next stage's job (Extractor /
 * Reconciler / Auditor).
 */

import type { AgentName } from "@muses/writing-contracts";
import type { AgentContext } from "@muses/writing-core";
import { ContractViolationError, countChineseLikeWords } from "@muses/writing-core";
import {
  BaseAgent,
  extractSection,
  extractSectionUntilRequiredEnd,
} from "./base.js";
import type { ComposerOutput } from "./composer.js";

export interface WriterInput {
  readonly context: ComposerOutput;
  readonly memo: string;
  readonly targetWords: number;
  readonly softMin?: number;
  readonly softMax?: number;
}

export interface WriterOutput {
  readonly chapterTitle: string;
  readonly chapterText: string;
  readonly rawResponse: string;
}

export class WriterAgent extends BaseAgent<WriterInput, WriterOutput> {
  override readonly name: AgentName = "writer";

  protected override get streamsText(): boolean {
    return true;
  }

  /** 4096-capped / stream-dropping providers can't finish a 3000-char
   *  chapter in one shot — allow up to 3 append-mode continuations
   *  (spec 2026-07-04-writer-length-continuation). */
  protected override get maxLengthContinuations(): number {
    return 3;
  }

  protected override buildUserMessage(input: WriterInput): string {
    const softMin = input.softMin ?? Math.floor(input.targetWords * 0.85);
    const softMax = input.softMax ?? Math.ceil(input.targetWords * 1.15);
    const lines = [
      `请写一章正文。`,
      ``,
      `## 字数治理`,
      `- 目标字数：${input.targetWords}字`,
      `- 允许区间：${softMin}-${softMax}字`,
      ``,
      `## 章节备忘（按此扩写）`,
      input.memo,
      ``,
    ];

    // P7-2 P0a: render the rule stack the Composer already produces.
    // hard/soft/diagnostic were silently dropped — only styleSpec was
    // rendered — so secret-protection / hook-payoff / no-state-mutation
    // constraints never reached the Writer prompt. hard first (most
    // prominent), before styleSpec + the loose context. The `xs &&` guard
    // mirrors the styleSpec line below: base-stream.test.ts passes
    // `ruleStack: {}` via `as never`, so fields can be undefined at runtime.
    const { hard, soft, diagnostic } = input.context.ruleStack;
    if (Array.isArray(hard) && hard.length > 0) {
      lines.push(`## 硬约束（不可违反）`, ...hard.map((rule) => `- ${rule}`), ``);
    }
    if (Array.isArray(soft) && soft.length > 0) {
      lines.push(`## 软性约束（尽量遵循）`, ...soft.map((rule) => `- ${rule}`), ``);
    }
    if (Array.isArray(diagnostic) && diagnostic.length > 0) {
      lines.push(`## 自检要点`, ...diagnostic.map((rule) => `- ${rule}`), ``);
    }

    // Subproject G-2: style-spec rules rendered by the Composer from
    // the frozen baseline. Placed BEFORE the loose context so the model
    // anchors voice before reading character/hook material.
    const styleSpec = input.context.ruleStack.styleSpec;
    if (styleSpec && styleSpec.length > 0) {
      lines.push(
        `## 风格约束（与本书已有章节保持一致）`,
        ...styleSpec.map((rule) => `- ${rule}`),
        ``,
      );
    }

    // Subproject G-3: few-shot anchors from the most recent committed
    // chapters. Cap to first 500 chars each (Composer / Pipeline already
    // trims; we defensively cap again to keep Writer prompts bounded).
    const styleAnchors = input.context.styleAnchors;
    if (styleAnchors && styleAnchors.length > 0) {
      lines.push(`## 前文锚定（最近章节节选 — 仅作语感参照，不复用情节）`);
      for (const anchor of styleAnchors) {
        const trimmed = anchor.excerpt.slice(0, 500);
        lines.push(`### 第 ${anchor.chapter} 章节选`, trimmed, ``);
      }
    }

    const relevantRoles = input.context.contextPackage.relevantRoles ?? [];
    if (relevantRoles.length > 0) {
      lines.push(`## 设定圣经·角色（严格遵循其人设、声音、当前处境）`);
      for (const role of relevantRoles) {
        lines.push(`### ${role.name}`, role.content.slice(0, 700), ``);
      }
    }

    lines.push(`## 已选上下文`);

    const summaries = input.context.contextPackage.recentSummaries;
    if (summaries.length > 0) {
      lines.push(`### 近期章节摘要`);
      for (const s of summaries) {
        lines.push(`- 第 ${s.chapter} 章「${s.title}」：${s.events}`);
      }
    }

    const hooks = input.context.contextPackage.relevantHooks;
    if (hooks.length > 0) {
      lines.push(``, `### 相关伏笔`);
      for (const h of hooks) {
        lines.push(
          `- ${h.id} (${h.status}, 距上次推进 ${input.context.contextPackage.plan.frontmatter.chapter - h.lastAdvancedChapter} 章)：${h.description}`,
        );
      }
    }

    const characters = input.context.contextPackage.relevantCharacters;
    if (characters.length > 0) {
      lines.push(``, `### 相关角色`);
      for (const c of characters) {
        lines.push(`- ${c.name} (${c.role}): ${c.currentState ?? "—"}`);
      }
    }

    const facts = input.context.contextPackage.relevantFacts;
    if (facts && facts.length > 0) {
      lines.push(`## 已确立事实（不可与之矛盾）`);
      for (const f of facts) {
        lines.push(`- ${f.excerpt}（${f.reason}）`);
      }
      lines.push(``);
    }

    lines.push(
      ``,
      `按提示格式输出 === CHAPTER_TITLE ===、=== CHAPTER_CONTENT === 两个区块，并在正文完整输出后单独一行写出 === CHAPTER_END === 哨兵。**只输出这两个区块和最终哨兵，其他任何后置内容（状态卡、伏笔、摘要等）一概不要写**。`,
    );
    return lines.join("\n");
  }

  protected override buildCorrectiveMessage(
    error: unknown,
    _raw: string,
    input: WriterInput,
  ): string {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes("hardMin")) {
      return (
        `你上一稿字数严重不足（${msg}）。请在保留已有情节、人物与连贯性的前提下，`
        + `将本章扩写到约 ${input.targetWords} 字（不少于 0.50×目标字数），`
        + `重新输出完整章节（保留 === CHAPTER_TITLE === / === CHAPTER_CONTENT === / 结束标记）。`
      );
    }
    return super.buildCorrectiveMessage(error, _raw, input);
  }

  protected override parseResponse(
    raw: string,
    input: WriterInput,
    _ctx: AgentContext,
  ): WriterOutput {
    const chapterTitle = extractSection(raw, "CHAPTER_TITLE");
    const chapterText = extractSectionUntilRequiredEnd(
      raw,
      "CHAPTER_CONTENT",
      "CHAPTER_END",
      "WriterAgent",
    );
    if (!chapterTitle) {
      throw new Error("WriterAgent: missing CHAPTER_TITLE block");
    }
    if (!chapterText) {
      throw new Error("WriterAgent: missing CHAPTER_CONTENT block");
    }
    // Two-tier word gate (chapter-end/self-repair overhaul): only a
    // truncated draft (< 50% of target) is worth a blocking full-chapter
    // self-repair rewrite. A merely-short draft (≥ hardMin, < softMin)
    // is accepted here — the pipeline injects a first-priority word-count
    // issue and the revise loop expands it incrementally. 50%, not 70%:
    // the writer model pool stably lands 1600-2200 on a 3000 target
    // (live-run 2026-07-04, run 082754ed), so a 70% floor re-enabled the
    // blocking rewrite for every draft; true truncation is already caught
    // by the missing-CHAPTER_END structural check before word counting.
    const hardMin = Math.floor(input.targetWords * 0.50);
    const wordCount = countChineseLikeWords(chapterText);
    if (wordCount < hardMin) {
      throw new ContractViolationError(
        `WriterAgent: chapterText below hardMin (${wordCount} < ${hardMin})`,
        { releasable: true, product: { chapterTitle, chapterText } },
      );
    }
    return { chapterTitle, chapterText, rawResponse: raw };
  }
}
