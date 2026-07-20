import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AgentName,
  AuditReport,
  RouterConfig,
  RuntimeState,
  StatePatchProposal,
} from "@muses/writing-contracts";
import { emptyRuntimeState, StatePatchProposalSchema } from "@muses/writing-contracts";
import { FileSystemArchiveStore } from "../archive/fs-archive-store.js";
import { BookTransactionCoordinator } from "../codex/book-transaction-coordinator.js";
import { BookTransactionManifestStore } from "../codex/book-transaction-manifest-store.js";
import { CodexStore } from "../codex/fs-codex-store.js";
import { CodexProposalStore } from "../codex/codex-proposal-store.js";
import { CodexAutoJournalStore } from "../codex/codex-auto-journal-store.js";
import { buildApproveTransactionId } from "../codex/approve-transaction-id.js";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { ChapterContentVersionStore } from "../snapshot/chapter-content-version-store.js";
import { FileSystemSnapshotStore } from "../snapshot/fs-snapshot-store.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { AgentRegistry, type AgentHandler } from "./agent-registry.js";
import { Pipeline } from "./pipeline.js";

const dirs: string[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeHandler<T>(name: AgentName, result: T): AgentHandler<unknown, T> {
  return { name, invoke: async () => result };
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
    generatedAt: "2026-07-20T12:00:00.000Z",
    generatedBy: {
      agent: "reconciler",
      agentVersion: "0.0.1",
      promptVersion: "0.0.1",
      model: "mock-model",
      provider: "mock",
    },
    chapter,
    // Codex-native, matching what the reconciler now emits: the Codex-owned
    // buckets are stripped, and character state travels via codexOps below.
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
          ],
        },
      },
    ],
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "test",
    decision: "pending",
  };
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

function registerAgents(
  registry: AgentRegistry,
  proposal: StatePatchProposal,
): void {
  registry.register(makeHandler("planner", {}));
  registry.register(makeHandler("composer", {}));
  registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
  registry.register(makeHandler("extractor", {}));
  registry.register(makeHandler("reconciler", proposal));
  registry.register(makeHandler("auditor", makeAuditReport(3)));
}

function pad(ch: number): string {
  return String(ch).padStart(4, "0");
}

function writeChapterDir(bookRoot: string, chapter: number, text: string): void {
  const dir = join(bookRoot, ".swarm", "chapters", pad(chapter));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "text.md"), text, "utf8");
}

function commitChapter(
  snapshotStore: FileSystemSnapshotStore,
  chapter: number,
  truth: RuntimeState,
  text: string,
): void {
  snapshotStore.commit({
    chapter,
    text,
    truth: {
      ...truth,
      worldClock: { ...truth.worldClock, currentChapter: chapter },
    },
    committedAt: `2026-07-20T0${chapter}:00:00.000Z`,
    promptVersions: {},
    traces: [],
  });
}

function journalAppliedAtFromPrepare(prepare: unknown): string {
  const input = prepare as {
    files?: Array<{ path?: string; content?: string }>;
  };
  const file = input.files?.find(
    (f) =>
      typeof f.path === "string"
      && f.path.includes("codex-auto-journals")
      && typeof f.content === "string",
  );
  expect(file).toBeDefined();
  const journal = JSON.parse(file!.content!) as { appliedAt?: unknown };
  expect(typeof journal.appliedAt).toBe("string");
  return journal.appliedAt as string;
}

function snapshotCommittedAtFromPrepare(prepare: unknown): string {
  const input = prepare as {
    files?: Array<{ path?: string; content?: string }>;
  };
  const file = input.files?.find(
    (f) =>
      typeof f.path === "string"
      && f.path.includes(".swarm/chapters/")
      && f.path.endsWith("/meta.json")
      && typeof f.content === "string",
  );
  expect(file).toBeDefined();
  const meta = JSON.parse(file!.content!) as { committedAt?: unknown };
  expect(typeof meta.committedAt).toBe("string");
  return meta.committedAt as string;
}

function buildFsBook(options?: {
  onFault?: ConstructorParameters<typeof BookTransactionManifestStore>[0]["onFault"];
  withRewind?: boolean;
}) {
  const bookRoot = mkdtempSync(join(tmpdir(), "pipeline-approve-uow-"));
  dirs.push(bookRoot);
  const manifestStore = new BookTransactionManifestStore({
    bookRoot,
    ...(options?.onFault ? { onFault: options.onFault } : {}),
  });
  expect(manifestStore.recoverAll().failed).toEqual([]);
  const chapterContentVersionStore = new ChapterContentVersionStore({ rootDir: bookRoot });
  const snapshotStore = new FileSystemSnapshotStore({
    rootDir: bookRoot,
    chapterSeam: chapterContentVersionStore,
  });
  const codexStore = CodexStore.load(bookRoot);
  const codexProposalStore = CodexProposalStore.load(bookRoot);
  const coordinator = new BookTransactionCoordinator(manifestStore);
  const archiveStore = new FileSystemArchiveStore({ rootDir: bookRoot });
  const bus = new EventBus();
  const router = new Router({
    defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
    routes: [],
  } satisfies RouterConfig);
  const registry = new AgentRegistry();
  const runtime = new MockAgentRuntime();
  const rewind =
    options?.withRewind === true
      ? {
          bookRoot,
          codexAutoJournalStore: new CodexAutoJournalStore({
            bookRoot,
            bookId: "book-uow",
          }),
        }
      : undefined;
  return {
    bookRoot,
    manifestStore,
    chapterContentVersionStore,
    snapshotStore,
    codexStore,
    codexProposalStore,
    coordinator,
    archiveStore,
    bus,
    router,
    registry,
    runtime,
    rewind,
  };
}

