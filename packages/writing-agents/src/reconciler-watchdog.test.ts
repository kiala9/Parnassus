import { describe, expect, it } from "vitest";
import type { FeedDogMemo, RouteSpec } from "@muses/writing-contracts";
import type { AgentContext } from "@muses/writing-core";
import { EventBus } from "@muses/writing-core";
import {
  ReconcilerWatchdogAgent,
  parseWatchdogResponse,
  type ReconcilerWatchdogInput,
} from "./reconciler-watchdog.js";
import { ScriptedRuntime } from "./test-runtime.js";

function buildHarness(): { ctx: AgentContext; provider: ScriptedRuntime; bus: EventBus } {
  const bus = new EventBus();
  const provider = new ScriptedRuntime(bus);
  const route: RouteSpec = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.2,
    matched: true,
  };
  const ctx: AgentContext = {
    runtime: provider.runtime,
    bus,
    bookId: "book-test",
    chapter: 7,
    stage: "revising",
    route,
  };
  return { ctx, provider, bus };
}

function memo(id: string, anchor: string): FeedDogMemo {
  return {
    memoId: id,
    roundIndex: 1,
    kind: "modified",
    entities: ["腰牌"],
    spans: [{ anchorText: anchor }],
  };
}

function buildInput(overrides: Partial<ReconcilerWatchdogInput> = {}): ReconcilerWatchdogInput {
  return {
    chapterNumber: 7,
    memos: [memo("m1", "他把腰牌塞回了灰袍人手里")],
    clips: [{ anchorText: "他把腰牌塞回了灰袍人手里", excerpt: "……他把腰牌塞回了灰袍人手里。……" }],
    extractionSlice: '- temporalFact tf-012: "腰牌在赵四手中" (sourceChapter 7)',
    ...overrides,
  };
}

describe("ReconcilerWatchdogAgent", () => {
  it("empty memo batch short-circuits with zero LLM calls", async () => {
    const { ctx, bus } = buildHarness();
    const agent = new ReconcilerWatchdogAgent();
    const out = await agent.invoke(buildInput({ memos: [] }), ctx);
    expect(out.ops).toEqual([]);
    expect(bus.historyOf("llm.call")).toHaveLength(0);
  });

  it("drains a batch through one call attributed to reconciler-watchdog and parses ops", async () => {
    const { ctx, provider, bus } = buildHarness();
    provider.whenAgent("看门狗形态", JSON.stringify({
      ops: [
        { kind: "fact.drop", factId: "tf-012" },
        { kind: "summary.amend", events: "腰牌归属修正后的事件摘要" },
      ],
      rationale: "腰牌持有人反转",
    }));
    const agent = new ReconcilerWatchdogAgent();
    const out = await agent.invoke(buildInput(), ctx);
    expect(out.ops).toEqual([
      { kind: "fact.drop", factId: "tf-012" },
      { kind: "summary.amend", events: "腰牌归属修正后的事件摘要" },
    ]);
    expect(out.parseWarnings).toEqual([]);
    const calls = bus.historyOf("llm.call");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.agent).toBe("reconciler-watchdog");
  });

  it("invalid ops are rejected into parseWarnings, valid ops survive", () => {
    const out = parseWatchdogResponse(JSON.stringify({
      ops: [
        { kind: "fact.retract", factId: "tf-001" },
        { kind: "fact.amend" }, // missing factId/patch
        { kind: "not.an.op" },
      ],
      rationale: "混合批",
    }));
    expect(out.ops).toEqual([{ kind: "fact.retract", factId: "tf-001" }]);
    expect(out.parseWarnings).toHaveLength(2);
  });

  it("user message carries memos, slice and the tombstone fallback when no clips locate", async () => {
    const { ctx, provider } = buildHarness();
    let captured = "";
    provider.whenAgent("看门狗形态", (req) => {
      captured = req.messages.find((m) => m.role === "user")?.content ?? "";
      return JSON.stringify({ ops: [], rationale: "ok" });
    });
    const agent = new ReconcilerWatchdogAgent();
    await agent.invoke(buildInput({ clips: [] }), ctx);
    expect(captured).toContain("变更备忘");
    expect(captured).toContain("墓碑锚");
    expect(captured).toContain("tf-012");
  });
});
