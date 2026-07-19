/**
 * ExtractorAgent temporalFacts tests.
 *
 * Drives the agent through the shared ScriptedRuntime harness (mirroring
 * consolidator.test.ts / reviser.test.ts) rather than poking at the
 * protected parseResponse directly, then asserts the tolerant coercion of
 * the new `temporalFacts` candidate array.
 */

import { describe, it, expect } from "vitest";
import type { AgentContext } from "@muses/writing-core";
import {
  EventBus,
  hashReconcilerEvidenceArtifact,
  hashReconcilerEvidenceSource,
} from "@muses/writing-core";
import type { RouteSpec } from "@muses/writing-contracts";
import { ExtractorAgent, type ExtractorInput } from "./extractor.js";
import { ScriptedRuntime } from "./test-runtime.js";

function buildHarness(): { ctx: AgentContext; provider: ScriptedRuntime } {
  const bus = new EventBus();
  const provider = new ScriptedRuntime(bus);
  const route: RouteSpec = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.3,
    matched: true,
  };
  const ctx: AgentContext = {
    runtime: provider.runtime,
    bus,
    bookId: "book-test",
    chapter: 5,
    stage: "extracting",
    route,
  };
  return { ctx, provider };
}

const input: ExtractorInput = {
  chapterNumber: 5,
  chapterTitle: "青阳殿",
  chapterText: "林秋立于殿前。",
};

describe("ExtractorAgent temporalFacts", () => {
  it("parses temporalFacts candidates", async () => {
    const { ctx, provider } = buildHarness();
    provider.when(
      () => true,
      JSON.stringify({
        chapter: 5,
        temporalFacts: [
          { subject: "林秋", predicate: "at_location", object: "青阳殿", evidenceQuote: "林秋立于殿前" },
          { subject: "x", predicate: "y", object: "z" },
          { subject: 1, predicate: "bad" }, // malformed → dropped
        ],
      }),
    );
    const agent = new ExtractorAgent();
    const out = await agent.invoke(input, ctx);
    expect(out.temporalFacts).toHaveLength(2);
    expect(out.temporalFacts[0]?.subject).toBe("林秋");
  });

  it("splits compound temporalFact subjects into atomic facts", async () => {
    const { ctx, provider } = buildHarness();
    provider.when(
      () => true,
      JSON.stringify({
        chapter: 5,
        temporalFacts: [
          {
            subject: "赵四、林秋",
            predicate: "位于",
            object: "七号门内",
            evidenceQuote: "赵四、林秋位于七号门内",
            validFrom: 5,
            validUntil: null,
            status: "candidate",
          },
        ],
      }),
    );
    const agent = new ExtractorAgent();
    const out = await agent.invoke(input, ctx);
    expect(out.temporalFacts).toEqual([
      {
        subject: "赵四",
        predicate: "位于",
        object: "七号门内",
        evidenceQuote: "赵四、林秋位于七号门内",
        validFrom: 5,
        validUntil: null,
        status: "candidate",
      },
      {
        subject: "林秋",
        predicate: "位于",
        object: "七号门内",
        evidenceQuote: "赵四、林秋位于七号门内",
        validFrom: 5,
        validUntil: null,
        status: "candidate",
      },
    ]);
  });

  it("defaults temporalFacts to [] when absent", async () => {
    const { ctx, provider } = buildHarness();
    provider.when(() => true, JSON.stringify({ chapter: 5 }));
    const agent = new ExtractorAgent();
    const out = await agent.invoke(input, ctx);
    expect(out.temporalFacts).toEqual([]);
    // legacy-compatible: no catalog when nothing qualifies
    expect(out.evidenceCatalog).toBeUndefined();
  });
});

