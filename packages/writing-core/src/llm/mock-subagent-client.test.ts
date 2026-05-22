import { describe, expect, it } from "vitest";
import type { ResolvedRoute } from "@muses/writing-contracts";
import { MockSubagentClient } from "./mock-subagent-client.js";

function makeRoute(): ResolvedRoute {
  return {
    matched: true,
    matchedIndex: 0,
    provider: "mock",
    model: "mock-model",
    temperature: 0.7,
  };
}

describe("MockSubagentClient", () => {
  it("returns default empty content when no responder is registered", async () => {
    const mock = new MockSubagentClient();
    const result = await mock.spawn({
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
      systemMessage: "sys",
      userMessage: "user",
      route: makeRoute(),
    });
    expect(result.content).toBe("");
    expect(result.sessionId).toMatch(/^mock-/);
    expect(result.tokens).toEqual({ prompt: 10, completion: 0 });
  });

  it("dispatches per-agent responders registered via onAgent", async () => {
    const mock = new MockSubagentClient()
      .onAgent("writer", () => ({
        content: "writer wrote prose",
        sessionId: "writer-session",
      }))
      .onAgent("extractor", () => ({
        content: '{"chapter":1}',
        sessionId: "extractor-session",
      }));

    const writeResult = await mock.spawn({
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
      systemMessage: "sys",
      userMessage: "user",
      route: makeRoute(),
    });
    const extractResult = await mock.spawn({
      agent: "extractor",
      stage: "extracting",
      bookId: "book-1",
      systemMessage: "sys",
      userMessage: "user",
      route: makeRoute(),
    });

    expect(writeResult.content).toBe("writer wrote prose");
    expect(writeResult.sessionId).toBe("writer-session");
    expect(extractResult.content).toBe('{"chapter":1}');
    expect(extractResult.sessionId).toBe("extractor-session");
  });

  it("falls back to setDefault responder when no per-agent match", async () => {
    const mock = new MockSubagentClient()
      .onAgent("writer", () => ({
        content: "writer specific",
        sessionId: "session-w",
      }))
      .setDefault((req) => ({
        content: `default for ${req.agent}`,
        sessionId: "default-session",
      }));

    const writerResult = await mock.spawn({
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
      systemMessage: "sys",
      userMessage: "user",
      route: makeRoute(),
    });
    const auditorResult = await mock.spawn({
      agent: "auditor",
      stage: "auditing",
      bookId: "book-1",
      systemMessage: "sys",
      userMessage: "user",
      route: makeRoute(),
    });

    expect(writerResult.content).toBe("writer specific");
    expect(auditorResult.content).toBe("default for auditor");
    expect(auditorResult.sessionId).toBe("default-session");
  });

  it("passes the full SubagentSpawnRequest to the responder", async () => {
    let captured: { agent: string; chapter?: number; userMessage: string } | undefined;
    const mock = new MockSubagentClient().setDefault((req) => {
      captured = {
        agent: req.agent,
        ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
        userMessage: req.userMessage,
      };
      return { content: "ok", sessionId: "s1" };
    });

    await mock.spawn({
      agent: "planner",
      stage: "planning",
      bookId: "book-1",
      chapter: 3,
      systemMessage: "sys",
      userMessage: "plan ch3",
      route: makeRoute(),
    });

    expect(captured?.agent).toBe("planner");
    expect(captured?.chapter).toBe(3);
    expect(captured?.userMessage).toBe("plan ch3");
  });

  it("supports async responders", async () => {
    const mock = new MockSubagentClient().onAgent("writer", async () => ({
      content: "async result",
      sessionId: "s1",
      tokens: { prompt: 5, completion: 10 },
    }));
    const result = await mock.spawn({
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
      systemMessage: "sys",
      userMessage: "user",
      route: makeRoute(),
    });
    expect(result.content).toBe("async result");
    expect(result.tokens).toEqual({ prompt: 5, completion: 10 });
  });
});
