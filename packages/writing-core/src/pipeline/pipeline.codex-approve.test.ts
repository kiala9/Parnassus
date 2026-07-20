import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
import { CodexProposalStore } from "../codex/codex-proposal-store.js";
import { hashReconcilerEvidenceSource } from "../codex/reconciler-mutation-emitter.js";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { AgentRegistry, type AgentContext, type AgentHandler } from "./agent-registry.js";
import { Pipeline } from "./pipeline.js";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";

let emptyCodexFixture: { store: CodexStore; dispose: () => void };
const dirs: string[] = [];

beforeEach(() => {
  emptyCodexFixture = emptyCodexStore();
});

afterEach(() => {
  emptyCodexFixture?.dispose();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmpStore(): CodexStore {
  const dir = mkdtempSync(join(tmpdir(), "pipeline-codex-approve-"));
  dirs.push(dir);
  return CodexStore.load(dir);
}

function tmpStores(): {
  codexStore: CodexStore;
  codexProposalStore: CodexProposalStore;
} {
  const dir = mkdtempSync(join(tmpdir(), "pipeline-recon-policy-"));
  dirs.push(dir);
  return {
    codexStore: CodexStore.load(dir),
    codexProposalStore: CodexProposalStore.load(dir),
  };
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
    // Codex-native, matching what the reconciler now emits.
    jsonDelta: {
      chapter,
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
            // Codex-native: this used to reach RuntimeState by routing the
            // legacy characterOps bucket, which RETIRE-b T9 removed.
            { op: "set", field: "data.currentLocation", value: "北境" },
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
  await driveToDecision(pipe);
  return pipe.approve();
}

function makePolicyProposal(id: string, version: number): StatePatchProposal {
  const proposal = { ...makeProposal(3) };
  delete proposal.codexOps;
  proposal.jsonDelta = {
    chapter: 3,
    summaryAppends: [],
    summaryConsolidations: [],
    notes: [],
  };
  proposal.codexEmission = {
    intents: [
      {
        action: "update",
        id,
        kind: "character",
        expectedVersion: version,
        baseVersion: version,
        patch: {
          kind: "character",
          ops: [{ op: "set", field: "data.currentLocation", value: "北境" }],
        },
        evidence: {
          note: "林秋抵达北境",
          refs: ["locationChanges/0"],
          field: "data.currentLocation",
          base: "山门",
          proposed: "北境",
        },
        sourceChapter: 3,
      },
      {
        action: "update",
        id,
        kind: "character",
        expectedVersion: version,
        baseVersion: version,
        patch: {
          kind: "character",
          ops: [
            {
              op: "set",
              field: "data.motivation",
              value: { surface: "查案", hidden: "复仇" },
            },
          ],
        },
        evidence: {
          note: "林秋表明查案动机",
          refs: ["characterActions/0"],
          field: "data.motivation",
          base: null,
          proposed: { surface: "查案", hidden: "复仇" },
        },
        sourceChapter: 3,
      },
    ],
    draftProposals: [],
    diagnostics: [],
  };
  return proposal;
}

async function driveToDecision(pipe: Pipeline): Promise<void> {
  pipe.beginChapter(3);
  await pipe.plan({});
  pipe.approvePlanMemo();
  await pipe.compose({});
  await pipe.write({});
  await pipe.extract({});
  await pipe.reconcile({});
  await pipe.audit({});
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

  it("keeps omitted codexOps on the legacy applyDelta path without populating empty codexStore", async () => {
    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    const proposal = { ...makeProposal(3) };
    delete proposal.codexOps;
    h.registry.register(makeHandler("reconciler", proposal));
    h.registry.register(makeHandler("auditor", makeAuditReport(3)));

    const pipe = new Pipeline({ ...h, bookId: "book", initialState: emptyRuntimeState(), codexStore: emptyCodexFixture.store });
    const state = await driveToApprove(pipe);

    expect(state.characters).toEqual([]);
    expect(emptyCodexFixture.store.list()).toEqual([]);
  });

  it("rejects a versionless checkpoint before entering applying so retry remains available", async () => {
    const store = tmpStore();
    store.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      data: { role: "protagonist" },
    });
    const proposal = makeProposal(3);
    proposal.codexOps = [{
      type: "patch",
      id: "codex:character:lin",
      patch: {
        kind: "character",
        ops: [{ op: "set", field: "name", value: "林惊蛰" }],
      },
    }];
    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    h.registry.register(makeHandler("reconciler", proposal));
    h.registry.register(makeHandler("auditor", makeAuditReport(3)));
    const pipe = new Pipeline({
      ...h,
      bookId: "book",
      initialState: emptyRuntimeState(),
      codexStore: store,
    });

    pipe.beginChapter(3);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});

    expect(() => pipe.approve()).toThrow(/requires proposal regeneration/);
    expect(pipe.phase()).toBe("awaiting_decisions");
    expect(pipe.pendingProposalView()?.proposalId).toBe(proposal.proposalId);
    expect(store.get("codex:character:lin")?.name).toBe("林");
  });

  it("rejects a stale versioned checkpoint before entering applying", async () => {
    const store = tmpStore();
    store.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      data: { role: "protagonist" },
    });
    const proposal = makeProposal(3);
    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    h.registry.register(makeHandler("reconciler", proposal));
    h.registry.register(makeHandler("auditor", makeAuditReport(3)));
    const pipe = new Pipeline({
      ...h,
      bookId: "book",
      initialState: emptyRuntimeState(),
      codexStore: store,
    });

    pipe.beginChapter(3);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    store.applyOps([{
      type: "patch",
      id: "codex:character:lin",
      expectedVersion: 1,
      patch: {
        kind: "character",
        ops: [{ op: "set", field: "name", value: "作者手改" }],
      },
    }], "manual");

    expect(() => pipe.approve()).toThrow(/version_mismatch.*expected 1 actual 2/);
    expect(pipe.phase()).toBe("awaiting_decisions");
    expect(pipe.pendingProposalView()?.proposalId).toBe(proposal.proposalId);
    expect(store.get("codex:character:lin")?.name).toBe("作者手改");
    expect(pipe.runtimeState()).toEqual(emptyRuntimeState());
  });

  it("rejects a live proposal from a different chapter without adopting it", async () => {
    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    h.registry.register(makeHandler("reconciler", makeProposal(4)));
    const pipe = new Pipeline({ ...h, bookId: "book" ,
    codexStore: emptyCodexFixture.store,
  });

    pipe.beginChapter(3);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    const lifecycleBeforeReconcile = h.bus.historyOf("proposal.lifecycle").length;

    await expect(pipe.reconcile({})).rejects.toThrow(
      /proposal chapter 4 does not match active chapter 3/,
    );
    expect(pipe.pendingProposalView()).toBeUndefined();
    expect(h.bus.historyOf("proposal.lifecycle")).toHaveLength(
      lifecycleBeforeReconcile,
    );
  });

  it("projects Codex store over unseeded V1 runtime state upon approve", async () => {
    const store = tmpStore();
    store.upsert({
      kind: "character",
      id: "codex:character:partial",
      name: "半成品条目",
      legacyKeys: ["characters/partial"],
      data: { role: "minor" },
    });
    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    const proposal = { ...makeProposal(3) };
    delete proposal.codexOps;
    h.registry.register(makeHandler("reconciler", proposal));
    h.registry.register(makeHandler("auditor", makeAuditReport(3)));
    const pipe = new Pipeline({
      ...h,
      bookId: "book",
      initialState: emptyRuntimeState(),
      codexStore: store,
    });

    const state = await driveToApprove(pipe);

    expect(state.codexSeeded).toBe(false);
    expect(state.characters).toEqual([
      expect.objectContaining({ id: "partial", name: "半成品条目" }),
    ]);
  });

  it("applies typed AUTO codexEmission on approve and projects committed Codex", async () => {
    const store = tmpStore();
    const existing = store.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林秋",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = { ...makeProposal(3) };
    delete proposal.codexOps;
    proposal.jsonDelta = {
      chapter: 3,
      summaryAppends: [
        {
          chapter: 3,
          title: "北境",
          characters: ["林秋"],
          events: "林秋抵达北境",
        },
      ],
      summaryConsolidations: [],
      notes: [],
    };
    proposal.codexEmission = {
      intents: [
        {
          action: "update",
          id: existing.id,
          kind: "character",
          expectedVersion: existing.version,
          baseVersion: existing.version,
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "data.currentLocation", value: "北境" }],
          },
          evidence: {
            note: "“林秋抵达北境”",
            refs: ["locationChanges/0"],
            field: "data.currentLocation",
            base: "山门",
            proposed: "北境",
          },
          sourceChapter: 3,
        },
      ],
      draftProposals: [],
      diagnostics: [],
    };

    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    h.registry.register(makeHandler("reconciler", proposal));
    h.registry.register(makeHandler("auditor", makeAuditReport(3)));
    const seeded = emptyRuntimeState();
    seeded.codexSeeded = true;
    const pipe = new Pipeline({
      ...h,
      bookId: "book",
      initialState: seeded,
      codexStore: store,
    });

    const state = await driveToApprove(pipe);

    expect(store.get(existing.id)).toMatchObject({
      version: existing.version + 1,
      data: expect.objectContaining({ currentLocation: "北境" }),
    });
    expect(state.characters.find((character) => character.id === "lin")).toMatchObject({
      name: "林秋",
      currentLocation: "北境",
    });
    expect(pipe.getLastApproveCodexChangedIds()).toEqual([existing.id]);
    expect(pipe.getLastApproveReconciliationDiagnostics()).toEqual([]);
    expect(h.snapshotStore.get(3)?.truth.characters.find((character) => character.id === "lin"))
      .toMatchObject({ currentLocation: "北境" });
    expect(state.summaries).toEqual([
      expect.objectContaining({ chapter: 3, events: "林秋抵达北境" }),
    ]);
  });

  it("persists PROPOSE changes as pending without blocking AUTO chapter approval", async () => {
    const { codexStore, codexProposalStore } = tmpStores();
    const existing = codexStore.create({
      kind: "character",
      id: "codex:character:lin",
      name: "林秋",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    h.registry.register(makeHandler("reconciler", makePolicyProposal(existing.id, existing.version)));
    h.registry.register(makeHandler("auditor", makeAuditReport(3)));
    const seeded = emptyRuntimeState();
    seeded.codexSeeded = true;
    const pipe = new Pipeline({
      ...h,
      bookId: "book",
      initialState: seeded,
      codexStore,
      codexProposalStore,
    });

    const state = await driveToApprove(pipe);

    expect(state.characters.find((character) => character.id === "lin"))
      .toMatchObject({ currentLocation: "北境" });
    expect(codexStore.get(existing.id)?.data).not.toHaveProperty("motivation");
    expect(codexProposalStore.list()).toEqual([
      expect.objectContaining({
        status: "pending",
        generatedBy: expect.objectContaining({ agent: "reconciler" }),
        intents: [
          expect.objectContaining({
            action: "update",
            patch: expect.objectContaining({
              ops: [expect.objectContaining({ field: "data.motivation" })],
            }),
          }),
        ],
      }),
    ]);
  });

  it("rejects a chapter with typed emission without persisting AUTO or proposals", async () => {
    const { codexStore, codexProposalStore } = tmpStores();
    const existing = codexStore.create({
      kind: "character",
      id: "codex:character:lin",
      name: "林秋",
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    h.registry.register(makeHandler("reconciler", makePolicyProposal(existing.id, existing.version)));
    h.registry.register(makeHandler("auditor", makeAuditReport(3)));
    const pipe = new Pipeline({
      ...h,
      bookId: "book",
      codexStore,
      codexProposalStore,
    });

    await driveToDecision(pipe);
    pipe.reject("作者拒绝本章");

    expect(codexStore.get(existing.id)).toEqual(existing);
    expect(codexProposalStore.list()).toEqual([]);
    expect(h.snapshotStore.get(3)).toBeUndefined();
    expect(pipe.getLastApproveCodexChangedIds()).toEqual([]);
  });

  it("rolls back AUTO and snapshot on an ordinary commit failure and keeps the gate retryable", async () => {
    class FailOnceSnapshotStore extends InMemorySnapshotStore {
      private fail = true;

      override commit(snapshot: Parameters<InMemorySnapshotStore["commit"]>[0]): void {
        super.commit(snapshot);
        if (this.fail) {
          this.fail = false;
          throw new Error("injected snapshot failure");
        }
      }
    }

    const { codexStore, codexProposalStore } = tmpStores();
    const existing = codexStore.create({
      kind: "character",
      id: "codex:character:lin",
      name: "林秋",
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const h = buildHarness();
    const snapshotStore = new FailOnceSnapshotStore();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    h.registry.register(makeHandler("reconciler", makePolicyProposal(existing.id, existing.version)));
    h.registry.register(makeHandler("auditor", makeAuditReport(3)));
    const pipe = new Pipeline({
      ...h,
      snapshotStore,
      bookId: "book",
      codexStore,
      codexProposalStore,
    });

    await driveToDecision(pipe);
    expect(() => pipe.approve()).toThrow(/injected snapshot failure/);
    expect(pipe.phase()).toBe("awaiting_decisions");
    expect(pipe.pendingProposalView()).toBeDefined();
    expect(codexStore.get(existing.id)).toEqual(existing);
    expect(codexProposalStore.list()).toEqual([]);
    expect(snapshotStore.get(3)).toBeUndefined();

    expect(() => pipe.approve()).not.toThrow();
    expect(pipe.phase()).toBe("completed");
    expect(codexStore.get(existing.id)?.data).toMatchObject({ currentLocation: "北境" });
    expect(codexProposalStore.list()).toHaveLength(1);
  });

  it("rehydrates typed emission losslessly and rejects incompatible checkpoint shapes", () => {
    const proposal = { ...makeProposal(3) };
    delete proposal.codexOps;
    proposal.jsonDelta = {
      chapter: 3,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
    };
    proposal.codexEmission = {
      intents: [
        {
          action: "update",
          id: "codex:character:lin",
          kind: "character",
          expectedVersion: 2,
          baseVersion: 2,
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "data.currentState", value: "受伤" }],
          },
          evidence: {
            note: "“林秋左肩旧伤裂开”",
            refs: ["physicalState/0"],
            field: "data.currentState",
            base: "正常",
            proposed: "受伤",
          },
          sourceChapter: 3,
        },
      ],
      draftProposals: [],
      diagnostics: [
        {
          code: "unresolved_target",
          target: "影子",
          message: "no match",
          candidateIds: [],
          refs: ["characterActions/1"],
        },
      ],
    };

    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book" ,
    codexStore: emptyCodexFixture.store,
  });
    pipe.rehydrateForRetry({
      chapter: 3,
      targetPhase: "awaiting_audit",
      reconcilerProposal: proposal,
    });

    expect(pipe.pendingProposalView()?.codexEmission).toEqual(proposal.codexEmission);

    const invalid = {
      ...proposal,
      codexOps: makeProposal(3).codexOps,
    } as unknown as StatePatchProposal;
    const other = new Pipeline({ ...buildHarness(), bookId: "book-2" ,
    codexStore: emptyCodexFixture.store,
  });
    expect(() => other.rehydrateForRetry({
      chapter: 3,
      targetPhase: "awaiting_audit",
      reconcilerProposal: invalid,
    })).toThrow(/mutually exclusive/);
  });

  it("rejects a retry proposal from a different chapter before mutating pipeline state", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book" ,
    codexStore: emptyCodexFixture.store,
  });

    expect(() => pipe.rehydrateForRetry({
      chapter: 3,
      targetPhase: "awaiting_audit",
      chapterText: "正文草稿",
      extractorCandidates: { candidates: [] },
      reconcilerProposal: makeProposal(4),
    })).toThrow(/proposal chapter 4 does not match retry chapter 3/);

    expect(pipe.chapter()).toBe(0);
    expect(pipe.phase()).toBe("idle");
    expect(pipe.pendingProposalView()).toBeUndefined();
  });

  it("reconcile fails without CodexStore when store is missing", async () => {
    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    const reconciler = makeCapturingHandler("reconciler", makeProposal(3));
    h.registry.register(reconciler.handler);
    const pipe = new Pipeline({ ...h, bookId: "book" });

    pipe.rehydrateForRetry({
      chapter: 3,
      targetPhase: "awaiting_reconcile",
      extractorCandidates: { chapter: 3 },
    });
    await expect(pipe.reconcile({ chapterNumber: 3, candidates: {} })).rejects.toThrow(
      /Pipeline\.narrativeReadModelFor: CodexStore unavailable/,
    );

    const pipeNull = new Pipeline({ ...h, bookId: "book-null" });
    pipeNull.rehydrateForRetry({
      chapter: 3,
      targetPhase: "awaiting_reconcile",
      extractorCandidates: { chapter: 3 },
    });
    await expect(pipeNull.reconcile(null as any)).rejects.toThrow(
      /Pipeline\.narrativeReadModelFor: CodexStore unavailable/,
    );
  });

  it("reconcile always overwrites caller readModel with store projection", async () => {
    const store = tmpStore();
    store.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林秋",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist" },
    });
    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    const reconciler = makeCapturingHandler("reconciler", makeProposal(3));
    h.registry.register(reconciler.handler);
    const pipe = new Pipeline({
      ...h,
      bookId: "book-reconcile-stale-readmodel",
      initialState: emptyRuntimeState(),
      codexStore: store,
    });

    pipe.beginChapter(3);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({
      chapterNumber: 3,
      candidates: {},
      readModel: {
        characters: [{ id: "stale", name: "STALE", role: "ally", aliases: [], tags: [], knownInfo: [], unknownInfo: [] }],
        hooks: [],
        secrets: [],
        summaries: [],
      },
    });

    const input = reconciler.calls[0] as {
      readModel?: { characters: Array<{ id: string }> };
    };
    expect(input.readModel?.characters?.map((c) => c.id)).toContain("lin");
    expect(input.readModel?.characters?.map((c) => c.id)).not.toContain("stale");
  });

  it("injects both CodexStore and the seeded narrative read model into Reconciler", async () => {
    const store = tmpStore();
    store.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林秋",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist" },
    });
    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    const reconciler = makeCapturingHandler("reconciler", makeProposal(3));
    h.registry.register(reconciler.handler);
    const seeded = emptyRuntimeState();
    seeded.codexSeeded = true;
    const pipe = new Pipeline({
      ...h,
      bookId: "book",
      initialState: seeded,
      codexStore: store,
    });

    pipe.beginChapter(3);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({
      chapterNumber: 3,
      candidates: {},
      currentTruth: seeded,
    });

    const input = reconciler.calls[0] as {
      codexStore?: CodexStore;
      readModel?: { characters: Array<{ name: string }> };
      trustedEvidenceSourceHash?: string;
    };
    expect(input.codexStore).toBe(store);
    expect(input.readModel?.characters).toEqual([
      expect.objectContaining({ name: "林秋" }),
    ]);
    expect(input.trustedEvidenceSourceHash).toBe(
      hashReconcilerEvidenceSource("正文"),
    );
  });

  it("runExtractionChain degrades with stable CodexStore unavailable error when store is missing", async () => {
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

    expect(reconciler.calls).toHaveLength(0);
    expect(pipe.extractionChainState()).toMatchObject({
      status: "degraded",
      error: expect.stringMatching(/Pipeline\.narrativeReadModelFor: CodexStore unavailable/),
    });
  });

  it("re-projects codexStore entries into newState upon approve even when codexSeeded is false", async () => {
    const store = tmpStore();
    store.create({
      kind: "character",
      id: "codex:character:lin",
      name: "林秋",
      legacyKeys: ["characters/lin"],
      status: "active",
      source: "manual",
      aliases: [],
      tags: [],
      data: {
        role: "protagonist",
        currentLocation: "文书房窗外",
        currentState: "夜探",
        contrastDetail: "藏锋",
        knownInfo: [],
        unknownInfo: [],
      },
    });

    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    const proposal1 = { ...makeProposal(3) };
    delete proposal1.codexOps;
    h.registry.register(makeHandler("reconciler", proposal1));
    h.registry.register(makeHandler("auditor", makeAuditReport(3)));

    const pipe = new Pipeline({
      ...h,
      bookId: "book-unseeded-approve-reproject",
      initialState: { ...emptyRuntimeState(), codexSeeded: false },
      codexStore: store,
    });

    const newState = await driveToApprove(pipe);

    expect(newState.codexSeeded).toBe(false);
    expect(newState.characters).toEqual([
      expect.objectContaining({ id: "lin", name: "林秋", currentLocation: "文书房窗外" }),
    ]);
  });

  it("clears stale runtime truth upon approve when codexStore is empty even if proposal has legacy characterOps", async () => {
    const store = tmpStore();
    const h = buildHarness();
    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register(makeHandler("extractor", {}));
    const proposal2 = { ...makeProposal(3) };
    delete proposal2.codexOps; // retains legacy proposal2.jsonDelta.characterOps
    h.registry.register(makeHandler("reconciler", proposal2));
    h.registry.register(makeHandler("auditor", makeAuditReport(3)));

    const pipe = new Pipeline({
      ...h,
      bookId: "book-empty-store-reproject",
      initialState: {
        ...emptyRuntimeState(),
        codexSeeded: false,
        characters: [{ id: "stale-char", name: "旧角色", role: "ally", tags: [], currentLocation: "旧地", currentState: "旧态", knownInfo: [], unknownInfo: [] }],
      },
      codexStore: store,
    });

    const newState = await driveToApprove(pipe);

    expect(newState.codexSeeded).toBe(false);
    expect(newState.characters).toEqual([]);
    expect(store.list()).toEqual([]);
  });
});
