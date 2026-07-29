import { describe, expect, it } from "vitest";
import * as z from "zod";
import {
  AskQuestionResponseSchema,
  askUserQuestionTool,
  defineTool,
  renderToolOutcome,
  runTool,
} from "./index.js";
import { toPiAiTool } from "./pi-ai-adapter.js";

const echo = defineTool({
  name: "echo",
  description: "回声",
  params: z.object({ text: z.string().min(1) }).strict(),
  handler: (params) => ({ ok: true, value: params.text, accepted: "echo" }),
});

describe("toPiAiTool", () => {
  it("emits a JSON Schema object without the $schema key", () => {
    const tool = toPiAiTool(echo);
    expect(tool.name).toBe("echo");
    const params = tool.parameters as unknown as Record<string, unknown>;
    expect(params["type"]).toBe("object");
    expect(params["additionalProperties"]).toBe(false);
    expect(params).not.toHaveProperty("$schema");
  });

  it("accepts a definition without an executable handler", () => {
    const tool = toPiAiTool(askUserQuestionTool);
    expect(tool.name).toBe("ask_user_question");
    expect(tool.parameters).toMatchObject({
      oneOf: expect.any(Array),
    });
  });
});

describe("runTool", () => {
  it("returns structured errors with path/expected/fix on schema failure", () => {
    const outcome = runTool(echo, { text: "", extra: 1 });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors.length).toBeGreaterThan(0);
    for (const error of outcome.errors) {
      expect(error.path.length).toBeGreaterThan(0);
      expect(error.fix.length).toBeGreaterThan(0);
    }
  });

  it("caps errors at five and folds the rest", () => {
    const wide = defineTool({
      name: "wide",
      description: "宽",
      params: z.object(Object.fromEntries(
        Array.from({ length: 8 }, (_, index) => [`f${index}`, z.string()]),
      )).strict(),
      handler: () => ({ ok: true, value: null, accepted: "wide" }),
    });
    const outcome = runTool(wide, {});
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors.length).toBe(5);
    expect(renderToolOutcome(outcome)).toContain("还有 3 处");
  });

  it("renders success as JSON the model can read", () => {
    const outcome = runTool(echo, { text: "hi" });
    expect(renderToolOutcome(outcome)).toContain('"ok": true');
  });
});

describe("Ask Question schemas", () => {
  it("accepts two or three options but rejects wider decks", () => {
    const option = { id: "a", label: "A", description: "desc" };
    expect(askUserQuestionTool.params.safeParse({
      mode: "new",
      questionId: "q1",
      question: "选哪个？",
      options: [option, { ...option, id: "b" }],
    }).success).toBe(true);
    expect(askUserQuestionTool.params.safeParse({
      mode: "new",
      questionId: "q1",
      question: "选哪个？",
      options: [option, { ...option, id: "b" }, { ...option, id: "c" }, { ...option, id: "d" }],
    }).success).toBe(false);
  });

  it("keeps skipped distinct from cancelled and freeform", () => {
    expect(AskQuestionResponseSchema.parse({ kind: "skipped" })).toEqual({ kind: "skipped" });
    expect(AskQuestionResponseSchema.parse({ kind: "cancelled" })).toEqual({ kind: "cancelled" });
    expect(AskQuestionResponseSchema.parse({ kind: "freeform", text: "  我的答案  " }))
      .toEqual({ kind: "freeform", text: "我的答案" });
  });
});
