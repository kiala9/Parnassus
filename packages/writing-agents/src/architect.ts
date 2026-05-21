/**
 * ArchitectAgent — builds 5-SECTION book foundation.
 *
 * Output format mirrors InkOS architect's `=== SECTION: name ===` blocks:
 *   story_frame / volume_map / roles / book_rules / pending_hooks
 *
 * The Architect runs once at book creation. Foundation Reviewer
 * (P1+) is folded into Architect as an internal quality gate — for P0
 * we just parse what the LLM produced and return it.
 */

import type { AgentName } from "@muses/writing-contracts";
import type { AgentContext } from "@muses/writing-core";
import { BaseAgent, extractSection } from "./base.js";

export interface ArchitectInput {
  readonly bookTitle: string;
  readonly genre: string;
  readonly platform: string;
  readonly targetChapters: number;
  readonly chapterWordCount: number;
  readonly brief?: string;
  readonly reviewFeedback?: string;
}

export interface ArchitectOutput {
  readonly storyFrame: string;
  readonly volumeMap: string;
  readonly roles: string;
  readonly bookRules: string;
  readonly pendingHooks: string;
  readonly rawResponse: string;
}

export class ArchitectAgent extends BaseAgent<ArchitectInput, ArchitectOutput> {
  override readonly name: AgentName = "architect";

  protected override buildUserMessage(
    input: ArchitectInput,
    _ctx: AgentContext,
  ): string {
    const lines = [
      `请为标题为"${input.bookTitle}"的${input.genre}小说生成完整基础设定。`,
      ``,
      `## 书籍元信息`,
      `- 平台：${input.platform}`,
      `- 题材：${input.genre}`,
      `- 目标章数：${input.targetChapters}章`,
      `- 每章字数：${input.chapterWordCount}字`,
    ];
    if (input.brief) {
      lines.push(``, `## 创作 brief`, input.brief);
    }
    if (input.reviewFeedback) {
      lines.push(``, `## 上一轮审核反馈`, input.reviewFeedback);
    }
    return lines.join("\n");
  }

  protected override parseResponse(
    raw: string,
    _input: ArchitectInput,
    _ctx: AgentContext,
  ): ArchitectOutput {
    const storyFrame = extractSection(raw, "SECTION: story_frame");
    const volumeMap = extractSection(raw, "SECTION: volume_map");
    const roles = extractSection(raw, "SECTION: roles");
    const bookRules = extractSection(raw, "SECTION: book_rules");
    const pendingHooks = extractSection(raw, "SECTION: pending_hooks");

    const missing: string[] = [];
    if (!storyFrame) missing.push("story_frame");
    if (!volumeMap) missing.push("volume_map");
    if (!roles) missing.push("roles");
    if (!bookRules) missing.push("book_rules");
    if (!pendingHooks) missing.push("pending_hooks");
    if (missing.length > 0) {
      throw new Error(
        `ArchitectAgent: foundation output missing required section(s): ${missing.join(", ")}`,
      );
    }

    return {
      storyFrame,
      volumeMap,
      roles,
      bookRules,
      pendingHooks,
      rawResponse: raw,
    };
  }
}
