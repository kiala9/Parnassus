import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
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
