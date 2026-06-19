import { describe, it, expect } from "vitest";
import {
  NoopRunArchiveStore,
  InMemoryRunArchiveStore,
} from "./run-archive-store.js";
import type { RunMeta } from "@muses/writing-contracts";

const meta = (over: Partial<RunMeta> = {}): RunMeta => ({
  runId: "r1",
  chapter: 12,
  bookId: "b1",
  startedAt: 1000,
  status: "running",
  recordingComplete: true,
  ...over,
});

describe("NoopRunArchiveStore", () => {
  it("swallows writes, lists nothing, no crash", () => {
    const s = new NoopRunArchiveStore();
    s.beginRun(meta());
    s.appendEvent("r1", { type: "stage-entered", t: 1, stage: "planning", agent: "planner" });
    s.finalizeRun(meta({ status: "completed" }));
    expect(s.list()).toEqual([]);
  });
});

describe("InMemoryRunArchiveStore", () => {
  it("round-trips events + meta and lists by startedAt desc", () => {
    const s = new InMemoryRunArchiveStore();
    s.beginRun(meta({ runId: "rA", startedAt: 1000 }));
    s.beginRun(meta({ runId: "rB", startedAt: 2000 }));
    s.appendEvent("rA", { type: "delta", t: 5, stage: "writing", agent: "writer", kind: "text", text: "夜" });
    s.finalizeRun(meta({ runId: "rA", status: "completed" }));

    const list = s.list();
    expect(list.map((e) => e.runId)).toEqual(["rB", "rA"]); // newest first
    expect(list[0]?.bookId).toBe("b1");
    expect(s.readEvents("rA")).toHaveLength(1);
    expect(s.readMeta("rA").status).toBe("completed");
  });

  it("purgeRun tombstones staged runs and hides them from list", () => {
    const s = new InMemoryRunArchiveStore();
    s.beginRun(meta({ runId: "r1", status: "staged" }));
    s.appendEvent("r1", {
      type: "run-staged",
      t: 1,
      runId: "r1",
      reason: "stage-error",
      phase: "auditing",
      recoverable: true,
      availableActions: ["purge"],
    });

    const result = s.purgeRun("r1");

    expect(result).toEqual({ purgedRefs: 0 });
    expect(s.readMeta("r1").status).toBe("purged");
    expect(s.list().map((entry) => entry.runId)).toEqual([]);
    expect(s.readEvents("r1").some((event) => event.type === "run-purged")).toBe(true);
  });

  it("includes staged recoverability in the run index", () => {
    const s = new InMemoryRunArchiveStore();
    s.beginRun(meta({
      runId: "r-stage",
      status: "staged",
      staged: {
        reason: "stage-error",
        phase: "writing",
        recoverable: false,
        availableActions: ["purge"],
      },
    }));

    expect(s.list()[0]?.staged).toMatchObject({
      recoverable: false,
      availableActions: ["purge"],
    });
  });

  it("writeCheckpoint stores metadata and product, readable back", () => {
    const s = new InMemoryRunArchiveStore();
    s.beginRun(meta({ runId: "r1", status: "running" }));

    s.writeCheckpoint("r1", {
      checkpoint: {
        runId: "r1",
        chapter: 12,
        stage: "writing",
        agent: "writer",
        attempt: 1,
        status: "completed",
        productKind: "chapter-draft",
        productRef: "checkpoints/writing-attempt-1.json",
        startedAt: 1000,
        endedAt: 2000,
      },
      productJson: { chapterTitle: "T", chapterText: "正文" },
      productText: "正文",
    });

    const list = s.readCheckpoints("r1");
    expect(list).toHaveLength(1);
    expect(list[0].productKind).toBe("chapter-draft");
    expect(s.readCheckpointProduct("r1", "checkpoints/writing-attempt-1.json")).toEqual({
      chapterTitle: "T",
      chapterText: "正文",
    });
  });

  it("readCheckpoints returns empty for a run with none", () => {
    const s = new InMemoryRunArchiveStore();
    s.beginRun(meta({ runId: "r2", status: "running" }));
    expect(s.readCheckpoints("r2")).toEqual([]);
  });

  it("readCheckpoints returns checkpoints sorted by endedAt", () => {
    const s = new InMemoryRunArchiveStore();
    s.beginRun(meta({ runId: "r1", status: "running" }));
    const cp = (stage: string, endedAt: number) => ({
      checkpoint: {
        runId: "r1",
        chapter: 12,
        stage,
        agent: stage,
        attempt: 1,
        status: "completed" as const,
        productKind: "chapter-draft" as const,
        productRef: `checkpoints/${stage}-attempt-1.json`,
        startedAt: 0,
        endedAt,
      },
      productJson: {},
    });
    s.writeCheckpoint("r1", cp("b", 200));
    s.writeCheckpoint("r1", cp("a", 100));

    expect(s.readCheckpoints("r1").map((c) => c.stage)).toEqual(["a", "b"]);
  });
});
