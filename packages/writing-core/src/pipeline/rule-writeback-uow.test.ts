/**
 * Durable acceptance for the rule-writeback unit of work.
 *
 * Everything here runs against a REAL book root: real manifest store, real
 * coordinator, real CodexStore, real FileSystemSnapshotStore. Faults are
 * injected through the manifest store's own `onFault` phases rather than by
 * wrapping the coordinator in a thrower, so the failure lands inside the real
 * durability sequence and leaves real on-disk state to recover from.
 *
 * The property under test is the reason this package exists: the Codex entry
 * and the runtime lifecycle either both land or neither does.
 */
import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  emptyRuntimeState,
  type CpfSuppressionMask,
  type RuleWritebackPatch,
  type RuntimeState,
} from "@muses/writing-contracts";
import { BookTransactionCoordinator } from "../codex/book-transaction-coordinator.js";
import {
  BookTransactionManifestStore,
  type BookTransactionFaultPhase,
} from "../codex/book-transaction-manifest-store.js";
import { CodexStore } from "../codex/fs-codex-store.js";
import { ruleWritebackEntryId } from "../codex/rule-writeback-entry.js";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { ChapterContentVersionStore } from "../snapshot/chapter-content-version-store.js";
import { FileSystemSnapshotStore } from "../snapshot/fs-snapshot-store.js";
import { AgentRegistry } from "./agent-registry.js";
import { Pipeline } from "./pipeline.js";
import { ruleWritebackTransactionId } from "./rule-writeback-unit-of-work.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const CHAPTER = 3;
const BOOK_ID = "book-rwb";

function mask(): CpfSuppressionMask {
  return {
    maskId: "mask-1",
    issueFingerprint: {
      kind: "location_conflict",
      subject: "Ye Yi",
      predicateFamily: "location",
      scope: { fromChapter: 1, toChapter: 2 },
    },
    sourceReviewId: "ca-1",
    sourceIssueId: "iss-1",
    settledAt: "2026-01-01T00:00:00.000Z",
    chapterAtCreation: 2,
    writebackRejected: false,
    status: "active",
  };
}

