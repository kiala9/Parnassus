import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DraftCasError, draftRevision } from "./draft-store.js";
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

function chapterDir(chapter = 12): string {
  return path.join(root, ".swarm", "drafts", String(chapter).padStart(4, "0"));
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf-8"));
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf-8");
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

  it("keeps draft.md and the committed head when an aborted attempt is pinned", () => {
    const s = store(["attempt-000001", "attempt-000002"]);

    const good = s.createWriterAttempt({ runId: "run-1", chapter: 12, text: "好稿" });
    s.createWriterAttempt({ runId: "run-2", chapter: 12, text: "中断稿", status: "aborted" });

    const dir = path.join(root, ".swarm", "drafts", "0012");
    expect(readFileSync(path.join(dir, "draft.md"), "utf-8")).toBe("好稿");
    expect(readFileSync(path.join(dir, "attempts", "attempt-000002.md"), "utf-8")).toBe("中断稿");
    expect(s.pinHead(12).attemptId).toBe(good.attemptId);
    expect(readJson(path.join(dir, "attempts", "index.json"))).toMatchObject({
      headAttemptId: "attempt-000001",
    });
  });

  it("removeAttempt deletes the aborted attempt files and keeps draft.md", () => {
    const s = store(["attempt-000001", "attempt-000002"]);
    s.createWriterAttempt({ runId: "run-1", chapter: 12, text: "好稿" });
    s.createWriterAttempt({ runId: "run-2", chapter: 12, text: "中断稿", status: "aborted" });

    s.removeAttempt(12, "attempt-000002");

    const dir = path.join(root, ".swarm", "drafts", "0012");
    expect(existsSync(path.join(dir, "attempts", "attempt-000002.md"))).toBe(false);
    expect(existsSync(path.join(dir, "attempts", "attempt-000002.json"))).toBe(false);
    expect(readFileSync(path.join(dir, "draft.md"), "utf-8")).toBe("好稿");
    expect(s.listAttempts(12)).toHaveLength(1);
    expect(s.pinHead(12).attemptId).toBe("attempt-000001");
  });

  it("removeAttempt on a lone aborted head clears the chapter draft state", () => {
    const s = store(["attempt-000001"]);
    s.createWriterAttempt({ runId: "run-1", chapter: 12, text: "中断稿", status: "aborted" });

    s.removeAttempt(12, "attempt-000001");

    const dir = path.join(root, ".swarm", "drafts", "0012");
    expect(existsSync(path.join(dir, "attempts", "index.json"))).toBe(false);
    expect(existsSync(path.join(dir, "draft.md"))).toBe(false);
    expect(s.listAttempts(12)).toHaveLength(0);
  });

  it("threads parentAttemptId and clears it when the parent partial is removed", () => {
    const s = store(["attempt-000001", "attempt-000002"]);
    s.createWriterAttempt({ runId: "run-1", chapter: 12, text: "中断稿", status: "aborted" });
    s.createWriterAttempt({
      runId: "run-2",
      chapter: 12,
      text: "中断稿 + 续写完成",
      parentAttemptId: "attempt-000001",
    });
    expect(s.listAttempts(12)[1]).toMatchObject({
      attemptId: "attempt-000002",
      parentAttemptId: "attempt-000001",
    });

    s.removeAttempt(12, "attempt-000001");

    const child = s.listAttempts(12)[0]!;
    expect(child.attemptId).toBe("attempt-000002");
    expect(child.parentAttemptId).toBeUndefined();
  });

  it("persists an aborted writer attempt when requested", () => {
    const s = store(["attempt-000001"]);

    const pinned = s.createWriterAttempt({
      runId: "run-1",
      chapter: 12,
      text: "中断前正文",
      status: "aborted",
    });

    const dir = path.join(root, ".swarm", "drafts", "0012");
    expect(readFileSync(path.join(dir, "draft.md"), "utf-8")).toBe("中断前正文");
    expect(readFileSync(path.join(dir, "attempts", "attempt-000001.md"), "utf-8")).toBe("中断前正文");
    expect(readJson(path.join(dir, "attempts", "attempt-000001.json"))).toMatchObject({
      attemptId: "attempt-000001",
      stage: "writing",
      agent: "writer",
      status: "aborted",
    });
    expect(s.readAttempt(12, pinned.attemptId)).toEqual(pinned);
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

  it("does not repair stale publishes for a different committed head workspace", () => {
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
        expectedParentRevision: base.revision,
        finalText: "stale",
        editOps: [],
      }),
    ).toThrow(/stale_head/);

    expect(s.pinHead(12)).toEqual(newer);
    expect(s.listAttempts(12).find((a) => a.attemptId === workspace.attemptId)).toMatchObject({
      status: "failed",
      failureReason: "stale_head",
    });
  });

  it("retries an already-published workspace without marking the committed head failed", () => {
    const s = store(["attempt-000001", "attempt-000002", "workspace-000001"]);
    const base = s.createWriterAttempt({ runId: "run-1", chapter: 12, text: "旧正文" });
    const workspace = s.beginRevisionAttempt({
      runId: "run-1",
      chapter: 12,
      parentAttemptId: base.attemptId,
      parentRevision: base.revision,
      mode: "issue-bundle",
      issueIds: ["issue-1"],
    });
    const workspacePath = path.join(chapterDir(), "workspaces", "workspace-000001.json");
    const staleWorkspaceJson = readJson(workspacePath);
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
    const published = s.publishRevisionAttempt({
      workspaceId: workspace.workspaceId,
      expectedParentRevision: base.revision,
      finalText: "新正文",
      editOps,
    });
    writeJson(workspacePath, staleWorkspaceJson);

    const retried = s.publishRevisionAttempt({
      workspaceId: workspace.workspaceId,
      expectedParentRevision: base.revision,
      finalText: "新正文",
      editOps,
    });

    expect(retried).toEqual(published);
    expect(s.pinHead(12)).toEqual(published);
    expect(s.listAttempts(12).find((a) => a.attemptId === workspace.attemptId)).toMatchObject({
      status: "committed",
      revision: published.revision,
    });
    expect(readJson(workspacePath)).toMatchObject({
      attempt: { attemptId: workspace.attemptId, status: "committed" },
      editOps,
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

describe("FsDraftStore hydration repair and validation", () => {
  it("treats index as authoritative and repairs a divergent draft.md on restart", () => {
    const first = store(["attempt-000001"]);
    const pinned = first.createWriterAttempt({ runId: "run-1", chapter: 12, text: "权威正文" });
    const draftPath = path.join(chapterDir(), "draft.md");
    writeFileSync(draftPath, "损坏副本", "utf-8");

    const restarted = new FsDraftStore({ rootDir: root });

    expect(restarted.pinHead(12)).toEqual(pinned);
    expect(readFileSync(draftPath, "utf-8")).toBe("权威正文");
  });

  it("marks working attempts with missing workspace JSON as orphaned during hydrate", () => {
    const first = store(["attempt-000001", "attempt-000002", "workspace-000001"]);
    const base = first.createWriterAttempt({ runId: "run-1", chapter: 12, text: "base" });
    const workspace = first.beginRevisionAttempt({
      runId: "run-1",
      chapter: 12,
      parentAttemptId: base.attemptId,
      parentRevision: base.revision,
      mode: "issue-bundle",
      issueIds: ["issue-1"],
    });
    rmSync(path.join(chapterDir(), "workspaces", `${workspace.workspaceId}.json`), { force: true });

    const restarted = new FsDraftStore({ rootDir: root });

    expect(restarted.pinHead(12)).toEqual(base);
    expect(restarted.listAttempts(12).find((a) => a.attemptId === workspace.attemptId)).toMatchObject({
      status: "failed",
      failureReason: "orphaned_workspace",
    });
  });

  it("fails loud when head attempt content no longer matches its revision", () => {
    const first = store(["attempt-000001"]);
    const pinned = first.createWriterAttempt({ runId: "run-1", chapter: 12, text: "权威正文" });
    writeFileSync(path.join(chapterDir(), "attempts", `${pinned.attemptId}.md`), "损坏 attempt", "utf-8");

    expect(() => new FsDraftStore({ rootDir: root })).toThrow(/failed to hydrate draft chapter 12/);
  });
});

describe("FsDraftStore import + manual-edit attempts", () => {
  it("createImportAttempt creates a committed import root, sets head, and survives restart", () => {
    const s = store(["attempt-000001"]);
    const pinned = s.createImportAttempt({ runId: "run-1", chapter: 3, text: "导入正文" });

    expect(pinned.revision).toBe(draftRevision("导入正文"));
    expect(s.listAttempts(3)[0]).toMatchObject({
      stage: "import",
      agent: "importer",
      status: "committed",
    });
    expect(readFileSync(path.join(chapterDir(3), "draft.md"), "utf-8")).toBe("导入正文");

    const restarted = new FsDraftStore({ rootDir: root });
    expect(restarted.pinHead(3)).toEqual(pinned);
  });

  it("createManualEditAttempt publishes by CAS, supersedes head, and survives restart", () => {
    const s = store(["attempt-000001", "attempt-000002"]);
    const base = s.createWriterAttempt({ runId: "run-1", chapter: 3, text: "原文" });
    const edited = s.createManualEditAttempt({
      runId: "run-1",
      chapter: 3,
      parentAttemptId: base.attemptId,
      expectedParentRevision: base.revision,
      text: "用户改后",
    });

    expect(s.pinHead(3).text).toBe("用户改后");
    expect(readFileSync(path.join(chapterDir(3), "draft.md"), "utf-8")).toBe("用户改后");
    expect(s.listAttempts(3).find((a) => a.attemptId === edited.attemptId)).toMatchObject({
      stage: "manual-edit",
      agent: "user",
      status: "committed",
      parentAttemptId: base.attemptId,
      parentRevision: base.revision,
    });

    const restarted = new FsDraftStore({ rootDir: root });
    expect(restarted.pinHead(3)).toEqual(edited);
  });

  it("createManualEditAttempt with stale revision throws DraftCasError and keeps head", () => {
    const s = store(["attempt-000001"]);
    const base = s.createWriterAttempt({ runId: "run-1", chapter: 3, text: "原文" });

    expect(() =>
      s.createManualEditAttempt({
        runId: "run-1",
        chapter: 3,
        parentAttemptId: base.attemptId,
        expectedParentRevision: "sha256:bogus",
        text: "用户改后",
      }),
    ).toThrow(DraftCasError);
    expect(s.pinHead(3).text).toBe("原文");
    expect(readFileSync(path.join(chapterDir(3), "draft.md"), "utf-8")).toBe("原文");
  });

  it("tryPinHead returns undefined when chapter has no head", () => {
    const s = store(["attempt-000001"]);
    expect(s.tryPinHead(99)).toBeUndefined();
    s.createWriterAttempt({ runId: "r", chapter: 99, text: "x" });
    expect(s.tryPinHead(99)?.text).toBe("x");
  });
});

describe("FsDraftStore id continuity across restart", () => {
  it("default id generator resumes past existing attempt/workspace ids after restart", () => {
    const first = new FsDraftStore({ rootDir: root, now: () => "2026-06-10T00:00:00.000Z" });
    const base = first.createWriterAttempt({ runId: "run-1", chapter: 21, text: "正文" });
    first.beginRevisionAttempt({
      runId: "run-1",
      chapter: 21,
      parentAttemptId: base.attemptId,
      parentRevision: base.revision,
      mode: "auto",
      issueIds: ["i1"],
    });

    const restarted = new FsDraftStore({ rootDir: root, now: () => "2026-06-10T01:00:00.000Z" });
    const seeded = restarted.createImportAttempt({ runId: "run-2", chapter: 21, text: "重启后正文" });

    const ids = restarted.listAttempts(21).map((a) => a.attemptId);
    expect(new Set(ids).size).toBe(ids.length); // no duplicate attempt ids
    expect(seeded.attemptId).not.toBe(base.attemptId);
    // base attempt content must remain intact (no overwrite)
    expect(restarted.readAttempt(21, base.attemptId).text).toBe("正文");
  });
});

describe("FsDraftStore hydrate dedupes duplicate attempt ids", () => {
  it("keeps the last occurrence of a duplicated attempt id and rewrites the index", () => {
    const first = new FsDraftStore({ rootDir: root, now: () => "2026-06-10T00:00:00.000Z" });
    const base = first.createWriterAttempt({ runId: "run-1", chapter: 21, text: "正文" });
    // simulate the pre-fix restart collision: duplicate row for the same id
    const indexPath = path.join(chapterDir(21), "attempts", "index.json");
    const index = readJson(indexPath) as { attempts: unknown[] };
    writeJson(indexPath, { ...index, attempts: [...index.attempts, ...index.attempts] });

    const restarted = new FsDraftStore({ rootDir: root });

    const ids = restarted.listAttempts(21).map((a) => a.attemptId);
    expect(ids).toEqual([base.attemptId]);
    expect(restarted.pinHead(21).text).toBe("正文");
  });
});
