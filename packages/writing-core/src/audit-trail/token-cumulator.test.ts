import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LlmCallEvent } from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import { TokenCumulator, type CostTotals } from "./token-cumulator.js";

function makeLlmCall(overrides: Partial<LlmCallEvent> = {}): LlmCallEvent {
  return {
    type: "llm.call",
    eventId: "llm-1",
    timestamp: "2026-05-22T10:00:00Z",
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
    tokens: { prompt: 100, completion: 200 },
    cost: 0.003,
    ...overrides,
  };
}

describe("TokenCumulator", () => {
  let tmp: string;
  let bus: EventBus;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-tc-"));
    bus = new EventBus();
  });

  afterEach(() => {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {
      // ignore Windows file-lock cleanup
    }
  });

  it("creates .swarm/ on construction and reports the cost.json path", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    expect(cum.filePath()).toBe(path.join(tmp, ".swarm", "cost.json"));
    expect(existsSync(path.join(tmp, ".swarm"))).toBe(true);
    // No file yet — only on first emit.
    expect(existsSync(cum.filePath())).toBe(false);
  });

  it("writes cost.json on the first llm.call event", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    cum.attach(bus);
    bus.emit(makeLlmCall());
    expect(existsSync(cum.filePath())).toBe(true);
    const parsed = JSON.parse(
      readFileSync(cum.filePath(), "utf-8"),
    ) as CostTotals;
    expect(parsed.totalPromptTokens).toBe(100);
    expect(parsed.totalCompletionTokens).toBe(200);
    expect(parsed.totalCostUsd).toBeCloseTo(0.003);
    expect(parsed.perAgent.writer?.callCount).toBe(1);
    expect(parsed.perChapter[1]?.callCount).toBe(1);
  });

  it("accumulates tokens and cost across multiple events", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    cum.attach(bus);
    bus.emit(
      makeLlmCall({
        eventId: "llm-a",
        agent: "planner",
        tokens: { prompt: 100, completion: 50 },
        cost: 0.002,
        chapter: 1,
      }),
    );
    bus.emit(
      makeLlmCall({
        eventId: "llm-b",
        agent: "writer",
        tokens: { prompt: 500, completion: 1200 },
        cost: 0.018,
        chapter: 1,
      }),
    );
    bus.emit(
      makeLlmCall({
        eventId: "llm-c",
        agent: "writer",
        tokens: { prompt: 600, completion: 1300 },
        cost: 0.020,
        chapter: 2,
      }),
    );

    const totals = cum.read();
    expect(totals.totalPromptTokens).toBe(100 + 500 + 600);
    expect(totals.totalCompletionTokens).toBe(50 + 1200 + 1300);
    expect(totals.totalCostUsd).toBeCloseTo(0.002 + 0.018 + 0.02);
  });

  it("per-agent breakdown sums across calls correctly", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    cum.attach(bus);
    bus.emit(
      makeLlmCall({
        eventId: "1",
        agent: "writer",
        tokens: { prompt: 100, completion: 200 },
        cost: 0.01,
      }),
    );
    bus.emit(
      makeLlmCall({
        eventId: "2",
        agent: "writer",
        tokens: { prompt: 200, completion: 300 },
        cost: 0.02,
      }),
    );
    bus.emit(
      makeLlmCall({
        eventId: "3",
        agent: "auditor",
        tokens: { prompt: 50, completion: 100 },
        cost: 0.005,
      }),
    );

    const totals = cum.read();
    expect(totals.perAgent.writer?.tokens).toBe(100 + 200 + 200 + 300);
    expect(totals.perAgent.writer?.cost).toBeCloseTo(0.03);
    expect(totals.perAgent.writer?.callCount).toBe(2);
    expect(totals.perAgent.auditor?.tokens).toBe(150);
    expect(totals.perAgent.auditor?.callCount).toBe(1);
  });

  it("per-chapter breakdown isolates by chapter number", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    cum.attach(bus);
    bus.emit(
      makeLlmCall({
        eventId: "1",
        chapter: 1,
        tokens: { prompt: 100, completion: 200 },
        cost: 0.01,
      }),
    );
    bus.emit(
      makeLlmCall({
        eventId: "2",
        chapter: 2,
        tokens: { prompt: 300, completion: 400 },
        cost: 0.02,
      }),
    );

    const totals = cum.read();
    expect(totals.perChapter[1]?.tokens).toBe(300);
    expect(totals.perChapter[2]?.tokens).toBe(700);
    expect(totals.perChapter[3]).toBeUndefined();
  });

  it("skips per-chapter accumulation when event has no chapter (e.g. Architect calls)", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    cum.attach(bus);
    const ev = makeLlmCall({
      agent: "architect",
      tokens: { prompt: 500, completion: 800 },
      cost: 0.04,
    });
    const { chapter: _omit, ...rest } = ev;
    bus.emit(rest as LlmCallEvent);

    const totals = cum.read();
    expect(totals.totalPromptTokens).toBe(500);
    expect(totals.perAgent.architect?.callCount).toBe(1);
    expect(Object.keys(totals.perChapter)).toHaveLength(0);
  });

  it("does NOT count failed calls toward totals", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    cum.attach(bus);
    bus.emit(
      makeLlmCall({
        eventId: "1",
        status: "failed",
        errorMessage: "boom",
        tokens: undefined,
      }),
    );
    expect(existsSync(cum.filePath())).toBe(false);
    bus.emit(makeLlmCall({ eventId: "2" }));
    expect(cum.read().perAgent.writer?.callCount).toBe(1);
  });

  it("counts degraded calls (the provider may still bill for prompt tokens)", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    cum.attach(bus);
    bus.emit(
      makeLlmCall({
        status: "degraded",
        tokens: { prompt: 80, completion: 0 },
        cost: 0.001,
      }),
    );
    const totals = cum.read();
    expect(totals.totalPromptTokens).toBe(80);
    expect(totals.totalCostUsd).toBeCloseTo(0.001);
    expect(totals.perAgent.writer?.callCount).toBe(1);
  });

  it("handles events without a tokens object (no usage reported)", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    cum.attach(bus);
    bus.emit(makeLlmCall({ tokens: undefined, cost: undefined }));
    const totals = cum.read();
    expect(totals.totalPromptTokens).toBe(0);
    expect(totals.totalCostUsd).toBe(0);
    expect(totals.perAgent.writer?.callCount).toBe(1);
  });

  it("detach stops further accumulation", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    cum.attach(bus);
    bus.emit(makeLlmCall({ eventId: "1" }));
    cum.detach();
    bus.emit(makeLlmCall({ eventId: "2" }));
    expect(cum.read().perAgent.writer?.callCount).toBe(1);
  });

  it("ignores non-llm.call events on the bus", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    cum.attach(bus);
    bus.emit({
      type: "pipeline.transition",
      eventId: "x",
      timestamp: "t",
      bookId: "b",
      from: "idle",
      to: "awaiting_plan",
      trigger: "user-invoke",
    });
    expect(existsSync(cum.filePath())).toBe(false);
  });

  it("updatedAt advances on each event", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    cum.attach(bus);
    bus.emit(makeLlmCall({ eventId: "1" }));
    const first = cum.read().updatedAt;
    // Loop until updatedAt actually changes. Date.now() has millisecond
    // resolution but rapid emits can land on the same tick on Windows.
    let next = first;
    for (let i = 0; i < 50 && next === first; i++) {
      bus.emit(makeLlmCall({ eventId: `n-${i}` }));
      next = cum.read().updatedAt;
    }
    expect(next).not.toBe(first);
  });

  it("accumulates four token classes globally and per agent/chapter", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    cum.attach(bus);
    bus.emit(
      makeLlmCall({
        agent: "auditor",
        chapter: 3,
        cost: 0.01,
        tokens: { prompt: 1000, completion: 200, cacheRead: 800, cacheWrite: 150 },
      }),
    );
    const totals = cum.read();
    expect(totals.totalPromptTokens).toBe(1000);
    expect(totals.totalCacheReadTokens).toBe(800);
    expect(totals.totalCacheWriteTokens).toBe(150);
    expect(totals.perAgent.auditor?.cacheReadTokens).toBe(800);
    expect(totals.perAgent.auditor?.cacheWriteTokens).toBe(150);
    expect(totals.perChapter[3]?.cacheReadTokens).toBe(800);
    expect(totals.perChapter[3]?.cacheWriteTokens).toBe(150);
    // combined `tokens` stays prompt+completion — cache classes are
    // separate columns, folding them in would double-count the prompt.
    expect(totals.perAgent.auditor?.tokens).toBe(1200);
  });

  it("zero-fills cache classes when reading a pre-upgrade cost.json", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    cum.attach(bus);
    bus.emit(makeLlmCall({ eventId: "legacy-1" }));
    // Simulate a legacy file: strip the new fields from disk.
    const onDisk = JSON.parse(readFileSync(cum.filePath(), "utf-8")) as Record<string, unknown>;
    delete onDisk.totalCacheReadTokens;
    delete onDisk.totalCacheWriteTokens;
    const perAgent = onDisk.perAgent as Record<string, Record<string, unknown>>;
    for (const entry of Object.values(perAgent)) {
      delete entry.cacheReadTokens;
      delete entry.cacheWriteTokens;
    }
    const perChapter = onDisk.perChapter as Record<string, Record<string, unknown>>;
    for (const entry of Object.values(perChapter)) {
      delete entry.cacheReadTokens;
      delete entry.cacheWriteTokens;
    }
    writeFileSync(cum.filePath(), JSON.stringify(onDisk), "utf-8");

    const totals = cum.read();
    expect(totals.totalCacheReadTokens).toBe(0);
    expect(totals.perAgent.writer?.cacheReadTokens).toBe(0);
    // and a subsequent event with cache traffic accumulates cleanly
    bus.emit(
      makeLlmCall({
        eventId: "new-1",
        tokens: { prompt: 10, completion: 5, cacheRead: 40, cacheWrite: 4 },
      }),
    );
    expect(cum.read().totalCacheReadTokens).toBe(40);
    expect(cum.read().perAgent.writer?.cacheWriteTokens).toBe(4);
  });

  it("ignores stale costUsd field — only consumes cost (no fallback)", () => {
    const cum = new TokenCumulator({ rootDir: tmp, bookId: "b" });
    cum.attach(bus);
    // P5-4 T1 regression guard: costUsd was removed from
    // LlmCallEventSchema (no schema field, no `?? llm.costUsd` fallback
    // in token-cumulator.ts:150). Cast through `unknown` to simulate a
    // stale emitter that still attaches costUsd. The cumulator must
    // ignore it — totalCostUsd stays 0 because `llm.cost` is undefined.
    const ev = makeLlmCall({ cost: undefined });
    bus.emit({ ...ev, costUsd: 0.99 } as unknown as LlmCallEvent);
    expect(cum.read().totalCostUsd).toBe(0);
  });
});
