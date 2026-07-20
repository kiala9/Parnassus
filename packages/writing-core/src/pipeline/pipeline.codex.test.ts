import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AgentName,
  AuditReport,
  CodexEntry,
  OutlineNode,
  RouterConfig,
  RuntimeState,
} from "@muses/writing-contracts";
import { emptyRuntimeState } from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import { Router } from "../routing/router.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { AgentRegistry, type AgentContext, type AgentHandler } from "./agent-registry.js";
import { Pipeline, selectCodexForChapter } from "./pipeline.js";
import { CodexStore } from "../codex/fs-codex-store.js";
import {
  addPlan,
  createEmptyOutlineDocument,
  createNode,
  getChildren,
  setActivePlan,
} from "../outline/index.js";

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
): {
  handler: AgentHandler<unknown, T>;
  calls: unknown[];
  contexts: AgentContext[];
} {
  const calls: unknown[] = [];
  const contexts: AgentContext[] = [];
  return {
    calls,
    contexts,
    handler: {
      name,
      invoke: async (input: unknown, ctx: AgentContext): Promise<T> => {
        calls.push(input);
        contexts.push(ctx);
        return result;
      },
    },
  };
}

function makeAuditReport(chapter: number): AuditReport {
  return {
    reportId: `r-${chapter}-1`,
    generatedAt: "2026-05-20T00:00:00Z",
    chapter,
    passed: true,
    issues: [],
    summary: "ok",
    generatedBy: {
      agent: { name: "auditor", version: "0.0.1" },
      promptRef: {
        agent: "auditor",
        version: "0.0.1",
        language: "zh",
        domain: "webnovel",
      },
      model: "mock-model",
      provider: "mock",
    },
  };
}

function charEntry(id: string, runtimeId: string): CodexEntry {
  return {
    id,
    kind: "character",
    name: "林烬",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    legacyKeys: [`characters/${runtimeId}`],
    createdAt: "t",
    updatedAt: "t",
    data: { role: "protagonist", contrastDetail: "冷面热心" },
  } as CodexEntry;
}

function worldRule(id: string): CodexEntry {
  return {
    id,
    kind: "world_rule",
    name: "灵气规则",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    legacyKeys: [],
    createdAt: "t",
    updatedAt: "t",
    data: { ruleType: "general", scope: "universal", constraints: ["不得越化境"] },
  } as CodexEntry;
}

function stateWithCharacter(): RuntimeState {
  return {
    ...emptyRuntimeState(),
    codexSeeded: true,
    characters: [
      {
        id: "lin",
        name: "林烬",
        role: "protagonist",
        tags: [],
        aliases: [],
        knownInfo: [],
        unknownInfo: [],
      },
    ],
  };
}

function hookEntry(id: string, description: string): CodexEntry {
  return {
    id,
    kind: "hook",
    name: "未来暗线",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "architect",
    legacyKeys: [],
    createdAt: "t",
    updatedAt: "t",
    data: {
      description,
      type: "mystery",
      startChapter: 1,
      hookStatus: "planted",
      lastAdvancedChapter: 1,
    },
  } as CodexEntry;
}

function chapterNode(
  title: string,
  pipelineChapter: number,
): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
  return {
    type: "chapter",
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: "chapter-default",
      summary: "",
      beats: [
        {
          id: "beat-1",
          kind: "premise",
          text: "linked beat",
          codexLinkIds: [],
          provenance: { source: "human" },
        },
      ],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "human_draft",
    },
    contentStatus: "planned",
    provenance: { source: "human" },
    children: [],
    pipelineChapter,
    wordCount: 0,
  };
}

function storeWithEntries(entries: readonly CodexEntry[]): { store: CodexStore; dispose: () => void } {
  const bookRoot = mkdtempSync(join(tmpdir(), "muses-pipeline-codex-"));
  const store = CodexStore.load(bookRoot);
  for (const entry of entries) {
    const {
      version: _version,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...input
    } = entry;
    store.create(input);
  }
  return {
    store,
    dispose: () => rmSync(bookRoot, { recursive: true, force: true }),
  };
}

describe("selectCodexForChapter", () => {
  it("selects live character entries by legacy runtime id and ignores non-live characters", () => {
    const lin = charEntry("codex:character:lin", "lin");
    const ghost = charEntry("codex:character:ghost", "ghost");
    const rule = worldRule("codex:world_rule:r1");

    const selected = selectCodexForChapter([lin, ghost, rule], stateWithCharacter().characters, 5);

    expect(selected.codex).toEqual([lin, ghost, rule]);
    expect(selected.codexSelectIds).toEqual(["codex:character:lin"]);
  });
});

