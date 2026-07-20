import { describe, expect, it, vi } from "vitest";
import { emptyRuntimeState } from "@muses/writing-contracts";
import type { ChapterSnapshot, SnapshotStore } from "../snapshot/snapshot-store.js";
import {
  ReloadApproveTransactionError,
  reloadApproveTransactionState,
} from "./reload-approve-transaction.js";

function makeSnapshot(chapter: number, text = "正文"): ChapterSnapshot {
  return {
    chapter,
    text,
    truth: {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: chapter },
    },
    candidates: null,
    traces: [],
    committedAt: "2026-07-20T00:00:00.000Z",
    promptVersions: {},
  };
}

function makeSnapshotStore(
  options: {
    snapshot?: ChapterSnapshot | undefined;
    reload?: () => void;
    omitReload?: boolean;
    getThrows?: Error;
  } = {},
): SnapshotStore {
  const snapshot = options.snapshot;
  const store = {
    commit: vi.fn(),
    get: vi.fn((chapter: number) => {
      if (options.getThrows) throw options.getThrows;
      if (snapshot && snapshot.chapter === chapter) return snapshot;
      return undefined;
    }),
    list: vi.fn(() => (snapshot ? [snapshot] : [])),
    rewind: vi.fn(),
    clear: vi.fn(),
    size: vi.fn(() => (snapshot ? 1 : 0)),
    dirOf: vi.fn(() => undefined),
  } as unknown as SnapshotStore;

  if (!options.omitReload) {
    (store as SnapshotStore & { reloadFromDisk: () => void }).reloadFromDisk =
      options.reload ?? vi.fn();
  }
  return store;
}