function patch(overrides: Partial<RuleWritebackPatch> = {}): RuleWritebackPatch {
  return {
    id: "rwp-1",
    targetStore: "book-rules",
    scope: "book",
    entityId: "Ye Yi",
    ruleFamily: "location",
    baseVersion: 0,
    expectedEntityHash: "",
    operations: [],
    sourceMaskIds: ["mask-1"],
    rationale: "settled continuity issue",
    status: "pending",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function initialState(): RuntimeState {
  const base = emptyRuntimeState();
  return {
    ...base,
    codexSeeded: true,
    worldClock: { currentChapter: CHAPTER },
    ruleWritebackPatches: [patch()],
    cpfSuppressionMasks: [mask()],
  } as RuntimeState;
}

/** Open (or re-open) a book root. Re-opening models a cold process start. */
function openBook(
  bookRoot: string,
  options?: { onFault?: (ctx: { phase: BookTransactionFaultPhase }) => void },
) {
  const manifestStore = new BookTransactionManifestStore({
    bookRoot,
    ...(options?.onFault ? { onFault: options.onFault } : {}),
  });
  const recovery = manifestStore.recoverAll();
  const chapterContentVersionStore = new ChapterContentVersionStore({ rootDir: bookRoot });
  const snapshotStore = new FileSystemSnapshotStore({
    rootDir: bookRoot,
    chapterSeam: chapterContentVersionStore,
  });
  const codexStore = CodexStore.load(bookRoot);
  const coordinator = new BookTransactionCoordinator(manifestStore);
  return {
    bookRoot,
    manifestStore,
    recovery,
    snapshotStore,
    codexStore,
    coordinator,
    chapterContentVersionStore,
  };
}

function makeBook(options?: { onFault?: (ctx: { phase: BookTransactionFaultPhase }) => void }) {
  const bookRoot = mkdtempSync(join(tmpdir(), "rwb-uow-"));
  dirs.push(bookRoot);
  return openBook(bookRoot, options);
}

function makePipeline(h: ReturnType<typeof openBook>, state: RuntimeState): Pipeline {
  return new Pipeline({
    bus: new EventBus(),
    router: new Router({
      defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
      routes: [],
    }),
    snapshotStore: h.snapshotStore,
    registry: new AgentRegistry(),
    runtime: new MockAgentRuntime(),
    bookId: BOOK_ID,
    initialState: state,
    codexStore: h.codexStore,
    bookTransactionContext: {
      coordinator: h.coordinator,
      chapterContentVersionStore: h.chapterContentVersionStore,
    },
  });
}

function apply(pipe: Pipeline) {
  return pipe.applyRuleWritebackTransaction({
    patch: patch(),
    sourceMaskIds: ["mask-1"],
  });
}

const entryId = () => ruleWritebackEntryId("rwp-1");
const txId = () => ruleWritebackTransactionId(BOOK_ID, "rwp-1");

function truthPath(bookRoot: string): string {
  return join(bookRoot, ".swarm", "chapters", String(CHAPTER).padStart(4, "0"), "truth.json");
}

function readTruthBytes(bookRoot: string): string | null {
  try {
    return readFileSync(truthPath(bookRoot), "utf-8");
  } catch {
    return null;
  }
}

describe("rule-writeback UoW — durability", () => {
  it("commits Codex entry and runtime lifecycle atomically", () => {
    const h = makeBook();
    const pipe = makePipeline(h, initialState());

    const result = apply(pipe);

    expect(result.entryId).toBe(entryId());
    expect(result.changedIds).toContain(entryId());
    // Codex side landed.
    expect(h.codexStore.list().some((e) => e.id === entryId())).toBe(true);
    // Runtime side landed, in the same transaction.
    const state = pipe.runtimeState();
    expect(state.ruleWritebackPatches?.[0]?.status).toBe("applied");
    expect(state.cpfSuppressionMasks?.[0]?.status).toBe("expired");
    // And the legacy prose was never touched.
    expect(state.bookBible.bookRules).toBe("");
    expect(h.manifestStore.readManifest(txId())?.status).toBe("committed");
  });

  // The frozen stamp must be the patch's own createdAt, not a clock read —
  // otherwise a retry would produce different bytes for the same transaction id
  // and could never resume.
  it("no existing snapshot: meta.committedAt equals the patch createdAt", () => {
    const h = makeBook();
    const pipe = makePipeline(h, initialState());
    expect(h.snapshotStore.get(CHAPTER)).toBeUndefined();

    apply(pipe);

    const metaPath = join(
      h.bookRoot,
      ".swarm",
      "chapters",
      String(CHAPTER).padStart(4, "0"),
      "meta.json",
    );
    const meta = JSON.parse(readFileSync(metaPath, "utf-8")) as { committedAt: string };
    expect(meta.committedAt).toBe(patch().createdAt);
  });

  it("an identical re-apply resumes rather than writing a second entry", () => {
    const h = makeBook();
    const pipe = makePipeline(h, initialState());
    apply(pipe);

    // Second call with the same patch: the cache is cleared after success, so
    // this re-plans and must land on the same durable transaction id.
    const before = h.codexStore.list().length;
    expect(() => apply(pipe)).toThrow();
    expect(h.codexStore.list().length).toBe(before);
  });

  describe("same-process coordinator faults", () => {
    // after_target: bytes are on disk but the manifest has not reached
    // committed. The retry must drive the SAME transaction to completion.
    it("after_target — retry finishes the committing transaction, no duplicate", () => {
      let armed = true;
      const h = makeBook({
        onFault: ({ phase }) => {
          if (armed && phase === "after_target") {
            armed = false;
            throw new Error("injected after_target fault");
          }
        },
      });
      const pipe = makePipeline(h, initialState());

      expect(() => apply(pipe)).toThrow(/after_target/);
      // Runtime must NOT have advanced.
      expect(pipe.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("pending");

      // Exact resume of the frozen bytes.
      const result = apply(pipe);
      expect(result.entryId).toBe(entryId());
      expect(pipe.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("applied");
      expect(h.codexStore.list().filter((e) => e.id === entryId())).toHaveLength(1);
      expect(h.manifestStore.readManifest(txId())?.status).toBe("committed");
    });

    it("after_prepared — nothing durable, runtime untouched, truth bytes unchanged", () => {
      let armed = true;
      const h = makeBook({
        onFault: ({ phase }) => {
          if (armed && phase === "after_prepared") {
            armed = false;
            throw new Error("injected after_prepared fault");
          }
        },
      });
      const pipe = makePipeline(h, initialState());
      const truthBefore = readTruthBytes(h.bookRoot);

      expect(() => apply(pipe)).toThrow(/after_prepared/);

      expect(pipe.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("pending");
      expect(h.codexStore.list().some((e) => e.id === entryId())).toBe(false);
      expect(readTruthBytes(h.bookRoot)).toBe(truthBefore);

      // Removing the fault lets the same call converge.
      const result = apply(pipe);
      expect(result.entryId).toBe(entryId());
      expect(pipe.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("applied");
    });

    // The manifest reached committed before the throw, so the durable work IS
    // done — the retry only has to finish the in-memory half, exactly once.
    it("after_committed — retry converges once, no duplicate entry", () => {
      let armed = true;
      const h = makeBook({
        onFault: ({ phase }) => {
          if (armed && phase === "after_committed") {
            armed = false;
            throw new Error("injected after_committed fault");
          }
        },
      });
      const pipe = makePipeline(h, initialState());

      expect(() => apply(pipe)).toThrow(/after_committed/);
      // Memory has not advanced yet even though disk has.
      expect(pipe.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("pending");

      const result = apply(pipe);
      expect(result.entryId).toBe(entryId());
      expect(pipe.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("applied");
      expect(h.codexStore.list().filter((e) => e.id === entryId())).toHaveLength(1);
      expect(h.manifestStore.readManifest(txId())?.status).toBe("committed");
    });

    it("freezes the Pipeline while a transaction is pending", () => {
      let armed = true;
      const h = makeBook({
        onFault: ({ phase }) => {
          if (armed && phase === "after_target") {
            armed = false;
            throw new Error("injected after_target fault");
          }
        },
      });
      const pipe = makePipeline(h, initialState());
      expect(() => apply(pipe)).toThrow();

      // A DIFFERENT patch must not slip past the frozen cache.
      expect(() =>
        pipe.applyRuleWritebackTransaction({
          patch: patch({ id: "rwp-2" }),
          sourceMaskIds: ["mask-1"],
        }),
      ).toThrow(/frozen/);
      // Global read-only: approve, rewind and disk-reload all refuse.
      expect(() => pipe.approve()).toThrow(/rule-writeback transaction .* is frozen/);
      expect(() => pipe.rewind(1)).toThrow(/frozen/);
      expect(() => pipe.assertCanRefreshAfterBookDiskReload()).toThrow(/frozen/);
    });

    // Resume must replay the FROZEN bytes, not re-plan from the caller's
    // current arguments — otherwise a caller that mutated the patch between
    // attempts would silently commit different content under the same id.
    it("resumes the original frozen payload even when the retry passes altered content", () => {
      let armed = true;
      const h = makeBook({
        onFault: ({ phase }) => {
          if (armed && phase === "after_target") {
            armed = false;
            throw new Error("injected after_target fault");
          }
        },
      });
      const pipe = makePipeline(h, initialState());
      expect(() => apply(pipe)).toThrow();

      // Same patch id, DIFFERENT rationale — i.e. a different rule line.
      pipe.applyRuleWritebackTransaction({
        patch: patch({ rationale: "ALTERED_MUST_NOT_LAND" }),
        sourceMaskIds: ["mask-1"],
      });

      const entry = h.codexStore.list().find((e) => e.id === entryId());
      expect(entry).toBeDefined();
      const raw = (entry as { data: { raw?: string } }).data.raw;
      expect(raw).toBe("[rule-writeback:rwp-1] Ye Yi/location: settled continuity issue");
      expect(raw).not.toContain("ALTERED_MUST_NOT_LAND");
    });
  });

  it("cross-process: a committed transaction is visible after a cold reopen", () => {
    const h = makeBook();
    const pipe = makePipeline(h, initialState());
    apply(pipe);

    // Brand-new stores over the same root + recoverAll — a real cold start,
    // not a same-memory re-call.
    const reopened = openBook(h.bookRoot);
    expect(reopened.recovery.failed).toEqual([]);

    expect(reopened.codexStore.list().filter((e) => e.id === entryId())).toHaveLength(1);
    const truth = reopened.snapshotStore.get(CHAPTER)?.truth;
    expect(truth?.ruleWritebackPatches?.[0]?.status).toBe("applied");
    expect(truth?.cpfSuppressionMasks?.[0]?.status).toBe("expired");
  });

  it("cross-process: an interrupted transaction rolls forward on reopen", () => {
    let armed = true;
    const h = makeBook({
      onFault: ({ phase }) => {
        if (armed && phase === "after_committing") {
          armed = false;
          throw new Error("injected after_committing fault");
        }
      },
    });
    const pipe = makePipeline(h, initialState());
    expect(() => apply(pipe)).toThrow(/after_committing/);

    // Cold reopen: recoverAll must ROLL FORWARD, not leave a residual
    // committing manifest and not roll back to nothing. `<= 1 entry` would have
    // accepted a silent rollback that loses the lifecycle half entirely.
    const reopened = openBook(h.bookRoot);
    expect(reopened.recovery.failed).toEqual([]);
    expect(reopened.manifestStore.readManifest(txId())?.status).toBe("committed");
    expect(reopened.codexStore.list().filter((e) => e.id === entryId())).toHaveLength(1);
    const truth = reopened.snapshotStore.get(CHAPTER)?.truth;
    expect(truth?.ruleWritebackPatches?.[0]?.status).toBe("applied");
    expect(truth?.cpfSuppressionMasks?.[0]?.status).toBe("expired");
  });
});

describe("rule-writeback recovery when the Codex half already exists", () => {
  const RULE_LINE = "[rule-writeback:rwp-1] Ye Yi/location: settled continuity issue";

  /**
   * Seed a canonical reconciler entry with NO transaction history — the entry
   * exists, the patch is still pending, and there is no manifest to resume
   * from. This is the state the classifier has to handle: any non-transactional
   * write path (a restored backup, an operator edit, a pre-combined-UoW
   * codebase) can produce it, and an unconditional create would hit
   * existing_id and never converge.
   */
  function seedCanonicalEntry(h: ReturnType<typeof openBook>, extra?: Record<string, unknown>) {
    h.codexStore.applyOps(
      [
        {
          type: "upsert",
          expectedVersion: null,
          entry: {
            id: entryId(),
            kind: "world_rule",
            name: "Rule Writeback",
            source: "reconciler",
            sourceChapter: CHAPTER,
            data: {
              ruleType: "general",
              scope: "universal",
              constraints: [RULE_LINE],
              raw: RULE_LINE,
              ...(extra ?? {}),
            },
          },
        } as never,
      ],
      "reconciler",
    );
  }

  it("converges via a lifecycle-only transaction instead of failing on existing_id", () => {
    const h = makeBook();
    seedCanonicalEntry(h);
    const pipe = makePipeline(h, initialState());

    const result = apply(pipe);

    // Runtime caught up...
    expect(pipe.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("applied");
    expect(pipe.runtimeState().cpfSuppressionMasks?.[0]?.status).toBe("expired");
    // ...without writing a second entry or bumping the existing one.
    const entries = h.codexStore.list().filter((e) => e.id === entryId());
    expect(entries).toHaveLength(1);
    expect(entries[0]!.version).toBe(1);
    // P1b: the durable entry id is still announced, so a client that missed the
    // original event is told to reload.
    expect(result.changedIds).toContain(entryId());
  });

  it("fails closed when the id holds a migrated backfill entry", () => {
    const h = makeBook();
    const pipe = makePipeline(h, initialState());
    // Seed a migrated-provenance entry at the live patch's id.
    h.codexStore.applyOps(
      [
        {
          type: "upsert",
          expectedVersion: null,
          entry: {
            id: entryId(),
            kind: "world_rule",
            name: "Rule Writeback",
            source: "migrated",
            sourceChapter: 0,
            legacyKeys: [`bookBible/bookRules#rule-writeback:rwp-1`],
            data: {
              ruleType: "general",
              scope: "universal",
              constraints: ["[rule-writeback:rwp-1] Ye Yi/location: settled continuity issue"],
              raw: "[rule-writeback:rwp-1] Ye Yi/location: settled continuity issue",
            },
          },
        } as never,
      ],
      "migrated",
    );

    expect(() => apply(pipe)).toThrow(/migration backfill/);
    expect(pipe.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("pending");
  });

  it("fails closed when the id holds a non-canonical entry", () => {
    const h = makeBook();
    const pipe = makePipeline(h, initialState());
    h.codexStore.applyOps(
      [
        {
          type: "upsert",
          expectedVersion: null,
          entry: {
            id: entryId(),
            kind: "world_rule",
            name: "Rule Writeback",
            source: "reconciler",
            sourceChapter: 3,
            data: {
              ruleType: "general",
              scope: "universal",
              constraints: ["[rule-writeback:rwp-1] Ye Yi/location: settled continuity issue"],
              raw: "[rule-writeback:rwp-1] Ye Yi/location: settled continuity issue",
              // Rendered by planner/writer, so this is NOT the entry we wrote.
              forbiddenAbilities: ["teleport"],
            },
          },
        } as never,
      ],
      "reconciler",
    );

    expect(() => apply(pipe)).toThrow(/not canonical/);
    expect(pipe.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("pending");
  });
});

describe("rule-writeback reject guard", () => {
  it("allows reject while nothing durable exists", () => {
    const h = makeBook();
    const pipe = makePipeline(h, initialState());
    expect(pipe.ruleWritebackRejectable("rwp-1")).toEqual({ ok: true });
  });

  // Without a store, codexEntries() is empty — "cannot see one" must never be
  // read as "there is none", or a patch backed by real durable truth could be
  // rejected.
  it("refuses reject when there is no codexStore to prove absence with", () => {
    const h = makeBook();
    const pipe = new Pipeline({
      bus: new EventBus(),
      router: new Router({
        defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
        routes: [],
      }),
      snapshotStore: h.snapshotStore,
      registry: new AgentRegistry(),
      runtime: new MockAgentRuntime(),
      bookId: BOOK_ID,
      initialState: initialState(),
      // no codexStore
      bookTransactionContext: {
        coordinator: h.coordinator,
        chapterContentVersionStore: h.chapterContentVersionStore,
      },
    });

    const verdict = pipe.ruleWritebackRejectable("rwp-1");
    expect(verdict.ok).toBe(false);
    expect(verdict.ok === false && verdict.reason).toMatch(/codexStore/);
    expect(() =>
      pipe.rejectRuleWritebackTransaction({ patchId: "rwp-1", masks: [mask()] }),
    ).toThrow(/codexStore/);
  });

  // Reject is snapshot-only now, so it must work with NO transaction context at
  // all — proving it no longer depends on the coordinator.
  it("rejects successfully without any bookTransactionContext", () => {
    const h = makeBook();
    const pipe = new Pipeline({
      bus: new EventBus(),
      router: new Router({
        defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
        routes: [],
      }),
      snapshotStore: h.snapshotStore,
      registry: new AgentRegistry(),
      runtime: new MockAgentRuntime(),
      bookId: BOOK_ID,
      initialState: initialState(),
      codexStore: h.codexStore,
      // no bookTransactionContext
    });

    pipe.rejectRuleWritebackTransaction({ patchId: "rwp-1", masks: [mask()] });

    expect(pipe.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("rejected");
    const reopened = openBook(h.bookRoot);
    expect(reopened.snapshotStore.get(CHAPTER)?.truth.ruleWritebackPatches?.[0]?.status).toBe(
      "rejected",
    );
  });

  it("rejects durably: disk and memory move together", () => {
    const h = makeBook();
    const pipe = makePipeline(h, initialState());

    pipe.rejectRuleWritebackTransaction({ patchId: "rwp-1", masks: [mask()] });

    expect(pipe.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("rejected");
    expect(pipe.runtimeState().cpfSuppressionMasks?.[0]?.writebackRejected).toBe(true);
    // Durable, not just in memory.
    const reopened = openBook(h.bookRoot);
    expect(reopened.snapshotStore.get(CHAPTER)?.truth.ruleWritebackPatches?.[0]?.status).toBe(
      "rejected",
    );
  });

  // The original bug: applyDecisionDelta moved memory BEFORE the snapshot
  // commit, so a snapshot fault left memory `rejected` while disk stayed
  // `pending` — and the handler's pending-only lookup then refused every retry.
  /**
   * Faults INSIDE the real atomic write, after the tmp file exists but before
   * the rename — a stub that throws before touching the filesystem would only
   * prove the in-memory ordering, not that the target is atomic.
   */
  it("existing truth: a fault after the tmp write leaves the original bytes intact", () => {
    const bookRoot = mkdtempSync(join(tmpdir(), "rwb-reject-"));
    dirs.push(bookRoot);
    let armed = false;
    const chapterContentVersionStore = new ChapterContentVersionStore({ rootDir: bookRoot });
    const snapshotStore = new FileSystemSnapshotStore({
      rootDir: bookRoot,
      chapterSeam: chapterContentVersionStore,
      afterTruthTmpWrite: () => {
        if (armed) {
          armed = false;
          throw new Error("injected afterTruthTmpWrite fault");
        }
      },
    });
    const manifestStore = new BookTransactionManifestStore({ bookRoot });
    manifestStore.recoverAll();
    const h = {
      bookRoot,
      manifestStore,
      recovery: { failed: [] },
      snapshotStore,
      codexStore: CodexStore.load(bookRoot),
      coordinator: new BookTransactionCoordinator(manifestStore),
      chapterContentVersionStore,
    } as unknown as ReturnType<typeof openBook>;
    // Baseline must be the PENDING truth, written directly. Establishing it by
    // calling reject would leave disk already `rejected`, and then "bytes
    // unchanged" would hold even if the original memory-before-disk bug were
    // still present — the assertion could not distinguish the failure.
    snapshotStore.commitTruthOnly!({ chapter: CHAPTER, truth: initialState() });
    const baseline = readTruthBytes(bookRoot);
    expect(baseline).not.toBeNull();
    expect(JSON.parse(baseline!).ruleWritebackPatches[0].status).toBe("pending");

    armed = true;
    const pending = makePipeline(h, initialState());
    expect(() =>
      pending.rejectRuleWritebackTransaction({ patchId: "rwp-1", masks: [mask()] }),
    ).toThrow(/afterTruthTmpWrite/);

    // Disk still PENDING, byte-identical; memory did not run ahead of it.
    expect(readTruthBytes(bookRoot)).toBe(baseline);
    expect(pending.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("pending");
    // And a cold reopen over the same root hydrates `pending` too — proving a
    // restarted process cannot observe a rejected patch the write never landed.
    expect(
      openBook(bookRoot).snapshotStore.get(CHAPTER)?.truth.ruleWritebackPatches?.[0]?.status,
    ).toBe("pending");

    // Retry converges on both sides.
    pending.rejectRuleWritebackTransaction({ patchId: "rwp-1", masks: [mask()] });
    expect(pending.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("rejected");
    expect(JSON.parse(readTruthBytes(bookRoot)!).ruleWritebackPatches[0].status).toBe("rejected");
  });

  it("no existing snapshot: a fault leaves no partial truth behind and retries clean", () => {
    const bookRoot = mkdtempSync(join(tmpdir(), "rwb-reject-nosnap-"));
    dirs.push(bookRoot);
    let armed = true;
    const chapterContentVersionStore = new ChapterContentVersionStore({ rootDir: bookRoot });
    const snapshotStore = new FileSystemSnapshotStore({
      rootDir: bookRoot,
      chapterSeam: chapterContentVersionStore,
      // The staging branch, not the existing-truth branch.
      beforeStagingRename: () => {
        if (armed) {
          armed = false;
          throw new Error("injected beforeStagingRename fault");
        }
      },
    });
    const manifestStore = new BookTransactionManifestStore({ bookRoot });
    manifestStore.recoverAll();
    const h = {
      bookRoot,
      manifestStore,
      recovery: { failed: [] },
      snapshotStore,
      codexStore: CodexStore.load(bookRoot),
      coordinator: new BookTransactionCoordinator(manifestStore),
      chapterContentVersionStore,
    } as unknown as ReturnType<typeof openBook>;
    const pipe = makePipeline(h, initialState());

    expect(readTruthBytes(bookRoot)).toBeNull();
    expect(() =>
      pipe.rejectRuleWritebackTransaction({ patchId: "rwp-1", masks: [mask()] }),
    ).toThrow(/beforeStagingRename/);

    // No partial bundle published at all — not just a missing truth.json.
    expect(readTruthBytes(bookRoot)).toBeNull();
    expect(
      existsSync(join(bookRoot, ".swarm", "chapters", String(CHAPTER).padStart(4, "0"))),
    ).toBe(false);
    expect(pipe.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("pending");

    pipe.rejectRuleWritebackTransaction({ patchId: "rwp-1", masks: [mask()] });
    expect(pipe.runtimeState().ruleWritebackPatches?.[0]?.status).toBe("rejected");
    expect(readTruthBytes(bookRoot)).not.toBeNull();
  });

  it("refuses reject once the entry is committed", () => {
    const h = makeBook();
    const pipe = makePipeline(h, initialState());
    apply(pipe);

    const verdict = pipe.ruleWritebackRejectable("rwp-1");
    expect(verdict.ok).toBe(false);
    expect(verdict.ok === false && verdict.reason).toMatch(/durable Codex entry/);
  });

  // The third state: PREPARED. Nothing has been written to the target yet, but
  // a manifest exists and the cache is frozen — rejecting now would strand it.
  it("refuses reject in the prepared state", () => {
    const h = makeBook({
      onFault: ({ phase }) => {
        if (phase === "after_prepared") throw new Error("persistent after_prepared fault");
      },
    });
    const pipe = makePipeline(h, initialState());
    expect(() => apply(pipe)).toThrow(/after_prepared/);

    const verdict = pipe.ruleWritebackRejectable("rwp-1");
    expect(verdict.ok).toBe(false);
    expect(verdict.ok === false && verdict.reason).toMatch(/frozen/);
    expect(() =>
      pipe.rejectRuleWritebackTransaction({ patchId: "rwp-1", masks: [mask()] }),
    ).toThrow(/frozen/);
  });

  // A failed resume is when we know LEAST about what landed, so it must not
  // fall back to a "safe" reject.
  it("refuses reject while a transaction is frozen, and stays refused after a failed resume", () => {
    const h = makeBook({
      onFault: ({ phase }) => {
        if (phase === "after_target") throw new Error("persistent after_target fault");
      },
    });
    const pipe = makePipeline(h, initialState());
    expect(() => apply(pipe)).toThrow();

    const first = pipe.ruleWritebackRejectable("rwp-1");
    expect(first.ok).toBe(false);
    expect(first.ok === false && first.reason).toMatch(/frozen/);

    // Resume fails again — still refused, still recovery-required.
    expect(() => apply(pipe)).toThrow();
    const second = pipe.ruleWritebackRejectable("rwp-1");
    expect(second.ok).toBe(false);
    expect(second.ok === false && second.reason).toMatch(/frozen/);
  });
});
