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
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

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

function makeHandler<T>(name: AgentName, result: T): AgentHandler<unknown, T> {
  return { name, invoke: async () => result };
}

function buildFsBook(options?: {
  onFault?: ConstructorParameters<typeof BookTransactionManifestStore>[0]["onFault"];
  withRewind?: boolean;
}) {
  const bookRoot = mkdtempSync(join(tmpdir(), "pipeline-rewind-uow-"));
  dirs.push(bookRoot);
  const manifestStore = new BookTransactionManifestStore({
    bookRoot,
    ...(options?.onFault ? { onFault: options.onFault } : {}),
  });
  expect(manifestStore.recoverAll().failed).toEqual([]);
  const chapterContentVersionStore = new ChapterContentVersionStore({
    rootDir: bookRoot,
  });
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
    options?.withRewind === false
      ? undefined
      : {
          bookRoot,
          codexAutoJournalStore: new CodexAutoJournalStore({
            bookRoot,
            bookId: "book-rewind-uow",
          }),
        };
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

function makePipe(h: ReturnType<typeof buildFsBook>, initial?: RuntimeState) {
  return new Pipeline({
    bus: h.bus,
    router: h.router,
    snapshotStore: h.snapshotStore,
    registry: h.registry,
    runtime: h.runtime,
    bookId: "book-rewind-uow",
    initialState: initial ?? emptyRuntimeState(),
    initialChapter: 0,
    codexStore: h.codexStore,
    codexProposalStore: h.codexProposalStore,
    archiveStore: h.archiveStore,
    bookTransactionContext: {
      coordinator: h.coordinator,
      chapterContentVersionStore: h.chapterContentVersionStore,
      ...(h.rewind ? { rewind: h.rewind } : {}),
    },
  });
}

function seedTwoChapters(h: ReturnType<typeof buildFsBook>, base = emptyRuntimeState()) {
  writeChapterDir(h.bookRoot, 1, "c1");
  writeChapterDir(h.bookRoot, 2, "c2");
  commitChapter(h.snapshotStore, 1, base, "c1");
  commitChapter(h.snapshotStore, 2, base, "c2");
  return base;
}

describe("Pipeline rewind UoW (bookTransactionContext.rewind)", () => {
  it("happy: archivePathAbs matches listArchives + readArchive", () => {
    const h = buildFsBook();
    const base = emptyRuntimeState();
    writeChapterDir(h.bookRoot, 1, "c1");
    writeChapterDir(h.bookRoot, 2, "c2");
    writeChapterDir(h.bookRoot, 3, "c3");
    commitChapter(h.snapshotStore, 1, {
      ...base,
      lastValidContinuityAuditChapter: 3,
    }, "c1");
    commitChapter(h.snapshotStore, 2, {
      ...base,
      lastValidContinuityAuditChapter: 3,
    }, "c2");
    commitChapter(h.snapshotStore, 3, {
      ...base,
      lastValidContinuityAuditChapter: 3,
    }, "c3");

    const pipe = makePipe(h, {
      ...base,
      lastValidContinuityAuditChapter: 3,
      worldClock: { currentChapter: 3 },
    });

    let eventArchivePath: string | undefined;
    h.bus.on("snapshot", (e) => {
      if (e.action === "rewound") eventArchivePath = e.archivePath;
    });

    const truth = pipe.rewind(1, "user");
    expect(truth.lastValidContinuityAuditChapter).toBe(1);
    expect(pipe.chapter()).toBe(1);
    expect(h.snapshotStore.get(2)).toBeUndefined();
    expect(h.snapshotStore.get(3)).toBeUndefined();
    expect(existsSync(join(h.bookRoot, ".swarm", "chapters", pad(2)))).toBe(false);
    expect(eventArchivePath).toBeDefined();
    expect(eventArchivePath!.includes(".swarm")).toBe(true);
    // Absolute path — not a bare relative segment-only string.
    expect(eventArchivePath!.startsWith(h.bookRoot) || eventArchivePath!.startsWith("/")).toBe(
      true,
    );

    const listed = pipe.listArchives({ kind: "rewound" });
    expect(listed.some((e) => e.archivePath === eventArchivePath)).toBe(true);
    expect(() => pipe.readArchive(eventArchivePath!)).not.toThrow();
  });

  it("noop rewind-to-current skips coordinator; keeps snapshot", () => {
    const h = buildFsBook();
    const base = emptyRuntimeState();
    writeChapterDir(h.bookRoot, 1, "only");
    commitChapter(h.snapshotStore, 1, base, "only");
    const executeSpy = vi.spyOn(h.coordinator, "execute");
    const pipe = makePipe(h, base);
    const truth = pipe.rewind(1, "user");
    expect(executeSpy).not.toHaveBeenCalled();
    expect(truth).toBeDefined();
    expect(h.snapshotStore.get(1)).toBeDefined();
    expect(pipe.chapter()).toBe(1);
  });

  it("absent rewind seam keeps legacy path (no Manifest tx)", () => {
    const h = buildFsBook({ withRewind: false });
    const base = emptyRuntimeState();
    writeChapterDir(h.bookRoot, 1, "a");
    writeChapterDir(h.bookRoot, 2, "b");
    commitChapter(h.snapshotStore, 1, base, "a");
    commitChapter(h.snapshotStore, 2, base, "b");
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-rewind-uow",
      initialState: base,
      codexStore: h.codexStore,
      codexProposalStore: h.codexProposalStore,
      archiveStore: h.archiveStore,
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });
    const executeSpy = vi.spyOn(h.coordinator, "execute");
    pipe.rewind(1, "user");
    expect(executeSpy).not.toHaveBeenCalled();
    expect(h.snapshotStore.get(2)).toBeUndefined();
  });

  it("after_prepared freeze: approve() fail-closed; exact retry deep-equal prepareInput; mismatch fails", () => {
    let faulted = false;
    const h = buildFsBook({
      onFault: ({ phase }) => {
        if (!faulted && phase === "after_prepared") {
          faulted = true;
          throw new Error("inject after_prepared");
        }
      },
    });
    seedTwoChapters(h);
    const pipe = makePipe(h);

    const journalListSpy = vi.spyOn(h.rewind!.codexAutoJournalStore, "list");
    const inspectSpy = vi.spyOn(h.chapterContentVersionStore, "inspect");
    const executeSpy = vi.spyOn(h.coordinator, "execute");

    expect(() => pipe.rewind(1, "user")).toThrow(/after_prepared/);
    expect(executeSpy).toHaveBeenCalledTimes(1);
    const firstPrepare = structuredClone(executeSpy.mock.calls[0]![0]);
    const journalCallsAfterPlan = journalListSpy.mock.calls.length;
    const inspectCallsAfterPlan = inspectSpy.mock.calls.length;

    // P1: approve blocked by rewind freeze before lastApprove clear.
    expect(() => pipe.approve()).toThrow(/rewind transaction|frozen/i);
    expect(() => pipe.beginChapter(3)).toThrow(/rewind transaction|frozen/i);

    // Identity mismatch: no execute.
    expect(() => pipe.rewind(1, "other-user")).toThrow(/identity mismatch/i);
    expect(() => pipe.rewind(0, "user")).toThrow(/identity mismatch/i);
    expect(executeSpy).toHaveBeenCalledTimes(1);

    // Exact retry: same prepareInput, no extra planning (journal/inspect).
    const truth = pipe.rewind(1, "user");
    expect(truth).toBeDefined();
    expect(executeSpy).toHaveBeenCalledTimes(2);
    expect(executeSpy.mock.calls[1]![0]).toEqual(firstPrepare);
    expect(journalListSpy.mock.calls.length).toBe(journalCallsAfterPlan);
    expect(inspectSpy.mock.calls.length).toBe(inspectCallsAfterPlan);
    expect(h.snapshotStore.get(2)).toBeUndefined();
    expect(pipe.chapter()).toBe(1);
  });

  it("refuse rewind during in-flight writing; zero coordinator/freeze; resolve then ok", async () => {
    const h = buildFsBook();
    seedTwoChapters(h);
    const pipe = makePipe(h);
    let resolveWriter!: (v: unknown) => void;
    const writerPromise = new Promise((resolve) => {
      resolveWriter = resolve;
    });
    h.registry.register(makeHandler("composer", {}));
    h.registry.register({
      name: "writer",
      invoke: async () => writerPromise,
    });

    pipe.beginChapter(2);
    pipe.skipPlanning(2);
    await pipe.compose({});
    const writePromise = pipe.write({});
    expect(pipe.phase()).toBe("writing");

    const executeSpy = vi.spyOn(h.coordinator, "execute");
    expect(() => pipe.rewind(1, "user")).toThrow(/writing|in-flight|refuse/i);
    expect(executeSpy).not.toHaveBeenCalled();
    // Still frozen-free: beginChapter would fail on phase, not rewind freeze.
    expect(() => pipe.beginChapter(9)).toThrow(/idle|phase/i);

    resolveWriter({ chapterTitle: "t", chapterText: "body" });
    await writePromise;
    expect(pipe.phase()).toBe("awaiting_review");

    pipe.rewind(1, "user");
    expect(executeSpy).toHaveBeenCalled();
    expect(h.snapshotStore.get(2)).toBeUndefined();
  });

  it("refuse rewind during deferred consolidate; zero coordinator/freeze; resolve then rewind clears pending", async () => {
    const h = buildFsBook();
    seedTwoChapters(h);
    const pipe = makePipe(h);
    expect(pipe.phase()).toBe("idle");

    let resolveConsol!: (v: unknown) => void;
    const consolPromise = new Promise((resolve) => {
      resolveConsol = resolve;
    });
    h.registry.register({
      name: "consolidator",
      invoke: async () => consolPromise,
    });

    const pending = pipe.consolidate({});
    const executeSpy = vi.spyOn(h.coordinator, "execute");
    expect(() => pipe.rewind(1, "user")).toThrow(
      /background op|in-flight|consolidate|refuse/i,
    );
    expect(executeSpy).not.toHaveBeenCalled();
    // Blocked on in-flight op — no rewind freeze installed.
    expect(() => pipe.approve()).not.toThrow(/rewind transaction/);

    resolveConsol({
      proposalId: "consol-deferred-1",
      generatedAt: "2026-07-20T00:00:00.000Z",
      generatedBy: {
        agent: "consolidator",
        agentVersion: "0.0.1",
        promptVersion: "0.0.1",
        model: "mock-model",
        provider: "mock",
      },
      chapter: 2,
      jsonDelta: {
        chapter: 2,
        summaryAppends: [],
        summaryConsolidations: [],
        notes: [],
      },
      diffView: { line: "", table: "", yamlPatch: "" },
      rationale: "deferred",
      decision: "pending",
    });
    await pending;
    expect(pipe.pendingConsolidationProposal()?.proposalId).toBe("consol-deferred-1");

    pipe.rewind(1, "user");
    expect(executeSpy).toHaveBeenCalled();
    expect(h.snapshotStore.get(2)).toBeUndefined();
    // Settled continuation's pending must not survive across rewind.
    expect(pipe.pendingConsolidationProposal()).toBeUndefined();
    expect(pipe.chapter()).toBe(1);
  });

  it("refuse rewind during deferred createBook; abort clears tracking; then rewind ok", async () => {
    const h = buildFsBook();
    seedTwoChapters(h);
    const pipe = makePipe(h);
    expect(pipe.phase()).toBe("idle");

    let rejectArchitect!: (e: unknown) => void;
    const architectPromise = new Promise((_resolve, reject) => {
      rejectArchitect = reject;
    });
    h.registry.register({
      name: "architect",
      invoke: async () => architectPromise,
    });

    const pending = pipe.createBook({
      bookTitle: "T",
      genre: "G",
      platform: "P",
      targetChapters: 100,
      chapterWordCount: 2000,
    });
    const executeSpy = vi.spyOn(h.coordinator, "execute");
    expect(() => pipe.rewind(1, "user")).toThrow(
      /background op|in-flight|createBook|refuse/i,
    );
    expect(executeSpy).not.toHaveBeenCalled();
    expect(pipe.pendingBookBibleProposal()).toBeUndefined();

    rejectArchitect(new Error("architect aborted"));
    await expect(pending).rejects.toThrow(/architect aborted/);
    expect(pipe.pendingBookBibleProposal()).toBeUndefined();

    pipe.rewind(1, "user");
    expect(executeSpy).toHaveBeenCalled();
    expect(h.snapshotStore.get(2)).toBeUndefined();
    expect(pipe.pendingBookBibleProposal()).toBeUndefined();
    expect(pipe.chapter()).toBe(1);
  });

  it("missing dropped sourceDir fail-closed (no silent skip)", () => {
    const h = buildFsBook();
    const base = emptyRuntimeState();
    writeChapterDir(h.bookRoot, 1, "c1");
    // Snapshot for ch2 exists in store but directory removed → incomplete archive.
    commitChapter(h.snapshotStore, 1, base, "c1");
    commitChapter(h.snapshotStore, 2, base, "c2");
    rmSync(join(h.bookRoot, ".swarm", "chapters", pad(2)), {
      recursive: true,
      force: true,
    });
    const pipe = makePipe(h, base);
    const executeSpy = vi.spyOn(h.coordinator, "execute");
    expect(() => pipe.rewind(1, "user")).toThrow(/sourceDir missing|incomplete archive/i);
    expect(executeSpy).not.toHaveBeenCalled();
    expect(h.snapshotStore.get(2)).toBeDefined();
  });

  it("observer emit error after durable success does not restore freeze", () => {
    const h = buildFsBook();
    seedTwoChapters(h);
    const pipe = makePipe(h);

    h.bus.on("snapshot", (e) => {
      if (e.action === "rewound") {
        throw new Error("hostile observer");
      }
    });

    expect(() => pipe.rewind(1, "user")).toThrow(/hostile observer/);
    expect(h.snapshotStore.get(2)).toBeUndefined();
    expect(pipe.chapter()).toBe(1);
    expect(() => pipe.beginChapter(3)).not.toThrow(/rewind transaction/);
  });

  it("cold recover: after_committing crash → new ManifestStore recoverAll roll-forward", () => {
    let faulted = false;
    const h = buildFsBook({
      onFault: ({ phase }) => {
        if (!faulted && phase === "after_committing") {
          faulted = true;
          throw new Error("inject after_committing");
        }
      },
    });
    seedTwoChapters(h);
    const pipe1 = makePipe(h);
    expect(() => pipe1.rewind(1, "user")).toThrow(/after_committing/);
    // Crash left freeze in old process; chapters may still appear until recover.
    expect(h.snapshotStore.get(2)).toBeDefined();

    // Cold open: NEW ManifestStore recoverAll roll-forward, then new stores.
    const recoveredManifest = new BookTransactionManifestStore({
      bookRoot: h.bookRoot,
    });
    const recovery = recoveredManifest.recoverAll();
    expect(recovery.failed).toEqual([]);
    expect(recovery.recovered.length).toBeGreaterThan(0);

    const chapterContentVersionStore = new ChapterContentVersionStore({
      rootDir: h.bookRoot,
    });
    const snapshotStore = new FileSystemSnapshotStore({
      rootDir: h.bookRoot,
      chapterSeam: chapterContentVersionStore,
    });
    const archiveStore = new FileSystemArchiveStore({ rootDir: h.bookRoot });
    expect(snapshotStore.get(1)).toBeDefined();
    expect(snapshotStore.get(2)).toBeUndefined();
    expect(existsSync(join(h.bookRoot, ".swarm", "chapters", pad(2)))).toBe(false);
    expect(archiveStore.list({ kind: "rewound" }).length).toBeGreaterThan(0);

    const pipe2 = new Pipeline({
      bus: new EventBus(),
      router: h.router,
      snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-rewind-uow",
      initialState: snapshotStore.get(1)?.truth ?? emptyRuntimeState(),
      initialChapter: 1,
      codexStore: CodexStore.load(h.bookRoot),
      codexProposalStore: CodexProposalStore.load(h.bookRoot),
      archiveStore,
      bookTransactionContext: {
        coordinator: new BookTransactionCoordinator(recoveredManifest),
        chapterContentVersionStore,
        rewind: {
          bookRoot: h.bookRoot,
          codexAutoJournalStore: new CodexAutoJournalStore({
            bookRoot: h.bookRoot,
            bookId: "book-rewind-uow",
          }),
        },
      },
    });
    expect(pipe2.chapter()).toBe(1);
    expect(pipe2.listArchives({ kind: "rewound" }).length).toBeGreaterThan(0);
  });

  it("without bookTransactionContext at all, legacy still works (InMemory)", () => {
    const bus = new EventBus();
    const router = new Router({
      defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
      routes: [],
    } satisfies RouterConfig);
    const registry = new AgentRegistry();
    const snapshotStore = new InMemorySnapshotStore();
    const base = emptyRuntimeState();
    snapshotStore.commit({
      chapter: 1,
      text: "a",
      truth: base,
      committedAt: "2026-07-20T01:00:00.000Z",
      promptVersions: {},
      traces: [],
    });
    snapshotStore.commit({
      chapter: 2,
      text: "b",
      truth: base,
      committedAt: "2026-07-20T02:00:00.000Z",
      promptVersions: {},
      traces: [],
    });
    const pipe = new Pipeline({
      bus,
      router,
      snapshotStore,
      registry,
      runtime: new MockAgentRuntime(),
      bookId: "mem-book",
      initialState: base,
    codexStore: _emptyCodex.store,
  });
    pipe.rewind(1, "user");
    expect(snapshotStore.get(2)).toBeUndefined();
    expect(pipe.chapter()).toBe(1);
  });
});
