import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { FsDraftStore } from "./fs-draft-store.js";

let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "drafts-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function store(ids: string[]): FsDraftStore {
  return new FsDraftStore({
    rootDir: root,
    now: () => "2026-06-10T00:00:00.000Z",
    nextId: () => ids.shift()!,
  });
}

describe("FsDraftStore writer attempts", () => {
  it("writes draft.md, immutable attempt content, metadata, and index atomically", () => {
    const s = store(["attempt-000001"]);

    const pinned = s.createWriterAttempt({
      runId: "run-1",
      chapter: 12,
      title: "第12章",
      text: "第一版正文",
      route: { provider: "openai", model: "gpt-5.5" },
    });

    const dir = path.join(root, ".swarm", "drafts", "0012");
    expect(pinned.path).toBe(".swarm/drafts/0012/draft.md");
    expect(readFileSync(path.join(dir, "draft.md"), "utf-8")).toBe("第一版正文");
    expect(readFileSync(path.join(dir, "attempts", "attempt-000001.md"), "utf-8")).toBe("第一版正文");

    const meta = JSON.parse(readFileSync(path.join(dir, "attempts", "attempt-000001.json"), "utf-8"));
    expect(meta).toMatchObject({
      attemptId: "attempt-000001",
      chapter: 12,
      runId: "run-1",
      title: "第12章",
      stage: "writing",
      agent: "writer",
      status: "committed",
      contentRef: "attempts/attempt-000001.md",
      draftPath: "draft.md",
      route: { provider: "openai", model: "gpt-5.5" },
    });

    const index = JSON.parse(readFileSync(path.join(dir, "attempts", "index.json"), "utf-8"));
    expect(index.headAttemptId).toBe("attempt-000001");
    expect(index.headRevision).toBe(pinned.revision);
    expect(index.attempts).toHaveLength(1);
    expect(readdirSync(dir).some((name) => name.startsWith(".tmp-"))).toBe(false);
  });

  it("hydrates head and attempts from disk after process restart", () => {
    const first = store(["attempt-000001"]);
    const pinned = first.createWriterAttempt({
      runId: "run-1",
      chapter: 12,
      text: "第一版正文",
    });

    const restarted = new FsDraftStore({ rootDir: root });

    expect(restarted.pinHead(12)).toEqual(pinned);
    expect(restarted.readAttempt(12, pinned.attemptId)).toEqual(pinned);
    expect(restarted.listAttempts(12).map((a) => a.attemptId)).toEqual(["attempt-000001"]);
  });
});

describe("FsDraftStore revision attempts", () => {
  it("begins and publishes a revision workspace with CAS", () => {
    const s = store(["attempt-000001", "attempt-000002", "workspace-000001"]);
    const base = s.createWriterAttempt({ runId: "run-1", chapter: 12, text: "旧正文" });

    const workspace = s.beginRevisionAttempt({
      runId: "run-1",
      chapter: 12,
      parentAttemptId: base.attemptId,
      parentRevision: base.revision,
      mode: "issue-bundle",
      issueIds: ["issue-1"],
      route: { provider: "openai", model: "gpt-5.5" },
    });

    expect(workspace).toEqual({
      workspaceId: "workspace-000001",
      attemptId: "attempt-000002",
      chapter: 12,
      parentAttemptId: base.attemptId,
      parentRevision: base.revision,
      text: "旧正文",
    });
    expect(existsSync(path.join(root, ".swarm", "drafts", "0012", "workspaces", "workspace-000001.json"))).toBe(true);

    const editOps = [{
      opId: "op-1",
      toolCallId: "call-1",
      attemptId: workspace.attemptId,
      baselineRevision: base.revision,
      issueIds: ["issue-1"],
      summary: "替换正文",
      tool: "replace_range",
      range: { charStart: 0, charEnd: 3 },
      oldText: "旧正文",
      newText: "新正文",
    }] as const;

    const revised = s.publishRevisionAttempt({
      workspaceId: workspace.workspaceId,
      expectedParentRevision: base.revision,
      finalText: "新正文",
      editOps,
    });

    expect(revised.text).toBe("新正文");
    expect(readFileSync(path.join(root, ".swarm", "drafts", "0012", "draft.md"), "utf-8")).toBe("新正文");
    const workspaceJson = JSON.parse(readFileSync(
      path.join(root, ".swarm", "drafts", "0012", "workspaces", "workspace-000001.json"),
      "utf-8",
    ));
    expect(workspaceJson).toMatchObject({
      workspace: {
        workspaceId: "workspace-000001",
        attemptId: "attempt-000002",
        parentRevision: base.revision,
      },
      attempt: { attemptId: "attempt-000002", status: "committed" },
      editOps,
    });
    expect(s.resolvePrevious(12, revised.attemptId)?.attemptId).toBe(base.attemptId);
    expect(s.listAttempts(12).map((a) => a.status)).toEqual(["committed", "committed"]);
    expect(s.listAttempts(12)[1]).toMatchObject({
      attemptId: "attempt-000002",
      parentAttemptId: base.attemptId,
      parentRevision: base.revision,
      stage: "revising",
      agent: "reviser",
      mode: "issue-bundle",
      issueIds: ["issue-1"],
      route: { provider: "openai", model: "gpt-5.5" },
    });
  });

  it("stale publish fails the workspace and leaves draft.md unchanged after restart", () => {
    const s = store(["attempt-000001", "attempt-000002", "workspace-000001", "attempt-000003"]);
    const base = s.createWriterAttempt({ runId: "run-1", chapter: 12, text: "base" });
    const workspace = s.beginRevisionAttempt({
      runId: "run-1",
      chapter: 12,
      parentAttemptId: base.attemptId,
      parentRevision: base.revision,
      mode: "issue-bundle",
      issueIds: ["issue-1"],
    });
    const newer = s.createWriterAttempt({ runId: "run-2", chapter: 12, text: "newer" });

    expect(() =>
      s.publishRevisionAttempt({
        workspaceId: workspace.workspaceId,
        expectedParentRevision: newer.revision,
        finalText: "stale",
        editOps: [],
      }),
    ).toThrow(/stale_head/);

    const draftPath = path.join(root, ".swarm", "drafts", "0012", "draft.md");
    expect(readFileSync(draftPath, "utf-8")).toBe("newer");
    const restarted = new FsDraftStore({ rootDir: root });
    expect(restarted.pinHead(12)).toEqual(newer);
    expect(restarted.listAttempts(12).find((a) => a.attemptId === workspace.attemptId)).toMatchObject({
      status: "failed",
      failureReason: "stale_head",
    });
  });

  it("failAttempt persists failed workspace metadata and keeps head unchanged", () => {
    const s = store(["attempt-000001", "attempt-000002", "workspace-000001"]);
    const base = s.createWriterAttempt({ runId: "run-1", chapter: 12, text: "base" });
    const workspace = s.beginRevisionAttempt({
      runId: "run-1",
      chapter: 12,
      parentAttemptId: base.attemptId,
      parentRevision: base.revision,
      mode: "issue-bundle",
      issueIds: ["issue-1"],
    });

    s.failAttempt({ workspaceId: workspace.workspaceId, reason: "model_error" });

    expect(s.pinHead(12)).toEqual(base);
    const restarted = new FsDraftStore({ rootDir: root });
    expect(restarted.pinHead(12)).toEqual(base);
    expect(restarted.listAttempts(12).find((a) => a.attemptId === workspace.attemptId)).toMatchObject({
      status: "failed",
      failureReason: "model_error",
    });
  });
});
