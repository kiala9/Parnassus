import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createPipelineOwnedFsRunArchiveStoreV0,
  FsRunArchiveStore,
} from "./fs-run-archive-store.js";
import type { RunMeta } from "@muses/writing-contracts";
import { buildWriterContextLaunchTelemetryV0 } from "../pipeline/writer-context-launch-v0.js";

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
    const s = createPipelineOwnedFsRunArchiveStoreV0(root);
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

  it("quarantines later-only launch telemetry without blocking canonical run replay", () => {
    const s = createPipelineOwnedFsRunArchiveStoreV0(root);
    s.beginRun(meta());
    s.writeCheckpoint("r1", {
      checkpoint: {
        runId: "r1",
        chapter: 12,
        stage: "planning",
        agent: "planner",
        attempt: 1,
        status: "completed",
        productKind: "plan",
        productRef: "checkpoints/planning-attempt-1.json",
        startedAt: 0,
      },
      productJson: { memo: "retained" },
    });
    const laterOnly = buildWriterContextLaunchTelemetryV0({
      schemaVersion: "writer-context-launch-telemetry-v0",
      runId: "r1",
      bookId: "b1",
      chapter: 12,
      stage: "SHADOW_PLAN",
      mode: "SHADOW",
      frozenInputHash: `sha256:${"1".repeat(64)}`,
      candidateHash: null,
      compileHash: null,
      legacyOutputHash: `sha256:${"2".repeat(64)}`,
      legacyCompileHash: `sha256:${"3".repeat(64)}`,
      parentLaunchRecordHash: `sha256:${"4".repeat(64)}`,
      blocker: { code: "SHADOW_ONLY", detail: "diagnostic" },
    });
    const file = path.join(root, ".swarm", "runs", "r1", "events.jsonl");
    writeFileSync(file, [
      JSON.stringify({ type: "run-started", t: 0, runId: "r1", chapter: 12, bookId: "b1" }),
      JSON.stringify({ type: "writer-context-launch-telemetry", t: 1, telemetry: laterOnly }),
      JSON.stringify({ type: "stage-entered", t: 2, stage: "planning", agent: "planner" }),
    ].join("\n") + "\n", "utf-8");

    expect(s.readEvents("r1").map((event) => event.type)).toEqual(["run-started", "stage-entered"]);
    expect(s.readMeta("r1").status).toBe("running");
    expect(s.readCheckpoints("r1").map((checkpoint) => checkpoint.productKind)).toEqual(["plan"]);
  });

  it("retains valid LAUNCH telemetry while quarantining bad-hash and malformed telemetry rows", () => {
    const s = createPipelineOwnedFsRunArchiveStoreV0(root);
    s.beginRun(meta({ writerContextLaunchMode: "LEGACY" }));
    const launch = buildWriterContextLaunchTelemetryV0({
      schemaVersion: "writer-context-launch-telemetry-v0",
      runId: "r1",
      bookId: "b1",
      chapter: 12,
      stage: "LAUNCH",
      mode: "LEGACY",
      launchConfigHash: `sha256:${"3".repeat(64)}`,
    });
    const file = path.join(root, ".swarm", "runs", "r1", "events.jsonl");
    writeFileSync(file, [
      JSON.stringify({ type: "run-started", t: 0, runId: "r1", chapter: 12, bookId: "b1" }),
      JSON.stringify({ type: "writer-context-launch-telemetry", t: 1, telemetry: launch }),
      JSON.stringify({
        type: "writer-context-launch-telemetry",
        t: 2,
        telemetry: { ...launch, recordHash: `sha256:${"4".repeat(64)}` },
      }),
      '{"type":"writer-context-launch-telemetry","t":3,"telemetry":',
      JSON.stringify({ type: "stage-entered", t: 4, stage: "planning", agent: "planner" }),
    ].join("\n") + "\n", "utf-8");

    expect(s.readEvents("r1").map((event) => event.type)).toEqual([
      "run-started",
      "writer-context-launch-telemetry",
      "stage-entered",
    ]);
    expect(s.readMeta("r1").writerContextLaunchMode).toBe("LEGACY");
  });

  it("persists journal-attested launch genesis and fails closed after sidecar deletion", () => {
    const s = createPipelineOwnedFsRunArchiveStoreV0(root);
    expect(s.beginRun(meta({
      writerContextLaunchMode: "FORMAL_CANARY",
      runArchiveProtocol: "writer-context-launch-v0",
    })).ok).toBe(true);
    const genesis = s.readLaunchGenesis("r1");
    expect(genesis).toMatchObject({
      runId: "r1",
      bookId: "b1",
      chapter: 12,
      mode: "FORMAL_CANARY",
    });

    const metaPath = path.join(root, ".swarm", "runs", "r1", "meta.json");
    const stripped = JSON.parse(readFileSync(metaPath, "utf-8")) as RunMeta;
    delete (stripped as { writerContextLaunchMode?: string }).writerContextLaunchMode;
    writeFileSync(metaPath, JSON.stringify(stripped, null, 2), "utf-8");
    expect(s.readMeta("r1").writerContextLaunchMode).toBeUndefined();
    expect(s.readLaunchGenesis("r1")?.mode).toBe("FORMAL_CANARY");
    expect(s.resolveAttestedLaunchMode(s.readMeta("r1"))).toBe("FORMAL_CANARY");

    const genesisPath = path.join(root, ".swarm", "runs", "r1", "launch-genesis.json");
    rmSync(genesisPath, { force: true });
    // Journal still attests the mode identity, but missing sidecar fails closed.
    expect(s.readLaunchGenesis("r1")?.mode).toBe("FORMAL_CANARY");
    expect(() => s.resolveAttestedLaunchMode(s.readMeta("r1"))).toThrow(/ABORTED_RESTART_REQUIRED/);
  });

  it("lists runs newest-first", () => {
    const s = createPipelineOwnedFsRunArchiveStoreV0(root);
    // finalize must carry the run's true startedAt (the real RunRecorder does);
    // otherwise both metas collapse to the default and the sort key ties.
    s.beginRun(meta({ runId: "rA", startedAt: 1000 }));
    s.finalizeRun(meta({ runId: "rA", startedAt: 1000, status: "completed" }));
    s.beginRun(meta({ runId: "rB", startedAt: 2000 }));
    s.finalizeRun(meta({ runId: "rB", startedAt: 2000, status: "completed" }));
    expect(s.list().map((e) => e.runId)).toEqual(["rB", "rA"]);
    expect(s.list()[0]?.bookId).toBe("b1");
  });

  it("includes staged recoverability in the run index", () => {
    const s = createPipelineOwnedFsRunArchiveStoreV0(root);
    s.beginRun(meta({
      runId: "r-stage-index",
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

  it("appendEvent does NOT throw when the run dir is missing (resilience)", () => {
    const s = createPipelineOwnedFsRunArchiveStoreV0(root);
    expect(() =>
      s.appendEvent("ghost", { type: "stage-entered", t: 1, stage: "planning", agent: "planner" }),
    ).not.toThrow();
  });

  it("appendEvent warns ONCE per runId when the run dir is missing (B1 blackout sentinel)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const s = createPipelineOwnedFsRunArchiveStoreV0(root);
      s.appendEvent("ghost-2", { type: "stage-entered", t: 1, stage: "planning", agent: "planner" });
      s.appendEvent("ghost-2", { type: "stage-exited", t: 2, stage: "planning", agent: "planner" });
      const sentinel = warn.mock.calls.filter((c) =>
        String(c[0]).includes("run dir missing for ghost-2"),
      );
      expect(sentinel).toHaveLength(1);
      // A different runId gets its own single warn.
      s.appendEvent("ghost-3", { type: "stage-entered", t: 1, stage: "planning", agent: "planner" });
      expect(
        warn.mock.calls.filter((c) => String(c[0]).includes("run dir missing for ghost-3")),
      ).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("purgeRun tombstones a staged run, hides it from list, and removes checkpoints", () => {
    const s = createPipelineOwnedFsRunArchiveStoreV0(root);
    s.beginRun(meta({
      runId: "r-stage",
      status: "staged",
      staged: {
        reason: "stage-error",
        phase: "auditing",
        recoverable: true,
        availableActions: ["purge"],
      },
    }));
    const checkpointsDir = path.join(root, ".swarm", "runs", "r-stage", "checkpoints");
    mkdirSync(checkpointsDir, { recursive: true });
    writeFileSync(path.join(checkpointsDir, "auditing-attempt-1.json"), "{}", "utf-8");

    const result = s.purgeRun("r-stage");

    expect(result.purgedRefs).toBe(1);
    expect(s.readMeta("r-stage").status).toBe("purged");
    expect(s.list().map((entry) => entry.runId)).not.toContain("r-stage");
    expect(existsSync(path.join(checkpointsDir, "auditing-attempt-1.json"))).toBe(false);
    expect(s.readEvents("r-stage").some((event) => event.type === "run-purged")).toBe(true);
  });

  it("writeCheckpoint writes a json envelope + text sidecar and reads back", () => {
    const s = createPipelineOwnedFsRunArchiveStoreV0(root);
    s.beginRun(meta({ runId: "r-cp", status: "running" }));

    s.writeCheckpoint("r-cp", {
      checkpoint: {
        runId: "r-cp",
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

    const jsonPath = path.join(root, ".swarm", "runs", "r-cp", "checkpoints", "writing-attempt-1.json");
    const textPath = path.join(root, ".swarm", "runs", "r-cp", "checkpoints", "writing-attempt-1.text.md");
    expect(existsSync(jsonPath)).toBe(true);
    expect(existsSync(textPath)).toBe(true);
    expect(readFileSync(textPath, "utf-8")).toBe("正文");

    const list = s.readCheckpoints("r-cp");
    expect(list.map((c) => c.productKind)).toEqual(["chapter-draft"]);
    expect(s.readCheckpointProduct("r-cp", "checkpoints/writing-attempt-1.json")).toEqual({
      chapterTitle: "T",
      chapterText: "正文",
    });
  });

  it("readCheckpoints returns checkpoints in write-completion order, not filename order", () => {
    const s = createPipelineOwnedFsRunArchiveStoreV0(root);
    s.beginRun(meta({ runId: "r-ord", status: "running" }));
    const cp = (stage: string, productKind: string, endedAt: number) => ({
      checkpoint: {
        runId: "r-ord",
        chapter: 12,
        stage,
        agent: stage,
        attempt: 1,
        status: "completed" as const,
        productKind: productKind as never,
        productRef: `checkpoints/${stage}-attempt-1.json`,
        startedAt: 0,
        endedAt,
      },
      productJson: { k: stage },
    });
    s.writeCheckpoint("r-ord", cp("writing", "chapter-draft", 100));
    s.writeCheckpoint("r-ord", cp("auditing", "audit-report", 200));

    expect(s.readCheckpoints("r-ord").map((c) => c.stage)).toEqual(["writing", "auditing"]);
  });

  it("writeCheckpoint rejects a non-.json productRef without corrupting the envelope", () => {
    const s = createPipelineOwnedFsRunArchiveStoreV0(root);
    s.beginRun(meta({ runId: "r-bad", status: "running" }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      s.writeCheckpoint("r-bad", {
        checkpoint: {
          runId: "r-bad",
          chapter: 12,
          stage: "writing",
          agent: "writer",
          attempt: 1,
          status: "completed",
          productKind: "chapter-draft",
          productRef: "checkpoints/writing-attempt-1.txt",
          startedAt: 0,
          endedAt: 1,
        },
        productJson: { chapterText: "x" },
        productText: "x",
      });
    } finally {
      warn.mockRestore();
    }

    expect(s.readCheckpoints("r-bad")).toEqual([]);
    expect(s.readCheckpointProduct("r-bad", "checkpoints/writing-attempt-1.txt")).toBeUndefined();
    expect(
      existsSync(path.join(root, ".swarm", "runs", "r-bad", "checkpoints", "writing-attempt-1.txt")),
    ).toBe(false);
  });

  it("purge counts checkpoint json + sidecars in purgedRefs", () => {
    const s = createPipelineOwnedFsRunArchiveStoreV0(root);
    s.beginRun(meta({
      runId: "r-cp2",
      status: "staged",
      staged: { reason: "stage-error", phase: "writing", recoverable: true, availableActions: ["purge"] },
    }));
    s.writeCheckpoint("r-cp2", {
      checkpoint: {
        runId: "r-cp2", chapter: 12, stage: "writing", agent: "writer", attempt: 1,
        status: "completed", productKind: "chapter-draft",
        productRef: "checkpoints/writing-attempt-1.json", startedAt: 1000,
      },
      productJson: { chapterText: "正文" },
      productText: "正文",
    });

    const result = s.purgeRun("r-cp2");
    expect(result.purgedRefs).toBe(2); // json + text.md
    expect(s.readCheckpoints("r-cp2")).toEqual([]);
  });
});
