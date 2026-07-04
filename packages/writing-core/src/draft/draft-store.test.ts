import { describe, expect, it } from "vitest";
import {
  DraftCasError,
  DraftNotFoundError,
  draftRevision,
  InMemoryDraftStore,
} from "./draft-store.js";

describe("InMemoryDraftStore", () => {
  it("creates a writer attempt and pins the head", () => {
    const store = new InMemoryDraftStore({
      now: () => "2026-06-10T00:00:00.000Z",
      nextId: () => "attempt-000001",
    });

    const pinned = store.createWriterAttempt({
      runId: "run-1",
      chapter: 12,
      title: "第12章",
      text: "第一版正文",
      route: { provider: "openai", model: "gpt-5.5" },
    });

    expect(pinned).toEqual({
      chapter: 12,
      attemptId: "attempt-000001",
      revision: pinned.revision,
      text: "第一版正文",
      path: ".swarm/drafts/0012/draft.md",
    });
    expect(pinned.revision).toMatch(/^sha256:[a-f0-9]{16}$/);
    expect(store.pinHead(12)).toEqual(pinned);
    expect(store.listAttempts(12)).toHaveLength(1);
    expect(store.listAttempts(12)[0]).toMatchObject({
      attemptId: "attempt-000001",
      stage: "writing",
      agent: "writer",
      status: "committed",
      draftPath: "draft.md",
      contentRef: "attempts/attempt-000001.md",
      title: "第12章",
    });
  });

  it("creates an aborted writer attempt when requested", () => {
    const store = new InMemoryDraftStore({
      now: () => "2026-06-10T00:00:00.000Z",
      nextId: () => "attempt-000001",
    });

    const pinned = store.createWriterAttempt({
      runId: "run-1",
      chapter: 12,
      text: "中断前正文",
      status: "aborted",
    });

    expect(pinned.text).toBe("中断前正文");
    expect(store.readAttempt(12, pinned.attemptId)).toEqual(pinned);
    expect(store.listAttempts(12)[0]).toMatchObject({
      attemptId: "attempt-000001",
      stage: "writing",
      agent: "writer",
      status: "aborted",
    });
  });

  it("keeps the existing committed head when an aborted attempt is pinned", () => {
    const ids = ["attempt-000001", "attempt-000002"];
    const store = new InMemoryDraftStore({
      now: () => "2026-06-10T00:00:00.000Z",
      nextId: () => ids.shift()!,
    });

    const good = store.createWriterAttempt({ runId: "run-1", chapter: 12, text: "好稿" });
    store.createWriterAttempt({
      runId: "run-2",
      chapter: 12,
      text: "中断稿",
      status: "aborted",
    });

    expect(store.pinHead(12).attemptId).toBe(good.attemptId);
    expect(store.pinHead(12).text).toBe("好稿");
    expect(store.listAttempts(12)).toHaveLength(2);
    expect(store.readAttempt(12, "attempt-000002").text).toBe("中断稿");
  });

  it("removeAttempt deletes an aborted attempt and keeps the head", () => {
    const ids = ["attempt-000001", "attempt-000002"];
    const store = new InMemoryDraftStore({
      now: () => "2026-06-10T00:00:00.000Z",
      nextId: () => ids.shift()!,
    });
    const good = store.createWriterAttempt({ runId: "run-1", chapter: 12, text: "好稿" });
    store.createWriterAttempt({ runId: "run-2", chapter: 12, text: "中断稿", status: "aborted" });

    store.removeAttempt(12, "attempt-000002");

    expect(store.listAttempts(12)).toHaveLength(1);
    expect(store.pinHead(12).attemptId).toBe(good.attemptId);
  });

  it("removeAttempt refuses committed attempts", () => {
    const store = new InMemoryDraftStore({
      now: () => "2026-06-10T00:00:00.000Z",
      nextId: () => "attempt-000001",
    });
    store.createWriterAttempt({ runId: "run-1", chapter: 12, text: "好稿" });
    expect(() => store.removeAttempt(12, "attempt-000001")).toThrow(/committed/);
  });

  it("removeAttempt on a lone aborted head empties the chapter", () => {
    const store = new InMemoryDraftStore({
      now: () => "2026-06-10T00:00:00.000Z",
      nextId: () => "attempt-000001",
    });
    store.createWriterAttempt({ runId: "run-1", chapter: 12, text: "中断稿", status: "aborted" });

    store.removeAttempt(12, "attempt-000001");

    expect(store.listAttempts(12)).toHaveLength(0);
    expect(store.tryPinHead(12)).toBeUndefined();
  });

  it("threads parentAttemptId onto a writer attempt (resume lineage)", () => {
    const ids = ["attempt-000001", "attempt-000002"];
    const store = new InMemoryDraftStore({
      now: () => "2026-06-10T00:00:00.000Z",
      nextId: () => ids.shift()!,
    });
    store.createWriterAttempt({ runId: "run-1", chapter: 12, text: "中断稿", status: "aborted" });
    store.createWriterAttempt({
      runId: "run-2",
      chapter: 12,
      text: "中断稿 + 续写完成",
      parentAttemptId: "attempt-000001",
    });

    expect(store.listAttempts(12)[1]).toMatchObject({
      attemptId: "attempt-000002",
      status: "committed",
      parentAttemptId: "attempt-000001",
    });
    expect(store.resolvePrevious(12, "attempt-000002")?.attemptId).toBe("attempt-000001");
  });

  it("removeAttempt clears lineage references on surviving children", () => {
    const ids = ["attempt-000001", "attempt-000002"];
    const store = new InMemoryDraftStore({
      now: () => "2026-06-10T00:00:00.000Z",
      nextId: () => ids.shift()!,
    });
    store.createWriterAttempt({ runId: "run-1", chapter: 12, text: "中断稿", status: "aborted" });
    store.createWriterAttempt({
      runId: "run-2",
      chapter: 12,
      text: "续写完成",
      parentAttemptId: "attempt-000001",
    });

    store.removeAttempt(12, "attempt-000001");

    const child = store.listAttempts(12)[0]!;
    expect(child.attemptId).toBe("attempt-000002");
    expect(child.parentAttemptId).toBeUndefined();
    expect(store.resolvePrevious(12, "attempt-000002")).toBeUndefined();
  });

  it("publishes a revision workspace with compare-and-swap", () => {
    const ids = ["attempt-000001", "attempt-000002", "workspace-000001"];
    const store = new InMemoryDraftStore({
      now: () => "2026-06-10T00:00:00.000Z",
      nextId: () => ids.shift()!,
    });
    const base = store.createWriterAttempt({ runId: "run-1", chapter: 12, text: "旧正文" });

    const workspace = store.beginRevisionAttempt({
      runId: "run-1",
      chapter: 12,
      parentAttemptId: base.attemptId,
      parentRevision: base.revision,
      mode: "issue-bundle",
      issueIds: ["issue-1"],
      route: { provider: "anthropic", model: "claude-opus" },
    });

    expect(workspace).toMatchObject({
      workspaceId: "workspace-000001",
      attemptId: "attempt-000002",
      chapter: 12,
      parentAttemptId: base.attemptId,
      parentRevision: base.revision,
      text: "旧正文",
    });

    const revised = store.publishRevisionAttempt({
      workspaceId: workspace.workspaceId,
      expectedParentRevision: base.revision,
      finalText: "新正文",
      editOps: [{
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
      }],
    });

    expect(revised.text).toBe("新正文");
    expect(revised.attemptId).toBe("attempt-000002");
    expect(store.pinHead(12)).toEqual(revised);
    expect(store.resolvePrevious(12, revised.attemptId)?.attemptId).toBe(base.attemptId);
    expect(store.listAttempts(12).map((a) => a.status)).toEqual(["committed", "committed"]);
  });

  it("rejects a stale revision publish and leaves the head untouched", () => {
    const ids = ["attempt-000001", "attempt-000002", "workspace-000001", "attempt-000003"];
    const store = new InMemoryDraftStore({
      now: () => "2026-06-10T00:00:00.000Z",
      nextId: () => ids.shift()!,
    });
    const base = store.createWriterAttempt({ runId: "run-1", chapter: 12, text: "base" });
    const workspace = store.beginRevisionAttempt({
      runId: "run-1",
      chapter: 12,
      parentAttemptId: base.attemptId,
      parentRevision: base.revision,
      mode: "bundle-a",
      issueIds: ["issue-1"],
    });
    const newer = store.createWriterAttempt({ runId: "run-2", chapter: 12, text: "newer" });

    expect(() =>
      store.publishRevisionAttempt({
        workspaceId: workspace.workspaceId,
        expectedParentRevision: newer.revision,
        finalText: "stale edit",
        editOps: [],
      }),
    ).toThrow(DraftCasError);

    expect(store.pinHead(12)).toEqual(newer);
    const failed = store.listAttempts(12).find((a) => a.attemptId === workspace.attemptId);
    expect(failed).toMatchObject({ status: "failed", failureReason: "stale_head" });
  });

  it("fails a workspace and resolves previous attempts", () => {
    const ids = ["attempt-000001", "attempt-000002", "workspace-000001"];
    const store = new InMemoryDraftStore({
      now: () => "2026-06-10T00:00:00.000Z",
      nextId: () => ids.shift()!,
    });
    const base = store.createWriterAttempt({ runId: "run-1", chapter: 12, text: "base" });
    const workspace = store.beginRevisionAttempt({
      runId: "run-1",
      chapter: 12,
      parentAttemptId: base.attemptId,
      parentRevision: base.revision,
      mode: "bundle-a",
      issueIds: ["issue-1"],
    });

    store.failAttempt({ workspaceId: workspace.workspaceId, reason: "model_error" });

    expect(store.pinHead(12)).toEqual(base);
    expect(store.resolvePrevious(12, base.attemptId)).toBeUndefined();
    expect(store.readAttempt(12, base.attemptId)).toEqual(base);
    expect(() => store.readAttempt(12, "missing")).toThrow(DraftNotFoundError);
    expect(store.listAttempts(12).find((a) => a.attemptId === workspace.attemptId)).toMatchObject({
      status: "failed",
      failureReason: "model_error",
    });
  });
});

