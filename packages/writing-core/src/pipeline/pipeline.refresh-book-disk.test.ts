import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AgentName,
  RouterConfig,
  RuntimeState,
} from "@muses/writing-contracts";
import { emptyRuntimeState } from "@muses/writing-contracts";
import { FileSystemArchiveStore } from "../archive/fs-archive-store.js";
import { BookTransactionCoordinator } from "../codex/book-transaction-coordinator.js";
import { BookTransactionManifestStore } from "../codex/book-transaction-manifest-store.js";
import { CodexStore } from "../codex/fs-codex-store.js";
import { CodexProposalStore } from "../codex/codex-proposal-store.js";
import { CodexAutoJournalStore } from "../codex/codex-auto-journal-store.js";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { ChapterContentVersionStore } from "../snapshot/chapter-content-version-store.js";
import { FileSystemSnapshotStore } from "../snapshot/fs-snapshot-store.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { AgentRegistry, type AgentHandler } from "./agent-registry.js";
import { Pipeline } from "./pipeline.js";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";

let _emptyCodex: ReturnType<typeof emptyCodexStore>;

beforeEach(() => {
  _emptyCodex = emptyCodexStore();
});

afterEach(() => {
  _emptyCodex?.dispose();
});


const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function pad(ch: number): string {
  return String(ch).padStart(4, "0");
}

function makeHandler<T>(name: AgentName, result: T): AgentHandler<unknown, T> {
  return { name, invoke: async () => result };
}

function makePipe(options?: {
  initialState?: RuntimeState;
  initialChapter?: number;
}) {
  const bus = new EventBus();
  const registry = new AgentRegistry();
  const pipe = new Pipeline({
    bus,
    router: new Router({
      defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
      routes: [],
    } satisfies RouterConfig),
    snapshotStore: new InMemorySnapshotStore(),
    registry,
    runtime: new MockAgentRuntime(),
    bookId: "book-refresh",
    initialState: options?.initialState ?? emptyRuntimeState(),
    initialChapter: options?.initialChapter ?? 0,
    codexStore: _emptyCodex.store,
  });
  return { pipe, registry, bus };
}

