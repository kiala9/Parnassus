import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AgentName,
  AuditReport,
  RouterConfig,
  RuntimeState,
  StatePatchProposal,
} from "@muses/writing-contracts";
import { emptyRuntimeState } from "@muses/writing-contracts";
import { CodexStore } from "../codex/fs-codex-store.js";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { AgentRegistry, type AgentContext, type AgentHandler } from "./agent-registry.js";
import { Pipeline } from "./pipeline.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmpStore(): CodexStore {
  const dir = mkdtempSync(join(tmpdir(), "pipeline-codex-approve-"));
  dirs.push(dir);
  return CodexStore.load(dir);
}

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

function makeHandler<T>(name: AgentName, result: T): AgentHandler<unknown, T> {
  return {
    name,
    invoke: async () => result,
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

function makeProposal(chapter: number): StatePatchProposal {
  return {
    proposalId: `p-${chapter}-1`,
    generatedAt: "2026-05-20T00:00:00Z",
    generatedBy: {
      agent: "reconciler",
      agentVersion: "0.0.1",
      promptVersion: "0.0.1",
      model: "mock-model",
      provider: "mock",
    },
    chapter,
    jsonDelta: {
      chapter,
      characterOps: {
        upsert: [
          {
            id: "lin",
            name: "林惊蛰",
            role: "protagonist",
            aliases: [],
            tags: [],
            currentLocation: "北境",
          },
        ],
        remove: [],
      },
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
    },
    codexOps: [
      {
        type: "patch",
        id: "codex:character:lin",
        expectedVersion: 1,
        patch: {
          kind: "character",
          ops: [
            { op: "set", field: "name", value: "林惊蛰" },
            { op: "set", field: "data.role", value: "protagonist" },
          ],
        },
      },
    ],
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "test",
    decision: "pending",
  };
}

async function driveToApprove(pipe: Pipeline): Promise<RuntimeState> {
  pipe.beginChapter(3);
  await pipe.plan({});
  pipe.approvePlanMemo();
  await pipe.compose({});
  await pipe.write({});
  await pipe.extract({});
  await pipe.reconcile({});
  await pipe.audit({});
  return pipe.approve();
}

describe("Pipeline approve codexOps", () => {
  it("commits codexOps and refreshes RuntimeState from the committed CodexStore", async () => {
    const store = tmpStore();
    store.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist" },
    });
    store.upsert({
      kind: "character",
      id: "codex:character:zhou",
      name: "周",
      legacyKeys: ["characters/zhou"],
      data: { role: "ally" },
    });

    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    h.registry.register(makeHandler("reconciler", makeProposal(3)));
    h.registry.register(makeHandler("auditor", makeAuditReport(3)));

    const pipe = new Pipeline({
      ...h,
      bookId: "book",
      initialState: emptyRuntimeState(),
      codexStore: store,
    });

    const state = await driveToApprove(pipe);

    expect(store.get("codex:character:lin")?.name).toBe("林惊蛰");
    expect(state.characters.find((c) => c.id === "lin")).toMatchObject({
      id: "lin",
      name: "林惊蛰",
      currentLocation: "北境",
    });
    expect(state.characters.find((c) => c.id === "zhou")).toMatchObject({
      id: "zhou",
      name: "周",
    });
  });

  it("keeps omitted codexOps on the legacy applyDelta path", async () => {
    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    const proposal = { ...makeProposal(3) };
    delete proposal.codexOps;
    h.registry.register(makeHandler("reconciler", proposal));
    h.registry.register(makeHandler("auditor", makeAuditReport(3)));

    const pipe = new Pipeline({ ...h, bookId: "book", initialState: emptyRuntimeState() });
    const state = await driveToApprove(pipe);

    expect(state.characters.find((c) => c.id === "lin")).toMatchObject({
      id: "lin",
      name: "林惊蛰",
      currentLocation: "北境",
    });
  });

  it("does not add codexStore to no-store reconcile inputs", async () => {
    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    const reconciler = makeCapturingHandler("reconciler", makeProposal(3));
    h.registry.register(reconciler.handler);
    const pipe = new Pipeline({ ...h, bookId: "book" });

    pipe.beginChapter(3);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({ chapterNumber: 3, candidates: {}, currentTruth: emptyRuntimeState() });

    expect("codexStore" in (reconciler.calls[0] as Record<string, unknown>)).toBe(false);
  });

  it("does not add codexStore to no-store extraction-chain reconciler inputs", async () => {
    const h = buildHarness();
    h.registry.register(makeHandler("extractor", { chapter: 3, characterActions: [] }));
    const reconciler = makeCapturingHandler("reconciler", makeProposal(3));
    h.registry.register(reconciler.handler);
    const pipe = new Pipeline({ ...h, bookId: "book" });

    await pipe.runExtractionChain({
      chapterNumber: 3,
      chapterTitle: "章三",
      chapterText: "正文",
    });

    expect("codexStore" in (reconciler.calls[0] as Record<string, unknown>)).toBe(false);
  });
});
