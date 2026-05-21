import { describe, expect, it } from "vitest";
import type {
  DegradationEvent,
  LlmCallEvent,
  ResolvedRoute,
} from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import { InstrumentedLLMClient } from "./instrumented-client.js";
import { MockProvider } from "./mock-provider.js";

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

describe("InstrumentedLLMClient", () => {
  it("emits a success LlmCallEvent on successful calls", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, "result");
    const client = new InstrumentedLLMClient(provider, bus);
    await client.chat({
      messages: [{ role: "user", content: "hi" }],
      route: makeRoute(true),
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
      chapter: 1,
    });
    const events = bus.historyOf("llm.call");
    expect(events).toHaveLength(1);
    expect(events[0]?.status).toBe("success");
    expect(events[0]?.agent).toBe("writer");
  });

  it("emits both DegradationEvent and degraded-status LlmCallEvent when route did not match", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, "result");
    const client = new InstrumentedLLMClient(provider, bus);
    await client.chat({
      messages: [{ role: "user", content: "hi" }],
      route: makeRoute(false),
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
    });
    const llm = bus.historyOf("llm.call");
    const deg = bus.historyOf("degradation");
    expect(llm).toHaveLength(1);
    expect(llm[0]?.status).toBe("degraded");
    expect(deg).toHaveLength(1);
    expect(deg[0]?.source).toBe("router");
  });

  it("emits failed LlmCallEvent and rethrows when the underlying provider throws", async () => {
    const bus = new EventBus();
    const failing = new MockProvider().when(() => true, () => {
      throw new Error("boom");
    });
    const client = new InstrumentedLLMClient(failing, bus);
    await expect(
      client.chat({
        messages: [{ role: "user", content: "hi" }],
        route: makeRoute(true),
        agent: "writer",
        stage: "writing",
        bookId: "book-1",
      }),
    ).rejects.toThrow(/boom/);
    const events = bus.historyOf("llm.call");
    expect(events).toHaveLength(1);
    expect(events[0]?.status).toBe("failed");
    expect(events[0]?.errorMessage).toContain("boom");
  });

  it("passes the route's provider/model/temperature/maxTokens through to inner client", async () => {
    const bus = new EventBus();
    let captured: { provider?: string; model?: string; temperature?: number; maxTokens?: number } = {};
    const provider = new MockProvider().when(
      () => true,
      (req) => {
        captured = req.options;
        return "ok";
      },
    );
    const client = new InstrumentedLLMClient(provider, bus);
    await client.chat({
      messages: [{ role: "user", content: "hi" }],
      route: {
        matched: true,
        matchedIndex: 0,
        provider: "anthropic",
        model: "opus-4",
        temperature: 0.85,
        maxTokens: 4096,
      },
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
    });
    expect(captured.provider).toBe("anthropic");
    expect(captured.model).toBe("opus-4");
    expect(captured.temperature).toBe(0.85);
    expect(captured.maxTokens).toBe(4096);
  });
});
