import { describe, expect, it, vi } from "vitest";
import type { ResolvedRoute } from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import {
  InstrumentedLLMClient,
  type InstrumentedChatRequest,
} from "./instrumented-client.js";
import { MockProvider } from "./mock-provider.js";
import { StandaloneSubagentClient } from "./standalone-subagent-client.js";

function makeRoute(matched = true): ResolvedRoute {
  return matched
    ? {
        matched: true,
        matchedIndex: 0,
        provider: "mock",
        model: "mock-model",
        temperature: 0.7,
      }
    : {
        matched: false,
        provider: "mock",
        model: "default-model",
        temperature: 0.7,
      };
}

describe("StandaloneSubagentClient", () => {
  it("generates a synthetic sessionId on each spawn", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, "ok");
    const llm = new InstrumentedLLMClient(provider, bus);
    const subagent = new StandaloneSubagentClient(llm);

    const r1 = await subagent.spawn({
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
      systemMessage: "you are a writer",
      userMessage: "draft chapter one",
      route: makeRoute(true),
    });
    const r2 = await subagent.spawn({
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
      systemMessage: "you are a writer",
      userMessage: "draft chapter two",
      route: makeRoute(true),
    });

    expect(r1.sessionId).toMatch(/^session-/);
    expect(r2.sessionId).toMatch(/^session-/);
    expect(r1.sessionId).not.toBe(r2.sessionId);
  });

  it("returns the underlying response's content and usage", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, () => ({
      content: "writer output",
      provider: "mock",
      model: "mock-model",
      durationMs: 0,
      usage: { prompt: 42, completion: 7 },
    }));
    const llm = new InstrumentedLLMClient(provider, bus);
    const subagent = new StandaloneSubagentClient(llm);

    const result = await subagent.spawn({
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
      systemMessage: "you are a writer",
      userMessage: "draft",
      route: makeRoute(true),
    });

    expect(result.content).toBe("writer output");
    expect(result.tokens).toEqual({ prompt: 42, completion: 7 });
  });

  it("propagates sessionId into the LlmCallEvent childSessionId field", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, "ok");
    const llm = new InstrumentedLLMClient(provider, bus);
    const subagent = new StandaloneSubagentClient(llm);

    const result = await subagent.spawn({
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
      chapter: 1,
      systemMessage: "sys",
      userMessage: "user",
      route: makeRoute(true),
    });

    const events = bus.historyOf("llm.call");
    expect(events).toHaveLength(1);
    expect(events[0]?.childSessionId).toBe(result.sessionId);
    expect(events[0]?.chapter).toBe(1);
    expect(events[0]?.status).toBe("success");
  });

  it("preserves route-fallback degradation when the route did not match", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, "ok");
    const llm = new InstrumentedLLMClient(provider, bus);
    const subagent = new StandaloneSubagentClient(llm);

    await subagent.spawn({
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
      systemMessage: "sys",
      userMessage: "user",
      route: makeRoute(false),
    });

    // The InstrumentedLLMClient should still emit the route-fallback
    // degradation event, even though we're going through the
    // SubagentClient wrapper.
    const llmEvent = bus.historyOf("llm.call")[0];
    expect(llmEvent?.status).toBe("degraded");
    expect(llmEvent?.childSessionId).toMatch(/^session-/);
    const deg = bus.historyOf("degradation");
    expect(deg).toHaveLength(1);
    expect(deg[0]?.source).toBe("router");
  });

  it("propagates childSessionId even on failed calls (so retries can be correlated)", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, () => {
      throw new Error("provider down");
    });
    const llm = new InstrumentedLLMClient(provider, bus);
    const subagent = new StandaloneSubagentClient(llm);

    await expect(
      subagent.spawn({
        agent: "writer",
        stage: "writing",
        bookId: "book-1",
        systemMessage: "sys",
        userMessage: "user",
        route: makeRoute(true),
      }),
    ).rejects.toThrow(/provider down/);

    const events = bus.historyOf("llm.call");
    expect(events).toHaveLength(1);
    expect(events[0]?.status).toBe("failed");
    expect(events[0]?.childSessionId).toMatch(/^session-/);
  });

  it("forwards systemMessage / userMessage as the two-message conversation", async () => {
    const bus = new EventBus();
    let capturedMessages:
      | ReadonlyArray<{ role: string; content: string }>
      | undefined;
    const provider = new MockProvider().when(
      () => true,
      (req) => {
        capturedMessages = req.messages.map((m) => ({
          role: m.role,
          content: m.content,
        }));
        return "ok";
      },
    );
    const llm = new InstrumentedLLMClient(provider, bus);
    const subagent = new StandaloneSubagentClient(llm);

    await subagent.spawn({
      agent: "extractor",
      stage: "extracting",
      bookId: "book-1",
      systemMessage: "你是事实抓取专家",
      userMessage: "第一章正文：林秋夜探...",
      route: makeRoute(true),
    });

    expect(capturedMessages).toHaveLength(2);
    expect(capturedMessages?.[0]).toEqual({
      role: "system",
      content: "你是事实抓取专家",
    });
    expect(capturedMessages?.[1]).toEqual({
      role: "user",
      content: "第一章正文：林秋夜探...",
    });
  });
});

describe("StandaloneSubagentClient — AbortSignal (P3-2-1.5)", () => {
  it("forwards signal into InstrumentedLLMClient.chat", async () => {
    let observedSignal: AbortSignal | undefined;
    const fakeInstrumented = {
      chat: vi.fn(async (req: InstrumentedChatRequest) => {
        observedSignal = req.signal;
        return {
          content: "ok",
          provider: "x",
          model: "m",
          durationMs: 1,
        };
      }),
    };
    const client = new StandaloneSubagentClient(
      fakeInstrumented as unknown as InstrumentedLLMClient,
    );
    const controller = new AbortController();

    await client.spawn({
      agent: "test",
      stage: "writing",
      bookId: "bk1",
      systemMessage: "sys",
      userMessage: "user",
      route: {
        matched: true,
        matchedIndex: 0,
        provider: "test",
        model: "m",
        temperature: 0,
      },
      signal: controller.signal,
    });

    expect(observedSignal).toBe(controller.signal);
  });

  it("propagates AbortError from inner.chat", async () => {
    const fakeInstrumented = {
      chat: vi.fn(async () => {
        const err = new Error("Aborted");
        (err as Error & { name: string }).name = "AbortError";
        throw err;
      }),
    };
    const client = new StandaloneSubagentClient(
      fakeInstrumented as unknown as InstrumentedLLMClient,
    );
    const controller = new AbortController();
    controller.abort();

    await expect(
      client.spawn({
        agent: "test",
        stage: "writing",
        bookId: "bk1",
        systemMessage: "sys",
        userMessage: "user",
        route: {
          matched: true,
          matchedIndex: 0,
          provider: "test",
          model: "m",
          temperature: 0,
        },
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
