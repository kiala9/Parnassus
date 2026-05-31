import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { FsRunArchiveStore } from "./fs-run-archive-store.js";
import type { RunMeta } from "@muses/writing-contracts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "runs-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const meta = (over: Partial<RunMeta> = {}): RunMeta => ({
  runId: "r1",
  chapter: 12,
  bookId: "b1",
  startedAt: 1000,
  status: "running",
  recordingComplete: true,
  ...over,
});

describe("FsRunArchiveStore", () => {
  it("writes events.jsonl + meta.json and round-trips", () => {
    const s = new FsRunArchiveStore({ rootDir: root });
    s.beginRun(meta());
    s.appendEvent("r1", { type: "run-started", t: 0, runId: "r1", chapter: 12, bookId: "b1" });
    s.appendEvent("r1", { type: "delta", t: 5, stage: "writing", agent: "writer", kind: "text", text: "夜色" });
    s.finalizeRun(
      meta({
        status: "completed",
        endedAt: 2000,
        totals: { tokens: { prompt: 1, completion: 2 }, cost: 0.01, durationMs: 1000 },
      }),
    );

    expect(existsSync(path.join(root, ".swarm", "runs", "r1", "events.jsonl"))).toBe(true);
    const lines = readFileSync(path.join(root, ".swarm", "runs", "r1", "events.jsonl"), "utf-8")
      .trim()
      .split("\n");
    expect(lines).toHaveLength(2);
    expect(s.readEvents("r1")).toHaveLength(2);
    expect(s.readMeta("r1").status).toBe("completed");
  });

  it("lists runs newest-first", () => {
    const s = new FsRunArchiveStore({ rootDir: root });
    // finalize must carry the run's true startedAt (the real RunRecorder does);
    // otherwise both metas collapse to the default and the sort key ties.
    s.beginRun(meta({ runId: "rA", startedAt: 1000 }));
    s.finalizeRun(meta({ runId: "rA", startedAt: 1000, status: "completed" }));
    s.beginRun(meta({ runId: "rB", startedAt: 2000 }));
    s.finalizeRun(meta({ runId: "rB", startedAt: 2000, status: "completed" }));
    expect(s.list().map((e) => e.runId)).toEqual(["rB", "rA"]);
  });

  it("appendEvent does NOT throw when the run dir is missing (resilience)", () => {
    const s = new FsRunArchiveStore({ rootDir: root });
    expect(() =>
      s.appendEvent("ghost", { type: "stage-entered", t: 1, stage: "planning", agent: "planner" }),
    ).not.toThrow();
  });
});
