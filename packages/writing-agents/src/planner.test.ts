// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { AgentContext } from "@muses/writing-core";

import { PlannerAgent } from "./planner.js";
import type { PlannerInput, PlannerOutput } from "./planner.js";

type Builder = (input: PlannerInput) => string;
type Parser = (raw: string, input: PlannerInput) => PlannerOutput;

const agent = new PlannerAgent();
const builder = agent as unknown as Builder;
const parser = agent as unknown as Parser;
const stubCtx = {} as unknown as AgentContext;

function baseInput(overrides: Partial<PlannerInput> = {}): PlannerInput {
  return {
    chapterNumber: 5,
    ...overrides,
  };
}

describe("PlannerAgent.buildUserMessage", () => {
  it("includes wordBudget line when input provides it", () => {
    const msg = builder.buildUserMessage(
      baseInput({ wordBudget: 2800 }),
    );
    expect(msg).toContain("字数预算：2800");
  });

  it("includes wordBudget default hint when input omits it", () => {
    const msg = builder.buildUserMessage(baseInput());
    expect(msg).toContain("字数预算：未指定（默认 3000");
    expect(msg).toContain("2300-4000");
  });

  it("includes 黄金三章前 200 字 钩子 constraint when isGoldenOpening=true", () => {
    const msg = builder.buildUserMessage(
      baseInput({ isGoldenOpening: true }),
    );
    expect(msg).toContain("黄金三章特殊约束");
    expect(msg).toContain("前 200 字");
    expect(msg).toContain("悬念");
    expect(msg).toContain("冲突");
    expect(msg).toContain("情绪冲击");
  });

  it("omits 黄金三章 constraint when isGoldenOpening is falsy", () => {
    const msg = builder.buildUserMessage(baseInput());
    expect(msg).not.toContain("黄金三章特殊约束");
    expect(msg).not.toContain("前 200 字");
  });

  it("omits 黄金三章 constraint when isGoldenOpening=false explicitly", () => {
    const msg = builder.buildUserMessage(
      baseInput({ isGoldenOpening: false }),
    );
    expect(msg).not.toContain("黄金三章特殊约束");
  });

  it("includes codexConstraints when provided", () => {
    const msg = builder.buildUserMessage(
      baseInput({ codexConstraints: "- 世界规则：不得越化境" }),
    );
    expect(msg).toContain("Codex 规划约束");
    expect(msg).toContain("不得越化境");
  });
});

describe("PlannerAgent.parseResponse", () => {
  function wrapFrontmatter(yaml: string, body = "## 当前任务\n推进。"): string {
    return `---\n${yaml}\n---\n\n${body}`;
  }

  it("defaults wordBudget to 3000 when no input and no frontmatter", () => {
    const raw = wrapFrontmatter(
      "chapter: 5\ngoal: 测试\nisGoldenOpening: false",
    );
    const parsed = parser.parseResponse(raw, baseInput(), stubCtx);
    expect(parsed.frontmatter.wordBudget).toBe(3000);
  });

  it("uses frontmatter wordBudget when present and positive", () => {
    const raw = wrapFrontmatter(
      "chapter: 5\ngoal: 测试\nisGoldenOpening: false\nwordBudget: 3500",
    );
    const parsed = parser.parseResponse(raw, baseInput(), stubCtx);
    expect(parsed.frontmatter.wordBudget).toBe(3500);
  });

  it("falls back to input.wordBudget when frontmatter omits it", () => {
    const raw = wrapFrontmatter(
      "chapter: 5\ngoal: 测试\nisGoldenOpening: false",
    );
    const parsed = parser.parseResponse(
      raw,
      baseInput({ wordBudget: 2400 }),
      stubCtx,
    );
    expect(parsed.frontmatter.wordBudget).toBe(2400);
  });

  it("frontmatter wordBudget takes precedence over input.wordBudget", () => {
    const raw = wrapFrontmatter(
      "chapter: 5\ngoal: 测试\nisGoldenOpening: false\nwordBudget: 3800",
    );
    const parsed = parser.parseResponse(
      raw,
      baseInput({ wordBudget: 2400 }),
      stubCtx,
    );
    expect(parsed.frontmatter.wordBudget).toBe(3800);
  });

  it("falls back to 3000 when frontmatter wordBudget is non-positive", () => {
    const raw = wrapFrontmatter(
      "chapter: 5\ngoal: 测试\nisGoldenOpening: false\nwordBudget: 0",
    );
    const parsed = parser.parseResponse(
      raw,
      baseInput({ wordBudget: 2400 }),
      stubCtx,
    );
    expect(parsed.frontmatter.wordBudget).toBe(2400);
  });

  it("falls back to 3000 when both frontmatter and input wordBudget are invalid", () => {
    const raw = wrapFrontmatter(
      "chapter: 5\ngoal: 测试\nisGoldenOpening: false\nwordBudget: -100",
    );
    const parsed = parser.parseResponse(raw, baseInput(), stubCtx);
    expect(parsed.frontmatter.wordBudget).toBe(3000);
  });

  it("preserves isGoldenOpening in output frontmatter", () => {
    const raw = wrapFrontmatter(
      "chapter: 1\ngoal: 开篇\nisGoldenOpening: true\nwordBudget: 2500",
    );
    const parsed = parser.parseResponse(
      raw,
      baseInput({ isGoldenOpening: true }),
      stubCtx,
    );
    expect(parsed.frontmatter.isGoldenOpening).toBe(true);
    expect(parsed.frontmatter.wordBudget).toBe(2500);
  });
});