describe("ExtractorAgent evidenceCatalog", () => {
  it("indexes valid verbatim evidenceQuote with stable category/index refs", async () => {
    const { ctx, provider } = buildHarness();
    const chapterText = "林秋立于殿前。赵四转身离去。门外有人低语。";
    provider.when(
      () => true,
      JSON.stringify({
        chapter: 5,
        characterActions: [
          { actor: "林秋", action: "立于殿前", evidenceQuote: "林秋立于殿前" },
          { actor: "赵四", action: "离去", evidenceQuote: "赵四转身离去" },
        ],
        locationChanges: [
          { who: "林秋", to: "殿前", evidenceQuote: "林秋立于殿前" },
        ],
        temporalFacts: [
          {
            subject: "林秋",
            predicate: "at_location",
            object: "青阳殿",
            evidenceQuote: "林秋立于殿前",
          },
        ],
      }),
    );
    const agent = new ExtractorAgent();
    const out = await agent.invoke(
      { ...input, chapterText },
      ctx,
    );

    expect(out.evidenceCatalog).toEqual([
      {
        ref: "characterActions/0",
        category: "characterActions",
        index: 0,
        quote: "林秋立于殿前",
      },
      {
        ref: "characterActions/1",
        category: "characterActions",
        index: 1,
        quote: "赵四转身离去",
      },
      {
        ref: "locationChanges/0",
        category: "locationChanges",
        index: 0,
        quote: "林秋立于殿前",
      },
      {
        ref: "temporalFacts/0",
        category: "temporalFacts",
        index: 0,
        quote: "林秋立于殿前",
      },
    ]);
    expect(out.evidenceArtifactHash).toBe(hashReconcilerEvidenceArtifact(
      out as unknown as Readonly<Record<string, unknown>>,
      out.evidenceCatalog ?? [],
    ));
  });

  it("rejects empty/whitespace quotes and quotes absent from chapterText", async () => {
    const { ctx, provider } = buildHarness();
    const chapterText = "林秋立于殿前。";
    provider.when(
      () => true,
      JSON.stringify({
        chapter: 5,
        characterActions: [
          { actor: "林秋", evidenceQuote: "   " },
          { actor: "林秋", evidenceQuote: "" },
          { actor: "林秋", evidenceQuote: "正文里根本没有这句话" },
          { actor: "林秋", evidenceQuote: "林秋立于殿前" },
        ],
        // model may also stuff a fake catalog — must be ignored (host-owned)
        evidenceCatalog: [
          {
            ref: "characterActions/99",
            category: "characterActions",
            index: 99,
            quote: "伪造",
          },
        ],
      }),
    );
    const agent = new ExtractorAgent();
    const out = await agent.invoke({ ...input, chapterText }, ctx);

    expect(out.evidenceCatalog).toEqual([
      {
        ref: "characterActions/3",
        category: "characterActions",
        index: 3,
        quote: "林秋立于殿前",
      },
    ]);
    expect(out.evidenceCatalog?.some((e) => e.quote === "伪造")).toBe(false);
  });

  it("rejects multiline, overlong, multi-sentence, and whole-chapter quotes", async () => {
    const { ctx, provider } = buildHarness();
    const overlong = "长".repeat(241);
    const wholeChapter = [
      `林秋举起灯。赵四关上门。${overlong}`,
      "门外传来脚步",
      "Lin stayed. Zhao arrived.",
      "林秋沉默……赵四离开",
    ].join("\n");
    provider.when(
      () => true,
      JSON.stringify({
        chapter: 5,
        characterActions: [
          { actor: "林秋", evidenceQuote: "林秋举起灯" },
          { actor: "林秋", evidenceQuote: "林秋举起灯。赵四关上门。" },
          { actor: "门外", evidenceQuote: `${overlong}\n门外传来脚步` },
          { actor: "旁白", evidenceQuote: overlong },
          { actor: "旁白", evidenceQuote: wholeChapter },
          { actor: "Lin", evidenceQuote: "Lin stayed. Zhao arrived" },
          { actor: "林秋", evidenceQuote: "林秋沉默……赵四离开" },
        ],
      }),
    );

    const out = await new ExtractorAgent().invoke(
      { ...input, chapterText: wholeChapter },
      ctx,
    );

    expect(out.characterActions).toHaveLength(7);
    expect(out.evidenceCatalog).toEqual([
      {
        ref: "characterActions/0",
        category: "characterActions",
        index: 0,
        quote: "林秋举起灯",
      },
    ]);
  });

  it("keeps candidate arrays intact when quotes fail catalog gate", async () => {
    const { ctx, provider } = buildHarness();
    provider.when(
      () => true,
      JSON.stringify({
        chapter: 5,
        temporalFacts: [
          {
            subject: "赵四、林秋",
            predicate: "位于",
            object: "七号门内",
            evidenceQuote: "赵四、林秋位于七号门内",
          },
        ],
      }),
    );
    const agent = new ExtractorAgent();
    const out = await agent.invoke(input, ctx);
    expect(out.temporalFacts).toHaveLength(2);
    expect(out.evidenceCatalog).toBeUndefined();
  });

  it("skips non-object candidates when building catalog", async () => {
    const { ctx, provider } = buildHarness();
    const chapterText = "有人说话。";
    provider.when(
      () => true,
      JSON.stringify({
        chapter: 5,
        characterActions: [
          "not-an-object",
          { evidenceQuote: "有人说话" },
        ],
      }),
    );
    const agent = new ExtractorAgent();
    const out = await agent.invoke({ ...input, chapterText }, ctx);
    expect(out.characterActions).toHaveLength(2);
    expect(out.evidenceCatalog).toEqual([
      {
        ref: "characterActions/1",
        category: "characterActions",
        index: 1,
        quote: "有人说话",
      },
    ]);
    expect(out.evidenceSourceHash).toBe(hashReconcilerEvidenceSource(chapterText));
  });

  it("keeps the trusted input chapter when model JSON tries to relabel evidence", async () => {
    const { ctx, provider } = buildHarness();
    provider.when(
      () => true,
      JSON.stringify({
        chapter: 999,
        characterActions: [
          { character: "林秋", action: "登场", evidenceQuote: "林秋登场" },
        ],
      }),
    );
    const agent = new ExtractorAgent();
    const out = await agent.invoke({ ...input, chapterText: "林秋登场。" }, ctx);
    expect(out.chapter).toBe(input.chapterNumber);
    expect(out.evidenceCatalog?.[0]?.ref).toBe("characterActions/0");
  });
});