describe("Pipeline codex read-path wiring", () => {
  const disposers: Array<() => void> = [];
  afterEach(() => {
    for (const dispose of disposers.splice(0)) dispose();
  });

  it("passes codex into planner, composer, and auditor only when a codexStore is configured", async () => {
    const entries = [
      charEntry("codex:character:lin", "lin"),
      worldRule("codex:world_rule:r1"),
    ];
    const withStore = storeWithEntries(entries);
    disposers.push(withStore.dispose);

    const h = buildHarness();
    const planner = makeCapturingHandler("planner", { memo: "ok" });
    const composer = makeCapturingHandler("composer", { draftPlan: "ok" });
    const writer = makeCapturingHandler("writer", {
      chapterTitle: "章一",
      chapterText: "正文",
    });
    const auditor = makeCapturingHandler("auditor", makeAuditReport(5));
    h.registry.register(planner.handler);
    h.registry.register(composer.handler);
    h.registry.register(writer.handler);
    h.registry.register(auditor.handler);

    const pipe = new Pipeline({
      ...h,
      bookId: "book",
      initialState: stateWithCharacter(),
      codexStore: withStore.store,
    });
    pipe.beginChapter(5);
    await pipe.plan({ chapterNumber: 5 });
    pipe.approvePlanMemo();
    await pipe.compose({ plan: { frontmatter: { chapter: 5 }, body: "林烬入场" } });
    await pipe.write({});
    pipe.auditOnly();
    await pipe.audit({ chapterNumber: 5, chapterText: "正文" });

    expect(planner.calls[0]).toMatchObject({
      chapterNumber: 5,
      codexConstraints: expect.stringContaining("不得越化境"),
    });
    expect(composer.calls[0]).toMatchObject({
      codex: expect.arrayContaining([
        expect.objectContaining({ id: "codex:character:lin" }),
        expect.objectContaining({ id: "codex:world_rule:r1" }),
      ]),
      codexSelectIds: ["codex:character:lin"],
    });
    expect(auditor.calls[0]).toMatchObject({
      chapterNumber: 5,
      codex: expect.arrayContaining([
        expect.objectContaining({ id: "codex:character:lin" }),
        expect.objectContaining({ id: "codex:world_rule:r1" }),
      ]),
    });
    expect(writer.contexts[0]?.toolHost?.tools.map((tool) => tool.name).sort()).toEqual([
      "read_codex_entry",
      "search_codex",
    ]);

    const legacy = buildHarness();
    const legacyPlanner = makeCapturingHandler("planner", { memo: "ok" });
    const legacyComposer = makeCapturingHandler("composer", { draftPlan: "ok" });
    const legacyWriter = makeCapturingHandler("writer", {
      chapterTitle: "章一",
      chapterText: "正文",
    });
    const legacyAuditor = makeCapturingHandler("auditor", makeAuditReport(5));
    legacy.registry.register(legacyPlanner.handler);
    legacy.registry.register(legacyComposer.handler);
    legacy.registry.register(legacyWriter.handler);
    legacy.registry.register(legacyAuditor.handler);

    const noStorePipe = new Pipeline({
      ...legacy,
      bookId: "book",
      initialState: stateWithCharacter(),
    });
    noStorePipe.beginChapter(5);
    await expect(noStorePipe.plan({ chapterNumber: 5 })).rejects.toThrow(
      /Pipeline\.narrativeReadModelFor: CodexStore unavailable/,
    );
  });

  // RETIRE-b: the codexSeeded half of this guard is gone. It existed to stop a
  // partial Codex competing with the legacy compatibility context; that context
  // no longer exists, and the readiness gate already blocks generation until the
  // migration commits. The store alone now gates the tool host.
  it("exposes the Codex tool host whenever a store is present, regardless of codexSeeded", async () => {
    const withStore = storeWithEntries([
      charEntry("codex:character:lin", "lin"),
    ]);
    disposers.push(withStore.dispose);
    const h = buildHarness();
    const planner = makeCapturingHandler("planner", { memo: "ok" });
    const composer = makeCapturingHandler("composer", { draftPlan: "ok" });
    const writer = makeCapturingHandler("writer", {
      chapterTitle: "章一",
      chapterText: "正文",
    });
    h.registry.register(planner.handler);
    h.registry.register(composer.handler);
    h.registry.register(writer.handler);
    const legacyState = { ...stateWithCharacter(), codexSeeded: false };
    const pipe = new Pipeline({
      ...h,
      bookId: "legacy-with-store",
      initialState: legacyState,
      codexStore: withStore.store,
    });

    pipe.beginChapter(5);
    await pipe.plan({ chapterNumber: 5 });
    pipe.approvePlanMemo();
    await pipe.compose({ plan: { frontmatter: { chapter: 5 }, body: "林烬入场" } });
    await pipe.write({});

    const toolHost = writer.contexts[0]?.toolHost;
    expect(toolHost).toBeDefined();
    // Read-only surface: exactly the two Codex read tools, no mutation path.
    expect(toolHost?.tools.map((tool) => tool.name).sort()).toEqual([
      "read_codex_entry",
      "search_codex",
    ]);
  });

  it("replaces prefilled Planner slots with chapter-filtered canonical slots", async () => {
    const futureCharacter = {
      ...charEntry("codex:character:future", "future"),
      name: "FUTURE_PLANNER_CHARACTER_MUST_NOT_LEAK",
      revealChapter: 99,
      data: {
        role: "protagonist",
        currentState: "FUTURE_PLANNER_STATE_MUST_NOT_LEAK",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    } as CodexEntry;
    const futureHook = {
      ...hookEntry("codex:hook:future", "FUTURE_PLANNER_HOOK_MUST_NOT_LEAK"),
      revealChapter: 99,
    } as CodexEntry;
    const withStore = storeWithEntries([futureCharacter, futureHook]);
    disposers.push(withStore.dispose);
    const h = buildHarness();
    const planner = makeCapturingHandler("planner", { memo: "ok" });
    h.registry.register(planner.handler);
    const pipe = new Pipeline({
      ...h,
      bookId: "future-filter",
      initialState: { ...emptyRuntimeState(), codexSeeded: true },
      codexStore: withStore.store,
    });

    pipe.beginChapter(5);
    await pipe.plan({
      chapterNumber: 5,
      protagonistState: "PREFILLED_FUTURE_STATE_MUST_NOT_SURVIVE",
      relevantThreads: "PREFILLED_FUTURE_HOOK_MUST_NOT_SURVIVE",
      recyclableHooks: "PREFILLED_FUTURE_HOOK_MUST_NOT_SURVIVE",
    });

    expect(planner.calls[0]).not.toHaveProperty("protagonistState");
    expect(planner.calls[0]).not.toHaveProperty("relevantThreads");
    expect(planner.calls[0]).not.toHaveProperty("recyclableHooks");
    expect(JSON.stringify(planner.calls[0])).not.toContain("FUTURE_");

    await pipe.dispatchStandalone({
      agent: "planner",
      stage: "planning",
      chapter: 5,
      input: {
        chapterNumber: 99,
        protagonistState: "STANDALONE_FUTURE_STATE_MUST_NOT_SURVIVE",
        relevantThreads: "STANDALONE_FUTURE_HOOK_MUST_NOT_SURVIVE",
      },
    });
    expect(planner.calls[1]).toMatchObject({ chapterNumber: 5 });
    expect(planner.calls[1]).not.toHaveProperty("protagonistState");
    expect(planner.calls[1]).not.toHaveProperty("relevantThreads");
    expect(JSON.stringify(planner.calls[1])).not.toContain("FUTURE_");
  });

  it("resolves active-plan, beat, and node-level Outline Codex links for Composer", async () => {
    const withStore = storeWithEntries([
      charEntry("codex:character:lin", "lin"),
    ]);
    disposers.push(withStore.dispose);
    const h = buildHarness();
    const planner = makeCapturingHandler("planner", { memo: "ok" });
    const composer = makeCapturingHandler("composer", { draftPlan: "ok" });
    h.registry.register(planner.handler);
    h.registry.register(composer.handler);

    let document = createEmptyOutlineDocument("book", "Book");
    document = createNode(document, document.rootId, chapterNode("第五章", 5));
    const chapter = getChildren(document, document.rootId)[0]!;
    document = addPlan(document, chapter.id, {
      nodeId: chapter.id,
      memo: "memo",
      goal: "goal",
      threadRefs: [],
      status: "approved",
      derivedFromNodeVersion: chapter.version,
      resolvedCodexSnapshot: {},
      usedContext: {
        bibleSections: [],
        codexEntryIds: ["codex:character:plan-linked"],
        neighborNodes: [],
        chapterSummaries: [],
      },
      source: "planner",
    });
    const planId = Object.keys(document.plans)[0]!;
    document = setActivePlan(document, chapter.id, planId);
    const timestamp = document.updatedAt;
    document = {
      ...document,
      nodes: {
        ...document.nodes,
        [chapter.id]: {
          ...document.nodes[chapter.id]!,
          synopsis: {
            ...document.nodes[chapter.id]!.synopsis,
            beats: document.nodes[chapter.id]!.synopsis.beats.map((beat) =>
              beat.id === "beat-1"
                ? { ...beat, codexLinkIds: ["link-beat"] }
                : beat,
            ),
          },
        },
      },
      codexLinks: {
        "link-beat": {
          id: "link-beat",
          nodeId: chapter.id,
          beatId: "beat-1",
          entryId: "codex:character:beat-linked",
          role: "participant",
          resolvedName: "Beat linked",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        "link-node": {
          id: "link-node",
          nodeId: chapter.id,
          entryId: "codex:character:node-linked",
          role: "participant",
          resolvedName: "Node linked",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      },
    };

    const pipeline = new Pipeline({
      ...h,
      bookId: "book",
      initialState: stateWithCharacter(),
      codexStore: withStore.store,
    });
    pipeline.setOutlineDocument(document);
    pipeline.beginChapter(5);
    await pipeline.plan({ chapterNumber: 5 });
    pipeline.approvePlanMemo();
    await pipeline.compose({
      plan: { frontmatter: { chapter: 5 }, body: "林烬入场" },
    });

    expect(composer.calls[0]).toMatchObject({
      outlineCodexEntryIds: [
        "codex:character:beat-linked",
        "codex:character:node-linked",
        "codex:character:plan-linked",
      ],
    });
  });

  it("narrative read model fails without CodexStore and uses list() when supplied", async () => {
    const withStore = storeWithEntries([charEntry("codex:character:lin", "lin")]);
    disposers.push(withStore.dispose);
    const listSpy = vi.spyOn(withStore.store, "list");

    const h = buildHarness();
    const composer = makeCapturingHandler("composer", { draftPlan: "ok" });
    h.registry.register(makeCapturingHandler("planner", { memo: "ok" }).handler);
    h.registry.register(composer.handler);
    h.registry.register(makeCapturingHandler("writer", {
      chapterTitle: "章一",
      chapterText: "正文",
    }).handler);

    const seeded = { ...stateWithCharacter(), codexSeeded: true };
    const pipe = new Pipeline({
      ...h,
      bookId: "book-with-store",
      initialState: seeded,
      codexStore: withStore.store,
    });
    pipe.beginChapter(5);
    await pipe.plan({ chapterNumber: 5 });
    pipe.approvePlanMemo();
    listSpy.mockClear();
    await pipe.compose({ plan: { frontmatter: { chapter: 5 }, body: "林烬入场" } });
    expect(listSpy).toHaveBeenCalled();

    const bare = buildHarness();
    bare.registry.register(makeCapturingHandler("planner", { memo: "ok" }).handler);
    bare.registry.register(makeCapturingHandler("composer", { draftPlan: "ok" }).handler);
    const noStorePipe = new Pipeline({
      ...bare,
      bookId: "book-no-store",
      initialState: seeded,
    });
    noStorePipe.rehydrateForRetry({
      chapter: 5,
      targetPhase: "awaiting_compose",
    });
    await expect(noStorePipe.compose({ plan: { frontmatter: { chapter: 5 }, body: "林烬入场" } })).rejects.toThrow(
      /Pipeline\.narrativeReadModelFor: CodexStore unavailable/,
    );

    const noStorePipeNull = new Pipeline({
      ...bare,
      bookId: "book-no-store-null",
      initialState: seeded,
    });
    noStorePipeNull.rehydrateForRetry({
      chapter: 5,
      targetPhase: "awaiting_compose",
    });
    await expect(noStorePipeNull.compose(null as any)).rejects.toThrow(
      /Pipeline\.narrativeReadModelFor: CodexStore unavailable/,
    );
  });

  it("plan always strips caller readModel and deletes raw codex while populating canonical slots", async () => {
    const withStore = storeWithEntries([charEntry("codex:character:lin", "lin")]);
    disposers.push(withStore.dispose);

    const h = buildHarness();
    const planner = makeCapturingHandler("planner", { memo: "ok" });
    h.registry.register(planner.handler);

    const pipe = new Pipeline({
      ...h,
      bookId: "book-plan-stale-readmodel",
      initialState: stateWithCharacter(),
      codexStore: withStore.store,
    });
    pipe.beginChapter(5);
    await pipe.plan({
      chapterNumber: 5,
      readModel: {
        characters: [{ id: "stale", name: "STALE", role: "ally", aliases: [], tags: [], knownInfo: [], unknownInfo: [] }],
        hooks: [],
        secrets: [],
        summaries: [],
      },
      codex: [{ id: "stale-codex" }] as any,
    });

    const call = planner.calls[0] as { readModel?: unknown; codex?: unknown; protagonistState?: string };
    expect(call.readModel).toBeUndefined();
    expect(call.codex).toBeUndefined();
    expect(call.protagonistState).toContain("protagonist");

    const noStorePipe = new Pipeline({
      ...buildHarness(),
      bookId: "book-plan-null-input",
      initialState: stateWithCharacter(),
    });
    noStorePipe.beginChapter(5);
    await expect(noStorePipe.plan(null as any)).rejects.toThrow(
      /Pipeline\.narrativeReadModelFor: CodexStore unavailable/,
    );
  });

  it("compose always overwrites caller readModel with store projection", async () => {
    const withStore = storeWithEntries([charEntry("codex:character:lin", "lin")]);
    disposers.push(withStore.dispose);

    const h = buildHarness();
    const composer = makeCapturingHandler("composer", { draftPlan: "ok" });
    h.registry.register(makeCapturingHandler("planner", { memo: "ok" }).handler);
    h.registry.register(composer.handler);

    const seeded = { ...stateWithCharacter(), codexSeeded: true };
    const pipe = new Pipeline({
      ...h,
      bookId: "book-stale-readmodel",
      initialState: seeded,
      codexStore: withStore.store,
    });
    pipe.beginChapter(5);
    await pipe.plan({ chapterNumber: 5 });
    pipe.approvePlanMemo();
    await pipe.compose({
      plan: { frontmatter: { chapter: 5 }, body: "林烬入场" },
      readModel: {
        characters: [{ id: "stale", name: "STALE", role: "ally", aliases: [], tags: [], knownInfo: [], unknownInfo: [] }],
        hooks: [],
        secrets: [],
        summaries: [],
      },
    });

    const call = composer.calls[0] as { readModel?: { characters?: Array<{ id: string }> } };
    expect(call.readModel?.characters?.map((c) => c.id)).toContain("lin");
    expect(call.readModel?.characters?.map((c) => c.id)).not.toContain("stale");
  });

  it("audit injects store readModel and fails without CodexStore", async () => {
    const withStore = storeWithEntries([charEntry("codex:character:lin", "lin")]);
    disposers.push(withStore.dispose);

    const h = buildHarness();
    const auditor = makeCapturingHandler("auditor", makeAuditReport(5));
    h.registry.register(makeCapturingHandler("planner", { memo: "ok" }).handler);
    h.registry.register(makeCapturingHandler("composer", { draftPlan: "ok" }).handler);
    h.registry.register(makeCapturingHandler("writer", {
      chapterTitle: "章一",
      chapterText: "正文",
    }).handler);
    h.registry.register(auditor.handler);

    const pipe = new Pipeline({
      ...h,
      bookId: "book-audit-readmodel",
      initialState: stateWithCharacter(),
      codexStore: withStore.store,
    });
    pipe.beginChapter(5);
    await pipe.plan({ chapterNumber: 5 });
    pipe.approvePlanMemo();
    await pipe.compose({ plan: { frontmatter: { chapter: 5 }, body: "林烬入场" } });
    await pipe.write({});
    pipe.auditOnly();
    await pipe.audit({
      chapterNumber: 5,
      chapterText: "正文",
      readModel: {
        characters: [{ id: "stale", name: "STALE", role: "ally", aliases: [], tags: [], knownInfo: [], unknownInfo: [] }],
        hooks: [],
        secrets: [],
        summaries: [],
      },
    });

    const call = auditor.calls[0] as { readModel?: { characters?: Array<{ id: string }> }; codex?: unknown[] };
    expect(call.readModel?.characters?.map((c) => c.id)).toContain("lin");
    expect(call.readModel?.characters?.map((c) => c.id)).not.toContain("stale");
    expect(call.codex).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "codex:character:lin" }),
    ]));

    const bare = buildHarness();
    bare.registry.register(makeCapturingHandler("planner", { memo: "ok" }).handler);
    bare.registry.register(makeCapturingHandler("composer", { draftPlan: "ok" }).handler);
    bare.registry.register(makeCapturingHandler("writer", {
      chapterTitle: "章一",
      chapterText: "正文",
    }).handler);
    bare.registry.register(makeCapturingHandler("auditor", makeAuditReport(5)).handler);
    const noStore = new Pipeline({
      ...bare,
      bookId: "book-audit-no-store",
      initialState: stateWithCharacter(),
    });
    noStore.rehydrateForRetry({
      chapter: 5,
      targetPhase: "awaiting_audit",
      chapterTitle: "章五",
      chapterText: "正文",
    });
    await expect(noStore.audit({ chapterNumber: 5, chapterText: "正文" })).rejects.toThrow(
      /Pipeline\.narrativeReadModelFor: CodexStore unavailable/,
    );

    const noStoreNull = new Pipeline({
      ...bare,
      bookId: "book-audit-no-store-null",
      initialState: stateWithCharacter(),
    });
    noStoreNull.rehydrateForRetry({
      chapter: 5,
      targetPhase: "awaiting_audit",
      chapterTitle: "章五",
      chapterText: "正文",
    });
    await expect(noStoreNull.audit(null as any)).rejects.toThrow(
      /Pipeline\.narrativeReadModelFor: CodexStore unavailable/,
    );
  });

  it("unseeded planner filters future-reveal Codex characters from context", async () => {
    const future: CodexEntry = {
      ...charEntry("codex:character:future", "future"),
      name: "未来反派",
      revealChapter: 99,
      data: { role: "antagonist", currentState: "未来反派潜伏中", contrastDetail: "x" },
    } as CodexEntry;
    const live: CodexEntry = {
      ...charEntry("codex:character:lin", "lin"),
      data: { role: "protagonist", currentState: "林烬在北境", contrastDetail: "冷面热心" },
    } as CodexEntry;
    const withStore = storeWithEntries([live, future]);
    disposers.push(withStore.dispose);

    const h = buildHarness();
    const planner = makeCapturingHandler("planner", { memo: "ok" });
    h.registry.register(planner.handler);

    const pipe = new Pipeline({
      ...h,
      bookId: "book-unseeded-planner-reveal",
      initialState: { ...emptyRuntimeState(), codexSeeded: false },
      codexStore: withStore.store,
    });
    pipe.beginChapter(5);
    await pipe.plan({ chapterNumber: 5 });

    const dumped = JSON.stringify(planner.calls[0]);
    expect(dumped).toContain("林烬在北境");
    expect(dumped).not.toContain("未来反派");
  });

  it("dispatchStandalone for auditor enriches input with store readModel and fails without CodexStore", async () => {
    const withStore = storeWithEntries([charEntry("codex:character:lin", "lin")]);
    disposers.push(withStore.dispose);

    const h = buildHarness();
    const auditor = makeCapturingHandler("auditor", makeAuditReport(5));
    h.registry.register(auditor.handler);

    const pipe = new Pipeline({
      ...h,
      bookId: "book-dispatch-auditor",
      initialState: stateWithCharacter(),
      codexStore: withStore.store,
    });

    await pipe.dispatchStandalone({
      agent: "auditor",
      stage: "auditing",
      chapter: 5,
      input: {
        chapterNumber: 5,
        chapterText: "正文",
        readModel: {
          characters: [{ id: "stale", name: "STALE", role: "ally", aliases: [], tags: [], knownInfo: [], unknownInfo: [] }],
          hooks: [],
          secrets: [],
          summaries: [],
        },
      },
    });

    const call = auditor.calls[0] as { readModel?: { characters?: Array<{ id: string }> }; codex?: unknown[] };
    expect(call.readModel?.characters?.map((c) => c.id)).toContain("lin");
    expect(call.readModel?.characters?.map((c) => c.id)).not.toContain("stale");
    expect(call.codex).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "codex:character:lin" }),
    ]));

    const noStorePipe = new Pipeline({
      ...buildHarness(),
      bookId: "book-dispatch-auditor-no-store",
      initialState: stateWithCharacter(),
    });
    await expect(
      noStorePipe.dispatchStandalone({
        agent: "auditor",
        stage: "auditing",
        chapter: 5,
        input: { chapterNumber: 5, chapterText: "正文" },
      }),
    ).rejects.toThrow(/Pipeline\.narrativeReadModelFor: CodexStore unavailable/);
  });
});