describe("Pipeline approve UoW (bookTransactionContext)", () => {
  it("happy: AUTO+proposal+snapshot+journal in one tx; reload object identity", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    // Schema: codexEmission ⊥ legacy codexOps — AUTO path covers journal + snapshot.
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);

    const initial = emptyRuntimeState();
    initial.codexSeeded = true;

    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });

    await driveToDecision(pipe);
    const state = pipe.approve();

    expect(pipe.phase()).toBe("completed");
    expect(h.codexStore.get("codex:character:lin")?.data).toMatchObject({
      currentLocation: "北境",
    });
    expect(state.characters.find((c) => c.id === "lin")?.currentLocation).toBe("北境");
    expect(h.snapshotStore.get(3)?.text).toBe("正文");
    expect(h.snapshotStore.get(3)?.truth).toEqual(state);

    const txId = buildApproveTransactionId({
      bookId: "book-uow",
      chapter: 3,
      proposalId: proposal.proposalId,
    });
    expect(existsSync(join(h.bookRoot, ".swarm", "transactions", txId))).toBe(true);
    const journalDir = join(h.bookRoot, ".swarm", "codex-auto-journals");
    expect(existsSync(journalDir)).toBe(true);
    expect(readdirSync(journalDir).some((n) => n.endsWith(".json"))).toBe(true);
    expect(pipe.getLastApproveCodexChangedIds().length).toBeGreaterThan(0);
  });

  // Was: "does not populate canonical store or runtime state from legacy
  // characterOps without checkpointOps" — i.e. legacy ops were silently ignored.
  // RETIRE-b T9 turns that into an explicit refusal, so a producer that starts
  // emitting them again is detected instead of having its ops dropped.
  it("UoW: refuses legacy characterOps outright, even without checkpointOps", async () => {
    const h = buildFsBook();
    const proposal = makeProposal(3);
    delete proposal.codexOps;
    // Deliberately re-introduce the retired bucket — this is the regression the
    // invariant exists to catch.
    (proposal.jsonDelta as Record<string, unknown>).characterOps = {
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
    };
    registerAgents(h.registry, proposal);

    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow-parity",
      initialState: emptyRuntimeState(),
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });

    await driveToDecision(pipe);

    expect(() => pipe.approve()).toThrow(/characterOps is Codex-owned and must be absent/);
    // Nothing partially written on the way to the refusal.
    expect(h.codexStore.list()).toEqual([]);
  });

  it("generatedAt=t: StatePatchProposal still accepts; journal appliedAt is canonical ISO; list+rewind ok", async () => {
    const approvalNow = "2026-07-20T12:34:56.789Z";
    vi.useFakeTimers();
    vi.setSystemTime(approvalNow);
    const h = buildFsBook({ withRewind: true });
    const base = emptyRuntimeState();
    base.codexSeeded = true;
    writeChapterDir(h.bookRoot, 1, "c1");
    writeChapterDir(h.bookRoot, 2, "c2");
    commitChapter(h.snapshotStore, 1, base, "c1");
    commitChapter(h.snapshotStore, 2, base, "c2");

    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    proposal.generatedAt = "t";
    proposal.codexEmission = {
      ...proposal.codexEmission!,
      intents: [
        ...proposal.codexEmission!.intents,
        {
          action: "update",
          id: "codex:character:lin",
          kind: "character",
          expectedVersion: 1,
          baseVersion: 1,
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
            note: "林秋仍以查案掩护复仇",
            refs: ["characterActions/1"],
            field: "data.motivation",
          },
          sourceChapter: 3,
        },
      ],
    };
    expect(StatePatchProposalSchema.safeParse(proposal).success).toBe(true);
    registerAgents(h.registry, proposal);

    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: base,
      initialChapter: 2,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      archiveStore: h.archiveStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
        rewind: h.rewind!,
      },
    });

    await driveToDecision(pipe);
    pipe.approve();
    expect(pipe.phase()).toBe("completed");

    const journals = h.rewind!.codexAutoJournalStore.list();
    expect(journals.length).toBeGreaterThan(0);
    for (const journal of journals) {
      expect(journal.appliedAt).toBe(approvalNow);
    }
    expect(h.snapshotStore.get(3)?.committedAt).toBe(approvalNow);
    expect(h.codexProposalStore.list()).toEqual([
      expect.objectContaining({ createdAt: "t" }),
    ]);

    const truth = pipe.rewind(2, "user");
    expect(truth).toBeDefined();
    expect(pipe.chapter()).toBe(2);
    expect(h.snapshotStore.get(3)).toBeUndefined();
  });

  it("after_prepared fault retry reuses exact prepareInput timestamp bytes (not proposal.generatedAt)", async () => {
    const firstApprovalNow = "2026-07-20T12:34:56.789Z";
    const retryNow = "2026-07-20T12:35:56.789Z";
    vi.useFakeTimers();
    vi.setSystemTime(firstApprovalNow);
    let faulted = false;
    const h = buildFsBook({
      onFault: ({ phase }) => {
        if (!faulted && phase === "after_prepared") {
          faulted = true;
          throw new Error("fault after_prepared");
        }
      },
    });
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    proposal.generatedAt = "t";
    registerAgents(h.registry, proposal);
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);

    const frozenInputs: unknown[] = [];
    const originalExecute = h.coordinator.execute.bind(h.coordinator);
    vi.spyOn(h.coordinator, "execute").mockImplementation((input) => {
      frozenInputs.push(structuredClone(input));
      return originalExecute(input);
    });

    expect(() => pipe.approve()).toThrow(/fault after_prepared/);
    expect(frozenInputs).toHaveLength(1);
    const firstPrepare = structuredClone(frozenInputs[0]);
    const firstAppliedAt = journalAppliedAtFromPrepare(firstPrepare);
    expect(firstAppliedAt).toBe(firstApprovalNow);
    expect(snapshotCommittedAtFromPrepare(firstPrepare)).toBe(firstApprovalNow);

    vi.setSystemTime(retryNow);
    const state = pipe.approve();
    expect(frozenInputs).toHaveLength(2);
    expect(frozenInputs[1]).toEqual(firstPrepare);
    expect(journalAppliedAtFromPrepare(frozenInputs[1])).toBe(firstAppliedAt);
    expect(snapshotCommittedAtFromPrepare(frozenInputs[1])).toBe(firstApprovalNow);
    expect(pipe.phase()).toBe("completed");
    expect(state.characters.find((c) => c.id === "lin")?.currentLocation).toBe("北境");
  });

  it("happy checkpoint-only path (legacy codexOps, no emission)", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makeProposal(3);
    registerAgents(h.registry, proposal);
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);
    const state = pipe.approve();
    expect(pipe.phase()).toBe("completed");
    expect(h.codexStore.get("codex:character:lin")?.name).toBe("林惊蛰");
    expect(state.characters.find((c) => c.id === "lin")?.name).toBe("林惊蛰");
  });

  it("after_prepared fault keeps gate; same-tx retry succeeds with exact prepareInput", async () => {
    let faulted = false;
    const h = buildFsBook({
      onFault: ({ phase }) => {
        if (!faulted && phase === "after_prepared") {
          faulted = true;
          throw new Error("fault after_prepared");
        }
      },
    });
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);

    expect(() => pipe.approve()).toThrow(/fault after_prepared/);
    expect(pipe.phase()).toBe("awaiting_decisions");
    expect(pipe.getLastApproveCodexChangedIds()).toEqual([]);
    expect(() => pipe.reject("nope")).toThrow(/frozen|fail-closed/);

    const state = pipe.approve();
    expect(pipe.phase()).toBe("completed");
    expect(state.characters.find((c) => c.id === "lin")?.currentLocation).toBe("北境");
  });

  it("after_committing fault keeps gate; retry resumes same tx", async () => {
    let faulted = false;
    const h = buildFsBook({
      onFault: ({ phase }) => {
        if (!faulted && phase === "after_committing") {
          faulted = true;
          throw new Error("fault after_committing");
        }
      },
    });
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);

    expect(() => pipe.approve()).toThrow(/fault after_committing/);
    expect(pipe.phase()).toBe("awaiting_decisions");
    expect(pipe.getLastApproveCodexChangedIds()).toEqual([]);

    const state = pipe.approve();
    expect(pipe.phase()).toBe("completed");
    expect(h.codexStore.get("codex:character:lin")?.data).toMatchObject({
      currentLocation: "北境",
    });
    expect(state.characters.find((c) => c.id === "lin")?.currentLocation).toBe("北境");
  });

  it("partial proposal reload failure keeps cache; retry reuses exact prepareInput", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);

    let failOnce = true;
    const original = h.codexProposalStore.reloadFromDisk.bind(h.codexProposalStore);
    vi.spyOn(h.codexProposalStore, "reloadFromDisk").mockImplementation(() => {
      if (failOnce) {
        failOnce = false;
        throw new Error("proposal reload boom");
      }
      return original();
    });

    expect(() => pipe.approve()).toThrow(/proposal reload boom|reloadFromDisk failed/);
    expect(pipe.phase()).toBe("awaiting_decisions");
    expect(pipe.getLastApproveCodexChangedIds()).toEqual([]);

    const state = pipe.approve();
    expect(pipe.phase()).toBe("completed");
    expect(state.characters.find((c) => c.id === "lin")?.currentLocation).toBe("北境");
  });

  it("partial reload freeze: interval persist / retry / reaudit / rehydrate fail-closed; approve retry still succeeds", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    initial.continuityIntervalSuggestions = [
      {
        id: "cis-frozen-1",
        kind: "continuity_interval_suggestion",
        status: "pending",
        triggerPasses: 3,
        currentIntervalChapters: 10,
        suggestedIntervalChapters: 20,
        createdAt: "2026-07-20T00:00:00.000Z",
      },
    ];
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);

    let failOnce = true;
    const original = h.codexProposalStore.reloadFromDisk.bind(h.codexProposalStore);
    vi.spyOn(h.codexProposalStore, "reloadFromDisk").mockImplementation(() => {
      if (failOnce) {
        failOnce = false;
        throw new Error("proposal reload boom");
      }
      return original();
    });

    expect(() => pipe.approve()).toThrow(/proposal reload boom|reloadFromDisk failed/);
    expect(pipe.phase()).toBe("awaiting_decisions");

    const frozen = /frozen|fail-closed/;
    expect(() => pipe.acceptContinuityIntervalSuggestion("cis-frozen-1")).toThrow(frozen);
    expect(() => pipe.retryContinuityGate()).toThrow(frozen);
    expect(() => pipe.requestContinuityReauditForNextCandidate()).toThrow(frozen);
    expect(() =>
      pipe.rehydrateForRetry({
        chapter: 3,
        targetPhase: "awaiting_decisions",
        reconcilerProposal: proposal,
        auditReport: makeAuditReport(3),
      })
    ).toThrow(frozen);
    expect(() =>
      pipe.rehydrateContinuityGate({
        chapter: 3,
        reconcilerProposal: proposal,
        auditReport: makeAuditReport(3),
        continuityReview: {
          reviewId: "ca-frozen",
          chapterRange: { from: 1, to: 3 },
          status: "passed",
          issues: [],
          acceptances: [],
          summary: "ok",
          modelTrace: {
            provider: "mock",
            model: "mock",
            promptVersion: "0.1.0",
            generatedAt: "2026-07-20T00:00:00.000Z",
          },
        },
      })
    ).toThrow(frozen);
    expect(() =>
      pipe.attachCaResult({
        token: {
          chapter: 3,
          roundIndex: 0,
          candidateHash: "frozen",
        },
        review: {
          reviewId: "ca-attach",
          chapterRange: { from: 1, to: 3 },
          status: "passed",
          issues: [],
          acceptances: [],
          summary: "ok",
          modelTrace: {
            provider: "mock",
            model: "mock",
            promptVersion: "0.1.0",
            generatedAt: "2026-07-20T00:00:00.000Z",
          },
        },
      })
    ).toThrow(frozen);

    // Suggestion must remain pending (no direct snapshot write slipped through).
    expect(
      pipe.runtimeState().continuityIntervalSuggestions?.find((s) => s.id === "cis-frozen-1")?.status,
    ).toBe("pending");

    const state = pipe.approve();
    expect(pipe.phase()).toBe("completed");
    expect(state.characters.find((c) => c.id === "lin")?.currentLocation).toBe("北境");
  });

  it("checkpoint partial reload: retry skips OCC/list and reuses exact prepareInput", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makeProposal(3);
    registerAgents(h.registry, proposal);
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);

    const frozenInputs: unknown[] = [];
    const originalExecute = h.coordinator.execute.bind(h.coordinator);
    vi.spyOn(h.coordinator, "execute").mockImplementation((input) => {
      frozenInputs.push(structuredClone(input));
      return originalExecute(input);
    });

    let failOnce = true;
    const originalReload = h.codexStore.reloadFromDisk.bind(h.codexStore);
    vi.spyOn(h.codexStore, "reloadFromDisk").mockImplementation(() => {
      if (failOnce) {
        failOnce = false;
        throw new Error("codex reload boom");
      }
      return originalReload();
    });

    expect(() => pipe.approve()).toThrow(/codex reload boom|reloadFromDisk failed/);
    expect(pipe.phase()).toBe("awaiting_decisions");
    expect(frozenInputs).toHaveLength(1);
    const frozenPrepare = structuredClone(frozenInputs[0]);

    const listSpy = vi.spyOn(h.codexStore, "list").mockImplementation(() => {
      throw new Error("list must not be called on frozen approve retry");
    });

    const state = pipe.approve();
    expect(listSpy).not.toHaveBeenCalled();
    expect(frozenInputs).toHaveLength(2);
    expect(frozenInputs[1]).toEqual(frozenPrepare);
    expect(pipe.phase()).toBe("completed");
    expect(h.codexStore.get("codex:character:lin")?.name).toBe("林惊蛰");
    expect(state.characters.find((c) => c.id === "lin")?.name).toBe("林惊蛰");
  });

  it("AUTO partial reload: retry skips planReconciliationPolicy/list; exact prepareInput", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);

    const frozenInputs: unknown[] = [];
    const originalExecute = h.coordinator.execute.bind(h.coordinator);
    vi.spyOn(h.coordinator, "execute").mockImplementation((input) => {
      frozenInputs.push(structuredClone(input));
      return originalExecute(input);
    });

    let failOnce = true;
    const originalReload = h.codexProposalStore.reloadFromDisk.bind(h.codexProposalStore);
    vi.spyOn(h.codexProposalStore, "reloadFromDisk").mockImplementation(() => {
      if (failOnce) {
        failOnce = false;
        throw new Error("proposal reload boom");
      }
      return originalReload();
    });

    expect(() => pipe.approve()).toThrow(/proposal reload boom|reloadFromDisk failed/);
    expect(frozenInputs).toHaveLength(1);
    const frozenPrepare = structuredClone(frozenInputs[0]);

    const listSpy = vi.spyOn(h.codexStore, "list").mockImplementation(() => {
      throw new Error("list must not be called on frozen approve retry");
    });

    const state = pipe.approve();
    expect(listSpy).not.toHaveBeenCalled();
    expect(frozenInputs).toHaveLength(2);
    expect(frozenInputs[1]).toEqual(frozenPrepare);
    expect(pipe.phase()).toBe("completed");
    expect(state.characters.find((c) => c.id === "lin")?.currentLocation).toBe("北境");
  });

  it("post-reload event listener throw keeps completed/cache clear/lastApprove", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);

    h.bus.on("proposal.lifecycle", () => {
      throw new Error("listener boom");
    });

    expect(() => pipe.approve()).toThrow(/listener boom/);
    expect(pipe.phase()).toBe("completed");
    expect(pipe.getLastApproveCodexChangedIds().length).toBeGreaterThan(0);
    // Cache cleared — truth writers are allowed again (would be frozen if cache remained).
    expect(() =>
      pipe.applyDecisionDelta({
        chapter: 3,
        summaryAppends: [],
        summaryConsolidations: [],
        notes: [],
      })
    ).not.toThrow();
  });

  it("post-reload styleBaseline throw keeps completed/cache clear/lastApprove", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const styleBaselineStore = {
      current: () => undefined,
      recordChapter: () => {
        throw new Error("style boom");
      },
    };
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      styleBaselineStore: styleBaselineStore as never,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);

    expect(() => pipe.approve()).toThrow(/style boom/);
    expect(pipe.phase()).toBe("completed");
    expect(pipe.getLastApproveCodexChangedIds().length).toBeGreaterThan(0);
    expect(() =>
      pipe.applyTasteDelta({
        chapter: 3,
        summaryAppends: [],
        summaryConsolidations: [],
        notes: [],
      })
    ).not.toThrow();
  });

  it("partial reload freeze: global read-only table + retry succeeds", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);

    const token = {
      runId: "r1",
      roundIndex: 0,
      chapterIndex: 3,
      proposalId: proposal.proposalId,
      candidateHash: "abc",
    };
    pipe.setCurrentCandidateToken(token);
    pipe.preselectAuditDecision("approve", token);

    const consolidationStub = { ...makeProposal(3), proposalId: "consol-frozen" };
    const bibleStub = { ...makeProposal(0), proposalId: "bible-frozen", chapter: 0 };
    const writable = pipe as unknown as {
      pendingConsolidation?: typeof consolidationStub;
      pendingBookBible?: typeof bibleStub;
    };
    writable.pendingConsolidation = consolidationStub;
    writable.pendingBookBible = bibleStub;

    let failOnce = true;
    const original = h.codexProposalStore.reloadFromDisk.bind(h.codexProposalStore);
    vi.spyOn(h.codexProposalStore, "reloadFromDisk").mockImplementation(() => {
      if (failOnce) {
        failOnce = false;
        throw new Error("proposal reload boom");
      }
      return original();
    });

    expect(() => pipe.approve()).toThrow(/proposal reload boom|reloadFromDisk failed/);
    expect(pipe.phase()).toBe("awaiting_decisions");

    const frozen = /frozen|fail-closed|globally read-only/;
    const emptyDelta = {
      chapter: 3,
      summaryAppends: [] as [],
      summaryConsolidations: [] as [],
      notes: [] as [],
    };
    const syncCases: Array<[string, () => unknown]> = [
      // chapter lifecycle
      ["beginChapter", () => pipe.beginChapter(4)],
      ["reset", () => pipe.reset()],
      ["resetAfterAbort", () => pipe.resetAfterAbort()],
      ["rewind", () => pipe.rewind(3)],
      ["reject", () => pipe.reject("no")],
      // proposal / consolidation / bookBible
      ["approveConsolidation", () => pipe.approveConsolidation()],
      ["rejectConsolidation", () => pipe.rejectConsolidation("no")],
      ["approveBookBible", () => pipe.approveBookBible()],
      ["rejectBookBible", () => pipe.rejectBookBible("no")],
      // continuity / sidecar / token
      ["preselectAuditDecision", () => pipe.preselectAuditDecision("approve", token)],
      ["setCurrentCandidateToken", () => pipe.setCurrentCandidateToken({ ...token, candidateHash: "x" })],
      ["invalidateStaleCandidates", () => pipe.invalidateStaleCandidates({ ...token, candidateHash: "y" })],
      ["retryContinuityGate", () => pipe.retryContinuityGate()],
      // runtime delta / live bible / outline
      ["applyDecisionDelta", () => pipe.applyDecisionDelta(emptyDelta)],
      ["applyTasteDelta", () => pipe.applyTasteDelta(emptyDelta)],
      ["applyStagedOutlineDelta", () => pipe.applyStagedOutlineDelta(emptyDelta)],
      ["applyKeywordProposalDelta", () => pipe.applyKeywordProposalDelta(emptyDelta)],
      ["markStagedOutlineConsumed", () => pipe.markStagedOutlineConsumed(3)],
      [
        "applyLiveBibleEdit",
        () =>
          pipe.applyLiveBibleEdit({
            storyFrame: "x",
            volumeMap: "x",
            roles: "x",
            bookRules: "x",
            pendingHooks: "",
          }),
      ],
    ];
    for (const [name, fn] of syncCases) {
      expect(fn, name).toThrow(frozen);
    }
    await expect(pipe.plan({}), "plan").rejects.toThrow(frozen);
    await expect(pipe.runContinuityGate([]), "runContinuityGate").rejects.toThrow(frozen);

    // Orthogonal pendings must survive rejected accept/reject attempts.
    expect(writable.pendingConsolidation?.proposalId).toBe("consol-frozen");
    expect(writable.pendingBookBible?.proposalId).toBe("bible-frozen");
    // Token/decision must not be mutated into a blocking sidecar state.
    expect(pipe.pendingAuditDecision()?.status).toBe("pending");
    expect(pipe.currentCandidateToken()?.candidateHash).toBe("abc");

    const state = pipe.approve();
    expect(pipe.phase()).toBe("completed");
    expect(state.characters.find((c) => c.id === "lin")?.currentLocation).toBe("北境");
  });

  it("deferred CA continuation after freeze is fail-closed; approve retry still succeeds", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);

    let resolveCa!: (value: unknown) => void;
    let rejectCa!: (reason?: unknown) => void;
    const caPromise = new Promise((resolve, reject) => {
      resolveCa = resolve;
      rejectCa = reject;
    });
    h.registry.register({
      name: "auditor-consistency",
      invoke: async () => caPromise,
    });

    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);

    const token = {
      runId: "r1",
      roundIndex: 0,
      chapterIndex: 3,
      proposalId: proposal.proposalId,
      candidateHash: "ca-deferred",
    };
    pipe.setCurrentCandidateToken(token);
    const sidecarPromise = pipe.runContinuitySidecar(token, []);

    let failOnce = true;
    const original = h.codexProposalStore.reloadFromDisk.bind(h.codexProposalStore);
    vi.spyOn(h.codexProposalStore, "reloadFromDisk").mockImplementation(() => {
      if (failOnce) {
        failOnce = false;
        throw new Error("proposal reload boom");
      }
      return original();
    });
    expect(() => pipe.approve()).toThrow(/proposal reload boom|reloadFromDisk failed/);
    expect(pipe.caAttempt()?.status).toBe("running");

    resolveCa({
      reviewId: "ca-late",
      chapterRange: { from: 1, to: 3 },
      status: "passed",
      issues: [],
      acceptances: [],
      summary: "late",
      modelTrace: {
        provider: "mock",
        model: "mock",
        promptVersion: "0.1.0",
        generatedAt: "2026-07-20T00:00:00.000Z",
      },
    });
    await expect(sidecarPromise).rejects.toThrow(/frozen|fail-closed|globally read-only/);
    expect(pipe.caAttempt()?.status).toBe("running");
    expect(pipe.attachedCaReview()).toBeUndefined();

    const state = pipe.approve();
    expect(pipe.phase()).toBe("completed");
    expect(state.characters.find((c) => c.id === "lin")?.currentLocation).toBe("北境");
    void rejectCa;
  });

  it("CA agent Error('model frozen') records normal failure when not approve-frozen", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);
    h.registry.register({
      name: "auditor-consistency",
      invoke: async () => {
        throw new Error("model frozen");
      },
    });
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    // Force continuity due so serial gate is allowed / meaningful.
    initial.forceContinuityAuditNextChapter = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);
    const result = await pipe.runContinuityGate([]);
    expect(result).toEqual({ blocked: true });
    expect(pipe.phase()).toBe("awaiting_continuity_acceptance");
    expect(pipe.continuitySettled()).toBe(false);
  });

  it("deferred extraction chain Q cannot overwrite frozen proposal P; approve retry recovers", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposalP = makePolicyProposal("codex:character:lin", 1);

    let chainMode = false;
    let resolveExtract!: (value: unknown) => void;
    let resolveReconcile!: (value: unknown) => void;
    const extractPromise = new Promise((resolve) => {
      resolveExtract = resolve;
    });
    const reconcilePromise = new Promise((resolve) => {
      resolveReconcile = resolve;
    });

    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register({
      name: "extractor",
      invoke: async () => (chainMode ? extractPromise : {}),
    });
    h.registry.register({
      name: "reconciler",
      invoke: async () => (chainMode ? reconcilePromise : proposalP),
    });
    h.registry.register(makeHandler("auditor", makeAuditReport(3)));

    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);
    expect(pipe.pendingProposalView()?.proposalId).toBe(proposalP.proposalId);

    chainMode = true;
    const chainPromise = pipe.runExtractionChain({
      chapterNumber: 3,
      chapterTitle: "章三",
      chapterText: "正文",
    });

    let failOnce = true;
    const original = h.codexProposalStore.reloadFromDisk.bind(h.codexProposalStore);
    vi.spyOn(h.codexProposalStore, "reloadFromDisk").mockImplementation(() => {
      if (failOnce) {
        failOnce = false;
        throw new Error("proposal reload boom");
      }
      return original();
    });
    expect(() => pipe.approve()).toThrow(/proposal reload boom|reloadFromDisk failed/);
    expect(pipe.phase()).toBe("awaiting_decisions");

    const proposalQ = {
      ...makePolicyProposal("codex:character:lin", 1),
      proposalId: "p-q-overwrite",
    };
    resolveExtract({ characters: [] });
    resolveReconcile(proposalQ);
    await chainPromise;

    expect(pipe.pendingProposalView()?.proposalId).toBe(proposalP.proposalId);
    expect(pipe.extractionChainState().status).toBe("running");

    const state = pipe.approve();
    expect(pipe.phase()).toBe("completed");
    expect(state.characters.find((c) => c.id === "lin")?.currentLocation).toBe("北境");
  });

  it("deferred extraction chain after approve success is stale zero-write", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposalP = makePolicyProposal("codex:character:lin", 1);

    let chainMode = false;
    let resolveExtract!: (value: unknown) => void;
    let resolveReconcile!: (value: unknown) => void;
    const extractPromise = new Promise((resolve) => {
      resolveExtract = resolve;
    });
    const reconcilePromise = new Promise((resolve) => {
      resolveReconcile = resolve;
    });

    h.registry.register(makeHandler("planner", {}));
    h.registry.register(makeHandler("composer", {}));
    h.registry.register(makeHandler("writer", { chapterTitle: "章三", chapterText: "正文" }));
    h.registry.register({
      name: "extractor",
      invoke: async () => (chainMode ? extractPromise : {}),
    });
    h.registry.register({
      name: "reconciler",
      invoke: async () => (chainMode ? reconcilePromise : proposalP),
    });
    h.registry.register(makeHandler("auditor", makeAuditReport(3)));

    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);
    chainMode = true;
    const chainPromise = pipe.runExtractionChain({
      chapterNumber: 3,
      chapterTitle: "章三",
      chapterText: "正文",
    });

    const state = pipe.approve();
    expect(pipe.phase()).toBe("completed");
    expect(state.characters.find((c) => c.id === "lin")?.currentLocation).toBe("北境");

    const proposalQ = {
      ...makePolicyProposal("codex:character:lin", 1),
      proposalId: "p-q-after-success",
    };
    resolveExtract({ characters: [] });
    resolveReconcile(proposalQ);
    await chainPromise;

    expect(pipe.phase()).toBe("completed");
    // Stale chain must not install Q into the completed cycle.
    expect(pipe.pendingProposalView()?.proposalId).toBe(proposalP.proposalId);
    expect(pipe.extractionChainState().status).toBe("running");
  });

  it("old CA gate completion cannot write into reset+rehydrate same chapter/proposal cycle", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);

    let resolveCa!: (value: unknown) => void;
    const caPromise = new Promise((resolve) => {
      resolveCa = resolve;
    });
    h.registry.register({
      name: "auditor-consistency",
      invoke: async () => caPromise,
    });

    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    initial.forceContinuityAuditNextChapter = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);
    const audit = makeAuditReport(3);
    const gatePromise = pipe.runContinuityGate([]);

    pipe.resetAfterAbort();
    pipe.rehydrateForRetry({
      chapter: 3,
      targetPhase: "awaiting_decisions",
      chapterTitle: "章三",
      chapterText: "正文",
      reconcilerProposal: proposal,
      auditReport: audit,
    });
    expect(pipe.phase()).toBe("awaiting_decisions");
    expect(pipe.pendingProposalView()?.proposalId).toBe(proposal.proposalId);

    resolveCa({
      reviewId: "ca-old-cycle",
      chapterRange: { from: 1, to: 3 },
      status: "blocked",
      issues: [{
        id: "ci-old",
        severity: "block",
        kind: "missing_transition",
        title: "old",
        description: "old",
        suggestedAction: "x",
      }],
      acceptances: [],
      summary: "stale-old-cycle",
      modelTrace: {
        provider: "mock",
        model: "mock",
        promptVersion: "0.1.0",
        generatedAt: "2026-07-20T00:00:00.000Z",
      },
    });
    await expect(gatePromise).resolves.toEqual({ blocked: false });
    expect(pipe.phase()).toBe("awaiting_decisions");
    expect(
      (pipe as unknown as { pendingContinuityAudit?: { reviewId?: string } }).pendingContinuityAudit,
    ).toBeUndefined();
    expect(
      (pipe as unknown as { pendingContinuityFailure?: unknown }).pendingContinuityFailure,
    ).toBeUndefined();
    // Due flag may still be set — important is old review was not installed.
    expect(pipe.isContinuityAuditDue()).toBe(true);
  });

  it("old CA sidecar completion cannot write into reset+rehydrate same chapter/proposal/token cycle", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);

    let resolveCa!: (value: unknown) => void;
    const caPromise = new Promise((resolve) => {
      resolveCa = resolve;
    });
    h.registry.register({
      name: "auditor-consistency",
      invoke: async () => caPromise,
    });

    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);
    const token = {
      runId: "r1",
      roundIndex: 0,
      chapterIndex: 3,
      proposalId: proposal.proposalId,
      candidateHash: "same-token",
    };
    pipe.setCurrentCandidateToken(token);
    pipe.preselectAuditDecision("approve", token);
    const sidecarPromise = pipe.runContinuitySidecar(token, []);

    pipe.resetAfterAbort();
    pipe.rehydrateForRetry({
      chapter: 3,
      targetPhase: "awaiting_decisions",
      chapterTitle: "章三",
      chapterText: "正文",
      reconcilerProposal: proposal,
      auditReport: makeAuditReport(3),
    });
    // New cycle restores same chapter/proposal/token identity.
    pipe.setCurrentCandidateToken(token);
    pipe.preselectAuditDecision("approve", token);
    expect(pipe.pendingAuditDecision()?.status).toBe("pending");

    resolveCa({
      reviewId: "ca-old-sidecar",
      chapterRange: { from: 1, to: 3 },
      status: "passed",
      issues: [],
      acceptances: [],
      summary: "should-not-attach",
      modelTrace: {
        provider: "mock",
        model: "mock",
        promptVersion: "0.1.0",
        generatedAt: "2026-07-20T00:00:00.000Z",
      },
    });
    await expect(sidecarPromise).resolves.toEqual({ attached: false });
    expect(pipe.attachedCaReview()).toBeUndefined();
    expect(pipe.pendingAuditDecision()?.status).toBe("pending");
    expect(pipe.caAttempt()).toBeUndefined();
  });

  it("deferred CA after approve success is stale zero-write (resolve and reject)", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);

    let resolveCa!: (value: unknown) => void;
    let rejectCa!: (reason?: unknown) => void;
    const caPromise = new Promise((resolve, reject) => {
      resolveCa = resolve;
      rejectCa = reject;
    });
    h.registry.register({
      name: "auditor-consistency",
      invoke: async () => caPromise,
    });

    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);
    const token = {
      runId: "r1",
      roundIndex: 0,
      chapterIndex: 3,
      proposalId: proposal.proposalId,
      candidateHash: "ca-success-race",
    };
    pipe.setCurrentCandidateToken(token);
    const sidecarPromise = pipe.runContinuitySidecar(token, []);

    const state = pipe.approve();
    expect(pipe.phase()).toBe("completed");
    expect(state.characters.find((c) => c.id === "lin")?.currentLocation).toBe("北境");

    resolveCa({
      reviewId: "ca-stale",
      chapterRange: { from: 1, to: 3 },
      status: "blocked",
      issues: [{
        id: "ci-1",
        severity: "block",
        kind: "missing_transition",
        title: "x",
        description: "x",
        suggestedAction: "x",
      }],
      acceptances: [],
      summary: "stale",
      modelTrace: {
        provider: "mock",
        model: "mock",
        promptVersion: "0.1.0",
        generatedAt: "2026-07-20T00:00:00.000Z",
      },
    });
    await expect(sidecarPromise).resolves.toEqual({ attached: false });
    expect(pipe.phase()).toBe("completed");
    expect(pipe.attachedCaReview()).toBeUndefined();

    // Separate reject race on a fresh deferred gate while already completed:
    // entry is blocked by phase, so only the in-flight case matters above.
    void rejectCa;
  });

  it("post-commit hostile transition throw still reaches completed", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);

    const hostile = {
      toString() {
        throw new Error("hostile toString");
      },
    };
    h.bus.on("pipeline.transition", (event) => {
      if (event.to === "applying") {
        throw hostile;
      }
    });

    try {
      pipe.approve();
      expect.fail("expected throw");
    } catch (error) {
      expect(error).toBe(hostile);
    }
    expect(pipe.phase()).toBe("completed");
    expect(pipe.getLastApproveCodexChangedIds().length).toBeGreaterThan(0);
  });

  it("pipeline.transition listener throw on applying still reaches completed; no re-approve", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);

    let throwsLeft = 1;
    h.bus.on("pipeline.transition", (event) => {
      if (event.to === "applying" && throwsLeft > 0) {
        throwsLeft -= 1;
        throw new Error("transition applying boom");
      }
    });

    expect(() => pipe.approve()).toThrow(/transition applying boom/);
    expect(pipe.phase()).toBe("completed");
    expect(pipe.getLastApproveCodexChangedIds().length).toBeGreaterThan(0);
    expect(() => pipe.approve()).toThrow();
  });

  it("pipeline.transition listener throw on completed still keeps completed + lastApprove", async () => {
    const h = buildFsBook();
    h.codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const proposal = makePolicyProposal("codex:character:lin", 1);
    registerAgents(h.registry, proposal);
    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: initial,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);

    h.bus.on("pipeline.transition", (event) => {
      if (event.to === "completed") {
        throw new Error("transition completed boom");
      }
    });

    expect(() => pipe.approve()).toThrow(/transition completed boom/);
    expect(pipe.phase()).toBe("completed");
    expect(pipe.getLastApproveCodexChangedIds().length).toBeGreaterThan(0);
    expect(() => pipe.approve()).toThrow();
  });

  it("planner/OCC failure writes zero transaction manifests", async () => {
    const h = buildFsBook();
    // No seed entry → checkpoint patch OCC fails during Stage A plan.
    const proposal = makeProposal(3);
    registerAgents(h.registry, proposal);
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-uow",
      initialState: emptyRuntimeState(),
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    await driveToDecision(pipe);
    expect(() => pipe.approve()).toThrow(/missing|version_mismatch|not found|approve/);
    expect(pipe.phase()).toBe("awaiting_decisions");
    expect(existsSync(join(h.bookRoot, ".swarm", "transactions"))).toBe(false);
    expect(pipe.getLastApproveCodexChangedIds()).toEqual([]);
  });
});

describe("Pipeline approve legacy (no bookTransactionContext)", () => {
  it("still commits via direct stores when context absent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pipeline-approve-legacy-"));
    dirs.push(dir);
    const codexStore = CodexStore.load(dir);
    codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist" },
    });
    const bus = new EventBus();
    const router = new Router({
      defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
      routes: [],
    } satisfies RouterConfig);
    const registry = new AgentRegistry();
    registerAgents(registry, makeProposal(3));
    const pipe = new Pipeline({
      bus,
      router,
      snapshotStore: new InMemorySnapshotStore(),
      registry,
      runtime: new MockAgentRuntime(),
      bookId: "book",
      initialState: emptyRuntimeState(),
      codexStore,
    });
    await driveToDecision(pipe);
    const state = pipe.approve();
    expect(pipe.phase()).toBe("completed");
    expect(codexStore.get("codex:character:lin")?.name).toBe("林惊蛰");
    expect(state.characters.find((c) => c.id === "lin")?.name).toBe("林惊蛰");
  });
});
