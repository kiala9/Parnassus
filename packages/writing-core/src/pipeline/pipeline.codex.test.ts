import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AgentName,
  AuditReport,
  CodexEntry,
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
    await noStorePipe.plan({ chapterNumber: 5 });
    noStorePipe.approvePlanMemo();
    await noStorePipe.compose({ plan: { frontmatter: { chapter: 5 }, body: "林烬入场" } });
    await noStorePipe.write({});
    noStorePipe.auditOnly();
    await noStorePipe.audit({ chapterNumber: 5, chapterText: "正文" });

    expect(legacyPlanner.calls[0]).not.toHaveProperty("codexConstraints");
    expect(legacyComposer.calls[0]).not.toHaveProperty("codex");
    expect(legacyComposer.calls[0]).not.toHaveProperty("codexSelectIds");
    expect(legacyAuditor.calls[0]).not.toHaveProperty("codex");
  });
});
