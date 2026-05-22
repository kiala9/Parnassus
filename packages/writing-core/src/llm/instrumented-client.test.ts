import { describe, expect, it } from "vitest";
import type {
  DegradationEvent,
  LlmCallEvent,
  ResolvedRoute,
} from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import { InstrumentedLLMClient } from "./instrumented-client.js";
import { MockProvider } from "./mock-provider.js";
import type { VerbosePromptRecord } from "../audit-trail/verbose-prompt-logger.js";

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

  // -------------------------------------------------------------------------
  // Subproject H §3 — silent-failure detection
  // -------------------------------------------------------------------------

  it("emits a degradation event AND status=degraded when the response is empty with zero tokens (silent failure)", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(
      () => true,
      // empty content + zero tokens — exactly the shape we want to catch
      () => ({
        content: "",
        provider: "mock",
        model: "mock-model",
        durationMs: 0,
        usage: { prompt: 0, completion: 0 },
      }),
    );
    const client = new InstrumentedLLMClient(provider, bus);
    await client.chat({
      messages: [{ role: "user", content: "hi" }],
      route: makeRoute(true),
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
      chapter: 1,
    });
    const llm = bus.historyOf("llm.call");
    const deg = bus.historyOf("degradation");
    expect(llm).toHaveLength(1);
    expect(llm[0]?.status).toBe("degraded");
    expect(deg).toHaveLength(1);
    expect(deg[0]?.source).toBe("InstrumentedClient.silentFailureDetection");
    expect(deg[0]?.reason).toMatch(/zero tokens/i);
    // Chapter is preserved on the degradation event so the UI can route it.
    expect(
      (deg[0] as DegradationEvent & { chapter?: number }).chapter,
    ).toBe(1);
  });

  it("treats whitespace-only response with zero tokens as silent failure", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, () => ({
      content: "   \n\t  ",
      provider: "mock",
      model: "mock-model",
      durationMs: 0,
      usage: { prompt: 0, completion: 0 },
    }));
    const client = new InstrumentedLLMClient(provider, bus);
    await client.chat({
      messages: [{ role: "user", content: "hi" }],
      route: makeRoute(true),
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
    });
    expect(bus.historyOf("llm.call")[0]?.status).toBe("degraded");
    expect(bus.historyOf("degradation")).toHaveLength(1);
  });

  it("does NOT flag silent failure when content is empty but tokens were reported", async () => {
    const bus = new EventBus();
    // Provider reported tokens — the empty content is the model's actual
    // answer, weird but real, NOT a silent quota exhaustion.
    const provider = new MockProvider().when(() => true, () => ({
      content: "",
      provider: "mock",
      model: "mock-model",
      durationMs: 0,
      usage: { prompt: 50, completion: 0 },
    }));
    const client = new InstrumentedLLMClient(provider, bus);
    await client.chat({
      messages: [{ role: "user", content: "hi" }],
      route: makeRoute(true),
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
    });
    expect(bus.historyOf("llm.call")[0]?.status).toBe("success");
    expect(bus.historyOf("degradation")).toHaveLength(0);
  });

  it("does NOT flag silent failure on normal successful calls", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, "real content");
    const client = new InstrumentedLLMClient(provider, bus);
    await client.chat({
      messages: [{ role: "user", content: "hi" }],
      route: makeRoute(true),
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
    });
    expect(bus.historyOf("llm.call")[0]?.status).toBe("success");
    expect(bus.historyOf("degradation")).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // Subproject H §1 — verbose hook
  // -------------------------------------------------------------------------

  it("calls verboseCallHandler with the full prompt + response + emitted event", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, "writer output");
    const captured: VerbosePromptRecord[] = [];
    const client = new InstrumentedLLMClient(provider, bus, {
      verboseCallHandler: (record) => {
        captured.push(record);
      },
    });
    await client.chat({
      messages: [
        { role: "system", content: "你是一位专业的中文网文作家" },
        { role: "user", content: "写第一章" },
      ],
      route: makeRoute(true),
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
      chapter: 1,
    });
    expect(captured).toHaveLength(1);
    expect(captured[0]?.event.eventId).toBe(
      bus.historyOf("llm.call")[0]?.eventId,
    );
    expect(captured[0]?.event.agent).toBe("writer");
    expect(captured[0]?.messages).toHaveLength(2);
    expect(captured[0]?.messages[0]?.content).toContain("中文网文作家");
    expect(captured[0]?.response).toBe("writer output");
  });

  it("does NOT call verboseCallHandler when the underlying provider throws", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, () => {
      throw new Error("boom");
    });
    const captured: VerbosePromptRecord[] = [];
    const client = new InstrumentedLLMClient(provider, bus, {
      verboseCallHandler: (record) => {
        captured.push(record);
      },
    });
    await expect(
      client.chat({
        messages: [{ role: "user", content: "hi" }],
        route: makeRoute(true),
        agent: "writer",
        stage: "writing",
        bookId: "book-1",
      }),
    ).rejects.toThrow(/boom/);
    expect(captured).toHaveLength(0);
  });

  it("converts a thrown verbose-handler error into a degradation event (NOT into the caller's chain)", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, "ok");
    const client = new InstrumentedLLMClient(provider, bus, {
      verboseCallHandler: () => {
        throw new Error("disk full");
      },
    });
    const response = await client.chat({
      messages: [{ role: "user", content: "hi" }],
      route: makeRoute(true),
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
      chapter: 3,
    });
    expect(response.content).toBe("ok");
    const deg = bus.historyOf("degradation");
    expect(deg).toHaveLength(1);
    expect(deg[0]?.source).toBe("InstrumentedClient.verbosePromptLogger");
    expect(deg[0]?.reason).toContain("disk full");
    expect((deg[0] as DegradationEvent & { chapter?: number }).chapter).toBe(3);
    // The llm.call event itself is still success — the call worked, only
    // logging failed.
    expect(bus.historyOf("llm.call")[0]?.status).toBe("success");
  });

  // -------------------------------------------------------------------------
  // Existing tests
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
   // Subproject J — sessionId → childSessionId propagation
  // -------------------------------------------------------------------------

  it("propagates sessionId into the LlmCallEvent childSessionId field when supplied", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, "ok");
    const client = new InstrumentedLLMClient(provider, bus);
    await client.chat({
      messages: [{ role: "user", content: "hi" }],
      route: makeRoute(true),
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
      sessionId: "session-test-123",
    });
    const events = bus.historyOf("llm.call");
    expect(events).toHaveLength(1);
    expect(events[0]?.childSessionId).toBe("session-test-123");
  });

  it("omits childSessionId from the event when sessionId is not provided", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, "ok");
    const client = new InstrumentedLLMClient(provider, bus);
    await client.chat({
      messages: [{ role: "user", content: "hi" }],
      route: makeRoute(true),
      agent: "writer",
      stage: "writing",
      bookId: "book-1",
    });
    const events = bus.historyOf("llm.call");
    expect(events).toHaveLength(1);
    expect(events[0]?.childSessionId).toBeUndefined();
  });

  it("propagates sessionId into a failed-status event when the provider throws", async () => {
    const bus = new EventBus();
    const provider = new MockProvider().when(() => true, () => {
      throw new Error("boom");
    });
    const client = new InstrumentedLLMClient(provider, bus);
    await expect(
      client.chat({
        messages: [{ role: "user", content: "hi" }],
        route: makeRoute(true),
        agent: "writer",
        stage: "writing",
        bookId: "book-1",
        sessionId: "session-fail",
      }),
    ).rejects.toThrow(/boom/);
    const events = bus.historyOf("llm.call");
    expect(events).toHaveLength(1);
    expect(events[0]?.status).toBe("failed");
    expect(events[0]?.childSessionId).toBe("session-fail");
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
