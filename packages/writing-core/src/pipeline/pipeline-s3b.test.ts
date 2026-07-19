import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentName, ChapterSummary, CodexEntry, OutlineDocument, OutlineNode, RouterConfig, RuntimeState } from "@muses/writing-contracts";
import { emptyRuntimeState } from "@muses/writing-contracts";
import { CodexStore } from "../codex/fs-codex-store.js";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { createEmptyOutlineDocument } from "../outline/outline-defaults.js";
import { Router } from "../routing/router.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { AgentRegistry, type AgentContext, type AgentHandler } from "./agent-registry.js";
import { Pipeline } from "./pipeline.js";

const ts = "2026-06-20T00:00:00.000Z";

function buildHarness() {
  const bus = new EventBus();
  const router = new Router({
    defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
    routes: [],
  } satisfies RouterConfig);
  const snapshotStore = new InMemorySnapshotStore();
  const registry = new AgentRegistry();
  const runtime = new MockAgentRuntime();
  return { bus, router, snapshotStore, registry, runtime };
}

function makeCapturingHandler<T>(
  name: AgentName,
  result: T,
): { handler: AgentHandler<unknown, T>; calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    handler: {
      name,
      invoke: async (input: unknown, _ctx: AgentContext): Promise<T> => {
        calls.push(input);
        return result;
      },
    },
  };
}

function summary(chapter: number, title: string): ChapterSummary {
  return { chapter, title, characters: [], events: `${title} events`, kind: "chapter" };
}

function stateWithSummary(title = "legacy summary"): RuntimeState {
  const state = emptyRuntimeState();
  state.codexSeeded = true;
  state.summaries = [summary(1, title)];
  return state;
}

function charEntry(): CodexEntry {
  return {
    id: "codex:character:lin",
    kind: "character",
    name: "林烬",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    legacyKeys: ["characters/lin"],
    createdAt: ts,
    updatedAt: ts,
    data: { role: "protagonist", knownInfo: [], unknownInfo: [] },
  } as CodexEntry;
}

function withChapter(doc: OutlineDocument, id: string, pipelineChapter: number, aiSummary?: ChapterSummary): OutlineDocument {
  const root = doc.nodes[doc.rootId]!;
  const node: OutlineNode = {
    id,
    type: "chapter",
    version: 0,
    title: `Chapter ${pipelineChapter}`,
    synopsis: {
      synopsisTemplate: "chapter-default",
      summary: "",
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "human_draft",
    },
    contentStatus: "planned",
    provenance: { source: "human" },
    children: [],
    pipelineChapter,
    wordCount: 0,
    ...(aiSummary ? { aiSummary } : {}),
    createdAt: ts,
    updatedAt: ts,
  };
  return {
    ...doc,
    nodes: {
      ...doc.nodes,
      [doc.rootId]: { ...root, children: [...root.children, id] },
      [id]: node,
    },
  };
}

function outlineWithSummary(title: string): OutlineDocument {
  return withChapter(createEmptyOutlineDocument("book", "Book"), "ch-1", 1, summary(1, title));
}

function storeWithEntry(): { store: CodexStore; dispose: () => void } {
  const bookRoot = mkdtempSync(join(tmpdir(), "muses-pipeline-s3b-"));
  const store = CodexStore.load(bookRoot);
  const {
    version: _version,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    ...input
  } = charEntry();
  store.create(input);
  return { store, dispose: () => rmSync(bookRoot, { recursive: true, force: true }) };
}

async function capturePlannerInput(pipe: Pipeline, registry: AgentRegistry): Promise<Record<string, unknown>> {
  const planner = makeCapturingHandler("planner", { memo: "ok" });
  registry.register(planner.handler);
  pipe.beginChapter(2);
  await pipe.plan({ chapterNumber: 2 });
  return planner.calls[0] as Record<string, unknown>;
}

describe("Pipeline S3b outline summary read model injection", () => {
  const disposers: Array<() => void> = [];
  afterEach(() => {
    for (const dispose of disposers.splice(0)) dispose();
  });

  it("passes outline summaries into planner context when codexSeeded=true", async () => {
    const { store, dispose } = storeWithEntry();
    disposers.push(dispose);
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book", initialState: stateWithSummary(), codexStore: store });
    pipe.setOutlineDocument(outlineWithSummary("outline summary"));

    const input = await capturePlannerInput(pipe, h.registry);

    expect(input.recentSummaries).toContain("outline summary events");
    expect(input.recentSummaries).not.toContain("legacy summary events");
  });

  it("falls back to RuntimeState summaries when no outline document is set", async () => {
    const { store, dispose } = storeWithEntry();
    disposers.push(dispose);
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book", initialState: stateWithSummary(), codexStore: store });

    const input = await capturePlannerInput(pipe, h.registry);

    expect(input.recentSummaries).toContain("legacy summary events");
  });

  it("keeps RuntimeState summaries for codexSeeded=false even when outline document is set", async () => {
    const { store, dispose } = storeWithEntry();
    disposers.push(dispose);
    const h = buildHarness();
    const state = stateWithSummary();
    state.codexSeeded = false;
    const pipe = new Pipeline({ ...h, bookId: "book", initialState: state, codexStore: store });
    pipe.setOutlineDocument(outlineWithSummary("outline summary"));

    const input = await capturePlannerInput(pipe, h.registry);

    expect(input.recentSummaries).toContain("legacy summary events");
    expect(input.recentSummaries).not.toContain("outline summary events");
  });

  it("clears a previous outline document when setOutlineDocument(undefined) is called", async () => {
    const { store, dispose } = storeWithEntry();
    disposers.push(dispose);
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book", initialState: stateWithSummary(), codexStore: store });
    pipe.setOutlineDocument(outlineWithSummary("outline summary"));
    pipe.setOutlineDocument(undefined);

    const input = await capturePlannerInput(pipe, h.registry);

    expect(input.recentSummaries).toContain("legacy summary events");
    expect(input.recentSummaries).not.toContain("outline summary events");
  });
});