describe("Pipeline.refreshAfterBookDiskReload", () => {
  it("happy: validates then applies truth/chapter; phase→idle; no rewound emit", () => {
    const { pipe, bus } = makePipe({ initialChapter: 0 });
    const events: unknown[] = [];
    bus.on("snapshot", (e) => events.push(e));

    const truth = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 2 },
      bookBible: {
        ...emptyRuntimeState().bookBible,
        storyFrame: "from-disk",
      },
    };
    const out = pipe.refreshAfterBookDiskReload({ truth, chapter: 2 });
    expect(out.bookBible.storyFrame).toBe("from-disk");
    expect(pipe.chapter()).toBe(2);
    expect(pipe.phase()).toBe("idle");
    expect(pipe.runtimeState()).toBe(out);
    expect(
      events.filter((e) => (e as { action?: string }).action === "rewound"),
    ).toHaveLength(0);
  });

  it("assertCanRefresh is zero-IO and fails before mutation on non-idle phase", async () => {
    const { pipe, registry } = makePipe();
    registry.register(makeHandler("composer", {}));
    pipe.skipPlanning(1);
    expect(pipe.phase()).toBe("awaiting_compose");

    const before = pipe.runtimeState();
    expect(() => pipe.assertCanRefreshAfterBookDiskReload()).toThrow(
      /idle\/completed\/failed|awaiting_compose/i,
    );
    expect(() =>
      pipe.refreshAfterBookDiskReload({
        truth: {
          ...emptyRuntimeState(),
          bookBible: { ...emptyRuntimeState().bookBible, storyFrame: "nope" },
        },
        chapter: 9,
      }),
    ).toThrow(/idle\/completed\/failed|awaiting_compose/i);
    expect(pipe.runtimeState()).toBe(before);
    expect(pipe.chapter()).toBe(1);
  });

  it("invalid chapter / truth fail before mutation", () => {
    const { pipe } = makePipe();
    const before = pipe.runtimeState();
    expect(() =>
      pipe.refreshAfterBookDiskReload({
        truth: emptyRuntimeState(),
        chapter: -1,
      }),
    ).toThrow(/chapter|non-negative/i);
    expect(() =>
      pipe.refreshAfterBookDiskReload({
        truth: { not: "a runtime state" } as unknown as RuntimeState,
        chapter: 0,
      }),
    ).toThrow(/RuntimeStateSchema|truth/i);
    expect(pipe.runtimeState()).toBe(before);
    expect(pipe.chapter()).toBe(0);
  });

  it("in-flight consolidate blocks assert/refresh; settle then ok", async () => {
    const { pipe, registry } = makePipe();
    let resolveConsol!: (v: unknown) => void;
    const deferred = new Promise((resolve) => {
      resolveConsol = resolve;
    });
    registry.register({ name: "consolidator", invoke: async () => deferred });

    const pending = pipe.consolidate({});
    expect(() => pipe.assertCanRefreshAfterBookDiskReload()).toThrow(
      /background op|in-flight/i,
    );
    const before = pipe.runtimeState();
    expect(() =>
      pipe.refreshAfterBookDiskReload({ truth: emptyRuntimeState(), chapter: 0 }),
    ).toThrow(/background op|in-flight/i);
    expect(pipe.runtimeState()).toBe(before);

    resolveConsol({
      proposalId: "c1",
      generatedAt: "2026-07-20T00:00:00.000Z",
      generatedBy: {
        agent: "consolidator",
        agentVersion: "0.0.1",
        promptVersion: "0.0.1",
        model: "mock-model",
        provider: "mock",
      },
      chapter: 0,
      jsonDelta: {
        chapter: 0,
        summaryAppends: [],
        summaryConsolidations: [],
        notes: [],
      },
      diffView: { line: "", table: "", yamlPatch: "" },
      rationale: "x",
      decision: "pending",
    });
    await pending;

    expect(() => pipe.assertCanRefreshAfterBookDiskReload()).not.toThrow();
    pipe.refreshAfterBookDiskReload({
      truth: {
        ...emptyRuntimeState(),
        bookBible: { ...emptyRuntimeState().bookBible, storyFrame: "after" },
      },
      chapter: 0,
    });
    expect(pipe.runtimeState().bookBible.storyFrame).toBe("after");
    expect(pipe.pendingConsolidationProposal()).toBeUndefined();
  });

  it("optional bookBibleDraft hydrates in one mutation; no lifecycle emit; blank@ch>0 fails pre-mutation", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-20T04:05:06.007Z"));
    const { pipe, bus } = makePipe();
    const events: unknown[] = [];
    bus.on("proposal.lifecycle", (e) => events.push(e));

    pipe.refreshAfterBookDiskReload({
      truth: emptyRuntimeState(),
      chapter: 0,
      bookBibleDraft: {
        storyFrame: "frame",
        volumeMap: "map",
        roles: "roles",
        bookRules: "rules",
        pendingHooks: "",
      },
    });
    expect(pipe.runtimeState().bookBible.storyFrame).toBe("frame");
    expect(pipe.runtimeState().bookBible.createdAt).toBe("2026-07-20T04:05:06.007Z");
    expect(pipe.chapter()).toBe(0);
    expect(events).toHaveLength(0);

    const parked = pipe.runtimeState();
    expect(() =>
      pipe.refreshAfterBookDiskReload({
        truth: emptyRuntimeState(),
        chapter: 2,
        bookBibleDraft: {
          storyFrame: "x",
          volumeMap: "x",
          roles: "x",
          bookRules: "x",
          pendingHooks: "",
        },
      }),
    ).toThrow(/chapter 2|locked|blank-book/i);
    expect(pipe.runtimeState()).toBe(parked);
    expect(pipe.runtimeState().bookBible.storyFrame).toBe("frame");
  });

  it("approve freeze blocks assert before mutation", async () => {
    const bookRoot = mkdtempSync(join(tmpdir(), "pipeline-refresh-approve-freeze-"));
    dirs.push(bookRoot);
    const manifestStore = new BookTransactionManifestStore({ bookRoot });
    expect(manifestStore.recoverAll().failed).toEqual([]);
    const chapterContentVersionStore = new ChapterContentVersionStore({
      rootDir: bookRoot,
    });
    const snapshotStore = new FileSystemSnapshotStore({
      rootDir: bookRoot,
      chapterSeam: chapterContentVersionStore,
    });
    const codexStore = CodexStore.load(bookRoot);
    codexStore.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const codexProposalStore = CodexProposalStore.load(bookRoot);
    const registry = new AgentRegistry();
    const proposal = {
      proposalId: "p-1",
      generatedAt: "2026-07-20T00:00:00.000Z",
      generatedBy: {
        agent: "reconciler" as const,
        agentVersion: "0.0.1",
        promptVersion: "0.0.1",
        model: "mock-model",
        provider: "mock",
      },
      chapter: 3,
      jsonDelta: {
        chapter: 3,
        summaryAppends: [],
        summaryConsolidations: [],
        notes: [],
      },
      codexEmission: {
        intents: [
          {
            action: "update" as const,
            id: "codex:character:lin",
            kind: "character" as const,
            expectedVersion: 1,
            baseVersion: 1,
            patch: {
              kind: "character" as const,
              ops: [
                { op: "set" as const, field: "data.currentLocation", value: "北境" },
              ],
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
      },
      diffView: { line: "", table: "", yamlPatch: "" },
      rationale: "t",
      decision: "pending" as const,
      storyConflictWarnings: [],
    };
    registry.register(makeHandler("planner", {}));
    registry.register(makeHandler("composer", {}));
    registry.register(makeHandler("writer", { chapterTitle: "t", chapterText: "正文" }));
    registry.register(makeHandler("extractor", {}));
    registry.register(makeHandler("reconciler", proposal));
    registry.register(makeHandler("auditor", {
      reportId: "r-1",
      generatedAt: "2026-07-20T00:00:00.000Z",
      chapter: 3,
      passed: true,
      issues: [],
      overallRisk: "low" as const,
      suggestedAction: "approve" as const,
    }));

    const initial = emptyRuntimeState();
    initial.codexSeeded = true;
    const pipe = new Pipeline({
      bus: new EventBus(),
      router: new Router({
        defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
        routes: [],
      } satisfies RouterConfig),
      snapshotStore,
      registry,
      runtime: new MockAgentRuntime(),
      bookId: "book-refresh",
      initialState: initial,
      codexStore,
      codexProposalStore,
      archiveStore: new FileSystemArchiveStore({ rootDir: bookRoot }),
      bookTransactionContext: {
        coordinator: new BookTransactionCoordinator(manifestStore),
        chapterContentVersionStore,
      },
    });

    pipe.beginChapter(3);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});

    vi.spyOn(codexProposalStore, "reloadFromDisk").mockImplementationOnce(() => {
      throw new Error("proposal reload boom");
    });
    expect(() => pipe.approve()).toThrow(/proposal reload boom|reloadFromDisk failed/);

    const before = pipe.runtimeState();
    expect(() => pipe.assertCanRefreshAfterBookDiskReload()).toThrow(
      /approve transaction|frozen/i,
    );
    expect(() =>
      pipe.refreshAfterBookDiskReload({ truth: emptyRuntimeState(), chapter: 0 }),
    ).toThrow(/approve transaction|frozen/i);
    expect(pipe.runtimeState()).toBe(before);
  });

  it("rewind freeze blocks assert before mutation", () => {
    let faulted = false;
    const bookRoot = mkdtempSync(join(tmpdir(), "pipeline-refresh-freeze-"));
    dirs.push(bookRoot);
    const manifestStore = new BookTransactionManifestStore({
      bookRoot,
      onFault: ({ phase }) => {
        if (!faulted && phase === "after_prepared") {
          faulted = true;
          throw new Error("inject after_prepared");
        }
      },
    });
    expect(manifestStore.recoverAll().failed).toEqual([]);
    const chapterContentVersionStore = new ChapterContentVersionStore({
      rootDir: bookRoot,
    });
    const snapshotStore = new FileSystemSnapshotStore({
      rootDir: bookRoot,
      chapterSeam: chapterContentVersionStore,
    });
    for (const ch of [1, 2]) {
      const dir = join(bookRoot, ".swarm", "chapters", pad(ch));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "text.md"), `c${ch}`, "utf8");
      snapshotStore.commit({
        chapter: ch,
        text: `c${ch}`,
        truth: {
          ...emptyRuntimeState(),
          worldClock: { currentChapter: ch },
        },
        committedAt: `2026-07-20T0${ch}:00:00.000Z`,
        promptVersions: {},
        traces: [],
      });
    }

    const pipe = new Pipeline({
      bus: new EventBus(),
      router: new Router({
        defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
        routes: [],
      } satisfies RouterConfig),
      snapshotStore,
      registry: new AgentRegistry(),
      runtime: new MockAgentRuntime(),
      bookId: "book-refresh",
      initialState: emptyRuntimeState(),
      initialChapter: 2,
      codexStore: CodexStore.load(bookRoot),
      codexProposalStore: CodexProposalStore.load(bookRoot),
      archiveStore: new FileSystemArchiveStore({ rootDir: bookRoot }),
      bookTransactionContext: {
        coordinator: new BookTransactionCoordinator(manifestStore),
        chapterContentVersionStore,
        rewind: {
          bookRoot,
          codexAutoJournalStore: new CodexAutoJournalStore({
            bookRoot,
            bookId: "book-refresh",
          }),
        },
      },
    });

    expect(() => pipe.rewind(1, "user")).toThrow(/after_prepared/);
    const before = pipe.runtimeState();
    expect(() => pipe.assertCanRefreshAfterBookDiskReload()).toThrow(
      /rewind transaction|frozen/i,
    );
    expect(() =>
      pipe.refreshAfterBookDiskReload({ truth: emptyRuntimeState(), chapter: 0 }),
    ).toThrow(/rewind transaction|frozen/i);
    expect(pipe.runtimeState()).toBe(before);
    expect(existsSync(join(bookRoot, ".swarm", "chapters", pad(2)))).toBe(true);
  });

  it("listener throw on pipeline.transition does not half-fail disk refresh", () => {
    const { pipe, bus } = makePipe({
      initialChapter: 1,
      initialState: {
        ...emptyRuntimeState(),
        worldClock: { currentChapter: 1 },
        bookBible: {
          ...emptyRuntimeState().bookBible,
          storyFrame: "before",
        },
      },
    });
    let transitionCalls = 0;
    bus.on("pipeline.transition", () => {
      transitionCalls += 1;
      throw new Error("transition observer boom");
    });

    const truth = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 3 },
      bookBible: {
        ...emptyRuntimeState().bookBible,
        storyFrame: "from-disk",
      },
    };
    const out = pipe.refreshAfterBookDiskReload({ truth, chapter: 3 });
    expect(out.bookBible.storyFrame).toBe("from-disk");
    expect(pipe.runtimeState().bookBible.storyFrame).toBe("from-disk");
    expect(pipe.chapter()).toBe(3);
    expect(pipe.phase()).toBe("idle");
    expect(transitionCalls).toBe(0);
    expect(bus.historyOf("pipeline.transition")).toHaveLength(0);
  });
});
