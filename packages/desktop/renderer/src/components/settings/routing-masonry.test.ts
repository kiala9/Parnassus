import { describe, it, expect } from "vitest";
import {
  estCardHeight, distributeColumns, sortModels, modelMeta, isPlaceholderAgent,
  type AgentCard,
} from "./routing-masonry";
import type { ModelRoute } from "@muses/writing-contracts";

const mk = (over: Partial<ModelRoute> = {}): ModelRoute => ({
  id: over.id ?? "m1", provider: over.provider ?? "anthropic",
  model: over.model ?? "claude-opus-4-6", primary: over.primary ?? false,
  tags: over.tags ?? [], temperature: over.temperature ?? 1,
  maxTokens: over.maxTokens, contextWindow: over.contextWindow,
});
const card = (n: number, over: Partial<AgentCard> = {}): AgentCard => ({
  agent: "writer", muse: "厄拉托", role: "Writer", desc: "d",
  tone: "oklch(0.64 0.15 25)", isPlaceholder: false,
  models: Array.from({ length: n }, (_, i) => mk({ id: `m${i}` })), ...over,
});

describe("routing-masonry", () => {
  it("estCardHeight grows with model count; empty card uses empty-note", () => {
    expect(estCardHeight(card(0))).toBe(92 + 26);
    expect(estCardHeight(card(2))).toBe(92 + 2 * 64);
  });

  it("distributeColumns packs shortest-column-first, stable, clamps cols>=1", () => {
    const cards = [card(3), card(0), card(0)];
    const cols = distributeColumns(cards, 2);
    expect(cols).toHaveLength(2);
    expect(cols[0]!.map((c) => c.models.length)).toEqual([3]);
    expect(cols[1]!.map((c) => c.models.length)).toEqual([0, 0]);
    expect(distributeColumns(cards, 1)).toHaveLength(1);
  });

  it("sortModels puts primary first, otherwise stable", () => {
    const models = [mk({ id: "a" }), mk({ id: "b", primary: true }), mk({ id: "c" })];
    expect(sortModels(models).map((m) => m.id)).toEqual(["b", "a", "c"]);
  });

  it("modelMeta: primary segment is branded; tags map zh; temp + context shown", () => {
    const primary = modelMeta(mk({ primary: true, temperature: 0.8, contextWindow: 200000 }));
    expect(primary[0]).toEqual({ text: "主要", primary: true });
    expect(primary.some((s) => s.text === "温度 0.8")).toBe(true);
    expect(primary.some((s) => s.text === "200K")).toBe(true);
    const tagged = modelMeta(mk({ tags: ["climax", "filler"], temperature: 1 }));
    expect(tagged[0]!.text).toBe("高潮、日常");
    const noCtx = modelMeta(mk({ temperature: 1 }));
    expect(noCtx.some((s) => /K$/.test(s.text))).toBe(false);
  });

  it("isPlaceholderAgent flags only planner/composer/consolidator", () => {
    expect(isPlaceholderAgent("planner")).toBe(true);
    expect(isPlaceholderAgent("composer")).toBe(true);
    expect(isPlaceholderAgent("consolidator")).toBe(true);
    expect(isPlaceholderAgent("writer")).toBe(false);
  });

  it("modelMeta adds a reasoning badge when reasoningEffort is set", () => {
    const segs = modelMeta({ ...mk(), reasoningEffort: "high" });
    expect(segs.some((s) => s.text === "推理 High")).toBe(true);
  });

  it("modelMeta omits the reasoning badge when reasoningEffort is undefined (auto)", () => {
    const segs = modelMeta(mk());
    expect(segs.some((s) => s.text.startsWith("推理"))).toBe(false);
  });
});
