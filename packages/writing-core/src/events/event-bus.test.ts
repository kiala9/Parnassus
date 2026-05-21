import { describe, expect, it, vi } from "vitest";
import { EventBus } from "./event-bus.js";
import type { LlmCallEvent, MusesEvent } from "@muses/writing-contracts";

function makeLlmCall(
  overrides: Partial<LlmCallEvent> = {},
): LlmCallEvent {
  return {
    type: "llm.call",
    eventId: "e-1",
    timestamp: "2026-05-20T00:00:00Z",
    bookId: "book-1",
    chapter: 1,
    agent: "writer",
    stage: "writing",
    route: {
      matched: true,
      matchedIndex: 0,
      provider: "mock",
      model: "mock-model",
      temperature: 0.7,
    },
    promptHash: "h",
    durationMs: 10,
    status: "success",
    ...overrides,
  };
}

describe("EventBus", () => {
  it("delivers an event to typed subscribers", () => {
    const bus = new EventBus();
    const listener = vi.fn();
    bus.on("llm.call", listener);
    bus.emit(makeLlmCall());
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("delivers an event to wildcard subscribers", () => {
    const bus = new EventBus();
    const wild = vi.fn();
    bus.onAny(wild);
    bus.emit(makeLlmCall());
    expect(wild).toHaveBeenCalledTimes(1);
  });

  it("delivers to typed and wildcard simultaneously", () => {
    const bus = new EventBus();
    const typed = vi.fn();
    const wild = vi.fn();
    bus.on("llm.call", typed);
    bus.onAny(wild);
    bus.emit(makeLlmCall());
    expect(typed).toHaveBeenCalledTimes(1);
    expect(wild).toHaveBeenCalledTimes(1);
  });

  it("does NOT deliver to listeners of a different type", () => {
    const bus = new EventBus();
    const wrongTyped = vi.fn();
    bus.on("degradation", wrongTyped);
    bus.emit(makeLlmCall());
    expect(wrongTyped).not.toHaveBeenCalled();
  });

  it("unsubscribes when the returned function is called", () => {
    const bus = new EventBus();
    const listener = vi.fn();
    const off = bus.on("llm.call", listener);
    off();
    bus.emit(makeLlmCall());
    expect(listener).not.toHaveBeenCalled();
  });

  it("buffers history up to bufferSize and yields it on demand", () => {
    const bus = new EventBus({ bufferSize: 2 });
    bus.emit(makeLlmCall({ eventId: "e-1" }));
    bus.emit(makeLlmCall({ eventId: "e-2" }));
    bus.emit(makeLlmCall({ eventId: "e-3" }));
    const history = bus.history();
    expect(history).toHaveLength(2);
    expect((history[0] as LlmCallEvent).eventId).toBe("e-2");
    expect((history[1] as LlmCallEvent).eventId).toBe("e-3");
  });

  it("filters history by type", () => {
    const bus = new EventBus();
    bus.emit(makeLlmCall());
    const degradation: MusesEvent = {
      type: "degradation",
      eventId: "d-1",
      timestamp: "2026-05-20T00:00:00Z",
      bookId: "book-1",
      source: "router",
      reason: "no match",
      attemptedAction: "find route",
      fallbackAction: "use defaults",
    };
    bus.emit(degradation);
    expect(bus.historyOf("llm.call")).toHaveLength(1);
    expect(bus.historyOf("degradation")).toHaveLength(1);
  });

  it("reports listener counts", () => {
    const bus = new EventBus();
    bus.on("llm.call", () => {});
    bus.on("llm.call", () => {});
    bus.onAny(() => {});
    expect(bus.listenerCount("llm.call")).toBe(3); // 2 typed + 1 wildcard
    expect(bus.listenerCount("degradation")).toBe(1); // wildcard only
    expect(bus.listenerCount()).toBe(3);
  });
});