describe("reloadApproveTransactionState", () => {
  it("reloads codex → proposal → snapshot then returns a deep-cloned snapshot", () => {
    const order: string[] = [];
    const live = makeSnapshot(7, "live-text");
    const codexStore = {
      reloadFromDisk: vi.fn(() => {
        order.push("codex");
      }),
    };
    const proposalStore = {
      reloadFromDisk: vi.fn(() => {
        order.push("proposal");
      }),
    };
    const snapshotStore = makeSnapshotStore({
      snapshot: live,
      reload: () => {
        order.push("snapshot");
      },
    });

    const result = reloadApproveTransactionState({
      chapter: 7,
      snapshotStore,
      codexStore,
      codexProposalStore: proposalStore,
    });

    expect(order).toEqual(["codex", "proposal", "snapshot"]);
    expect(codexStore.reloadFromDisk).toHaveBeenCalledTimes(1);
    expect(proposalStore.reloadFromDisk).toHaveBeenCalledTimes(1);
    expect(snapshotStore.get).toHaveBeenCalledWith(7);

    expect(result.chapter).toBe(7);
    expect(result.text).toBe("live-text");
    // Not the same reference as store-owned snapshot.
    expect(result).not.toBe(live);
    expect(result.truth).not.toBe(live.truth);
    // Mutating clone must not touch store object.
    (result as { text: string }).text = "mutated";
    expect(live.text).toBe("live-text");
  });

  it("skips optional stores when absent but still reloads snapshot", () => {
    const order: string[] = [];
    const snapshotStore = makeSnapshotStore({
      snapshot: makeSnapshot(1),
      reload: () => {
        order.push("snapshot");
      },
    });

    reloadApproveTransactionState({
      chapter: 1,
      snapshotStore,
    });

    expect(order).toEqual(["snapshot"]);
  });

  it("short-circuits on codex reload fault without calling later stages", () => {
    const proposalReload = vi.fn();
    const snapshotReload = vi.fn();
    const snapshotStore = makeSnapshotStore({
      snapshot: makeSnapshot(2),
      reload: snapshotReload,
    });

    expect(() =>
      reloadApproveTransactionState({
        chapter: 2,
        snapshotStore,
        codexStore: {
          reloadFromDisk: () => {
            throw new Error("codex disk boom");
          },
        },
        codexProposalStore: { reloadFromDisk: proposalReload },
      }),
    ).toThrowError(
      expect.objectContaining({
        name: "ReloadApproveTransactionError",
        stage: "codex_reload",
        code: "reload_threw",
        message: expect.stringContaining("codex disk boom"),
      }),
    );

    expect(proposalReload).not.toHaveBeenCalled();
    expect(snapshotReload).not.toHaveBeenCalled();
    expect(snapshotStore.get).not.toHaveBeenCalled();
  });

  it("short-circuits on proposal reload fault after codex succeeded", () => {
    const codexReload = vi.fn();
    const snapshotReload = vi.fn();
    const snapshotStore = makeSnapshotStore({
      snapshot: makeSnapshot(3),
      reload: snapshotReload,
    });

    expect(() =>
      reloadApproveTransactionState({
        chapter: 3,
        snapshotStore,
        codexStore: { reloadFromDisk: codexReload },
        codexProposalStore: {
          reloadFromDisk: () => {
            throw new Error("proposal boom");
          },
        },
      }),
    ).toThrowError(
      expect.objectContaining({
        stage: "proposal_reload",
        code: "reload_threw",
        message: expect.stringContaining("proposal boom"),
      }),
    );

    expect(codexReload).toHaveBeenCalledTimes(1);
    expect(snapshotReload).not.toHaveBeenCalled();
    // Disk already committed: helper does not fake-rollback codex reload.
  });

  it("short-circuits on snapshot reload fault after earlier reloads", () => {
    const codexReload = vi.fn();
    const proposalReload = vi.fn();

    expect(() =>
      reloadApproveTransactionState({
        chapter: 4,
        snapshotStore: makeSnapshotStore({
          reload: () => {
            throw new Error("snap boom");
          },
        }),
        codexStore: { reloadFromDisk: codexReload },
        codexProposalStore: { reloadFromDisk: proposalReload },
      }),
    ).toThrowError(
      expect.objectContaining({
        stage: "snapshot_reload",
        message: expect.stringContaining("snap boom"),
      }),
    );

    expect(codexReload).toHaveBeenCalledTimes(1);
    expect(proposalReload).toHaveBeenCalledTimes(1);
  });

  it("fail-closed when reloadFromDisk seam is missing (no silent skip)", () => {
    expect(() =>
      reloadApproveTransactionState({
        chapter: 1,
        snapshotStore: makeSnapshotStore({ omitReload: true }),
      }),
    ).toThrowError(
      expect.objectContaining({
        stage: "snapshot_reload",
        code: "reload_seam_missing",
      }),
    );

    expect(() =>
      reloadApproveTransactionState({
        chapter: 1,
        snapshotStore: makeSnapshotStore({ snapshot: makeSnapshot(1) }),
        codexStore: {} as { reloadFromDisk(): void },
      }),
    ).toThrowError(
      expect.objectContaining({
        stage: "codex_reload",
        code: "reload_seam_missing",
      }),
    );

    expect(() =>
      reloadApproveTransactionState({
        chapter: 1,
        snapshotStore: makeSnapshotStore({ snapshot: makeSnapshot(1) }),
        codexProposalStore: {} as { reloadFromDisk(): void },
      }),
    ).toThrowError(
      expect.objectContaining({
        stage: "proposal_reload",
        code: "reload_seam_missing",
      }),
    );
  });

  it("fails loud when snapshot is missing after reload", () => {
    expect(() =>
      reloadApproveTransactionState({
        chapter: 9,
        snapshotStore: makeSnapshotStore({ snapshot: undefined }),
      }),
    ).toThrowError(
      expect.objectContaining({
        stage: "snapshot_get",
        code: "snapshot_missing",
      }),
    );
  });

  it("fails loud when snapshot chapter or truth schema is invalid", () => {
    const wrongChapter = makeSnapshot(5);
    (wrongChapter as { chapter: number }).chapter = 6;
    expect(() =>
      reloadApproveTransactionState({
        chapter: 5,
        snapshotStore: {
          ...makeSnapshotStore({}),
          reloadFromDisk: vi.fn(),
          get: vi.fn(() => wrongChapter),
        } as unknown as SnapshotStore,
      }),
    ).toThrowError(
      expect.objectContaining({
        stage: "snapshot_validate",
        code: "snapshot_chapter_mismatch",
      }),
    );

    const badTruth = {
      ...makeSnapshot(2),
      truth: { not: "a runtime state" },
    } as unknown as ChapterSnapshot;
    expect(() =>
      reloadApproveTransactionState({
        chapter: 2,
        snapshotStore: {
          reloadFromDisk: vi.fn(),
          get: vi.fn(() => badTruth),
        } as unknown as SnapshotStore,
      }),
    ).toThrowError(
      expect.objectContaining({
        stage: "snapshot_validate",
        code: "invalid_truth",
      }),
    );
  });

  it("rejects invalid chapter argument", () => {
    expect(() =>
      reloadApproveTransactionState({
        chapter: -1,
        snapshotStore: makeSnapshotStore({ snapshot: makeSnapshot(0) }),
      }),
    ).toThrow(ReloadApproveTransactionError);
  });

  it("wraps structuredClone failure as ReloadApproveTransactionError (schema-valid but uncloneable)", () => {
    // truth/text pass validation; candidates holds a function → structuredClone throws.
    const uncloneable: ChapterSnapshot = {
      ...makeSnapshot(8, "ok-text"),
      candidates: { poison: () => "fn" },
    };
    let thrown: unknown;
    try {
      reloadApproveTransactionState({
        chapter: 8,
        snapshotStore: {
          reloadFromDisk: vi.fn(),
          get: vi.fn(() => uncloneable),
        } as unknown as SnapshotStore,
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ReloadApproveTransactionError);
    const err = thrown as ReloadApproveTransactionError;
    expect(err.stage).toBe("snapshot_clone");
    expect(err.code).toBe("clone_failed");
    expect(err.cause).toBeDefined();
    expect(err.message).toMatch(/structuredClone/i);
  });

  it("formats any thrown value without secondary throw; preserves cause identity and stage", () => {
    const throwingToString = {
      toString(): string {
        throw new Error("toString must not be invoked by error formatting");
      },
    };

    let thrown: unknown;
    try {
      reloadApproveTransactionState({
        chapter: 1,
        snapshotStore: makeSnapshotStore({ snapshot: makeSnapshot(1) }),
        codexStore: {
          reloadFromDisk: () => {
            throw throwingToString;
          },
        },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ReloadApproveTransactionError);
    const err = thrown as ReloadApproveTransactionError;
    expect(err.stage).toBe("codex_reload");
    expect(err.code).toBe("reload_threw");
    // Same object identity as the original throw (not re-wrapped away).
    expect(err.cause).toBe(throwingToString);
    // Message construction must not rethrow via String(cause)/toString.
    expect(typeof err.message).toBe("string");
    expect(err.message.length).toBeGreaterThan(0);
    expect(err.message).toMatch(/codexStore\.reloadFromDisk failed/);
  });
});