describe("InMemoryDraftStore import + manual-edit attempts", () => {
  it("createImportAttempt creates a committed import root and sets head", () => {
    const store = new InMemoryDraftStore();
    const pinned = store.createImportAttempt({ runId: "run-1", chapter: 3, text: "导入正文" });
    expect(pinned.revision).toBe(draftRevision("导入正文"));
    const attempts = store.listAttempts(3);
    expect(attempts[0]).toMatchObject({
      stage: "import",
      agent: "importer",
      status: "committed",
    });
    expect(store.pinHead(3).attemptId).toBe(pinned.attemptId);
  });

  it("createManualEditAttempt publishes by CAS and supersedes head", () => {
    const store = new InMemoryDraftStore();
    const root = store.createWriterAttempt({ runId: "run-1", chapter: 3, text: "原文" });
    const edited = store.createManualEditAttempt({
      runId: "run-1",
      chapter: 3,
      parentAttemptId: root.attemptId,
      expectedParentRevision: root.revision,
      text: "用户改后",
    });
    expect(store.pinHead(3).text).toBe("用户改后");
    const attempt = store.listAttempts(3).find((a) => a.attemptId === edited.attemptId);
    expect(attempt).toMatchObject({
      stage: "manual-edit",
      agent: "user",
      status: "committed",
      parentAttemptId: root.attemptId,
      parentRevision: root.revision,
    });
  });

  it("createManualEditAttempt with stale revision throws DraftCasError and keeps head", () => {
    const store = new InMemoryDraftStore();
    const root = store.createWriterAttempt({ runId: "run-1", chapter: 3, text: "原文" });
    expect(() =>
      store.createManualEditAttempt({
        runId: "run-1",
        chapter: 3,
        parentAttemptId: root.attemptId,
        expectedParentRevision: "sha256:bogus",
        text: "用户改后",
      }),
    ).toThrow(DraftCasError);
    expect(store.pinHead(3).text).toBe("原文");
  });

  it("tryPinHead returns undefined when chapter has no head", () => {
    const store = new InMemoryDraftStore();
    expect(store.tryPinHead(99)).toBeUndefined();
    store.createWriterAttempt({ runId: "r", chapter: 99, text: "x" });
    expect(store.tryPinHead(99)?.text).toBe("x");
  });
});
