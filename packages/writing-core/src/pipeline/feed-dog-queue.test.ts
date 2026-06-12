import { describe, expect, it } from "vitest";
import type { FeedDogMemo } from "@muses/writing-contracts";
import { FeedDogQueue } from "./feed-dog-queue.js";

function memo(id: string, anchors: string[], kind: FeedDogMemo["kind"] = "modified"): FeedDogMemo {
  return {
    memoId: id,
    roundIndex: 1,
    kind,
    entities: ["林秋"],
    spans: anchors.map((anchorText) => ({ anchorText })),
  };
}

/** Manually-resolved processor: batches are captured; each call's completion
 *  is controlled by the test via release(). */
function manualProcessor() {
  const batches: FeedDogMemo[][] = [];
  const releases: Array<() => void> = [];
  const processor = (batch: ReadonlyArray<FeedDogMemo>): Promise<void> => {
    batches.push([...batch]);
    return new Promise<void>((resolve) => releases.push(resolve));
  };
  return {
    batches,
    processor,
    release: () => {
      const r = releases.shift();
      if (!r) throw new Error("nothing in flight");
      r();
    },
  };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe("FeedDogQueue", () => {
  it("processes an enqueued memo and goes idle", async () => {
    const { batches, processor, release } = manualProcessor();
    const q = new FeedDogQueue({ processor });
    q.enqueue(memo("m1", ["锚一"]));
    await tick();
    expect(batches).toHaveLength(1);
    release();
    await q.idle();
    expect(q.pendingCount()).toBe(0);
  });

  it("single-flight: memos arriving mid-flight pend and drain as ONE batch", async () => {
    const { batches, processor, release } = manualProcessor();
    const q = new FeedDogQueue({ processor });
    q.enqueue(memo("m1", ["锚一"]));
    await tick();
    q.enqueue(memo("m2", ["锚二"]));
    q.enqueue(memo("m3", ["锚三"]));
    expect(batches).toHaveLength(1); // still only the first call
    release();
    await tick();
    expect(batches).toHaveLength(2);
    expect(batches[1]!.map((m) => m.memoId)).toEqual(["m2", "m3"]);
    release();
    await q.idle();
  });

  it("coalesces by shared anchorText: later memo supersedes the queued one", async () => {
    const { batches, processor, release } = manualProcessor();
    const q = new FeedDogQueue({ processor });
    q.enqueue(memo("m1", ["锚一"]));
    await tick();
    q.enqueue(memo("m2", ["锚二", "锚三"]));
    q.enqueue(memo("m3", ["锚二"])); // shares 锚二 → supersedes m2 wholesale
    release();
    await tick();
    expect(batches[1]!.map((m) => m.memoId)).toEqual(["m3"]);
    release();
    await q.idle();
  });

  it("an anchor processed earlier can be requeued (re-touched span)", async () => {
    const { batches, processor, release } = manualProcessor();
    const q = new FeedDogQueue({ processor });
    q.enqueue(memo("m1", ["锚一"]));
    await tick();
    release();
    await q.idle();
    q.enqueue(memo("m2", ["锚一"]));
    await tick();
    expect(batches).toHaveLength(2);
    release();
    await q.idle();
  });

  it("processor failure surfaces via onError and does not wedge the queue", async () => {
    const failures: string[] = [];
    let calls = 0;
    const q = new FeedDogQueue({
      processor: async (batch) => {
        calls += 1;
        if (calls === 1) throw new Error("watchdog boom");
        void batch;
      },
      onError: (err) => failures.push(err instanceof Error ? err.message : String(err)),
    });
    q.enqueue(memo("m1", ["锚一"]));
    await q.idle();
    expect(failures).toEqual(["watchdog boom"]);
    q.enqueue(memo("m2", ["锚二"]));
    await q.idle();
    expect(calls).toBe(2);
  });

  it("abort: pending cleared, enqueue becomes a no-op, idle resolves", async () => {
    const ctrl = new AbortController();
    const { batches, processor, release } = manualProcessor();
    const q = new FeedDogQueue({ processor, signal: ctrl.signal });
    q.enqueue(memo("m1", ["锚一"]));
    await tick();
    q.enqueue(memo("m2", ["锚二"]));
    ctrl.abort();
    release(); // in-flight call settles
    await q.idle();
    expect(q.pendingCount()).toBe(0);
    q.enqueue(memo("m3", ["锚三"]));
    expect(q.pendingCount()).toBe(0);
    expect(batches).toHaveLength(1);
  });
});

import { feedDogDraftFromToolCall } from "./feed-dog-queue.js";
import type { DraftToolCall } from "../draft/edit-tool.js";

describe("feedDogDraftFromToolCall", () => {
  const impact = { kind: "modified" as const, entities: ["腰牌"], note: "归属反转" };

  it("replace_range anchors on newText head", () => {
    const call: DraftToolCall = {
      id: "c1", name: "replace_range",
      arguments: {
        baselineRevision: "r1", oldText: "旧句", newText: "他把腰牌塞回了灰袍人手里",
        issueIds: [], summary: "改物证归属", entityImpact: impact,
      },
    };
    const draft = feedDogDraftFromToolCall(call);
    expect(draft?.spans[0]?.anchorText).toBe("他把腰牌塞回了灰袍人手里");
    expect(draft?.kind).toBe("modified");
    expect(draft?.note).toBe("归属反转");
  });

  it("delete anchors on oldText head with tombstone note", () => {
    const call: DraftToolCall = {
      id: "c2", name: "delete",
      arguments: {
        baselineRevision: "r1", oldText: "赵四递出了腰牌",
        issueIds: [], summary: "删事实句",
        entityImpact: { kind: "destroyed", entities: ["腰牌"] },
      },
    };
    const draft = feedDogDraftFromToolCall(call);
    expect(draft?.spans[0]?.anchorText).toBe("赵四递出了腰牌");
    expect(draft?.spans[0]?.note).toMatch(/墓碑/);
  });

  it("no declaration → undefined; finish_revision → undefined", () => {
    expect(feedDogDraftFromToolCall({
      id: "c3", name: "insert",
      arguments: { baselineRevision: "r1", anchorText: "锚", text: "纯润色", issueIds: [], summary: "s" },
    })).toBeUndefined();
    expect(feedDogDraftFromToolCall({
      id: "c4", name: "finish_revision",
      arguments: { fixedIssueIds: [], summary: "done" },
    })).toBeUndefined();
  });

  it("long text truncates to a 60-char anchor head", () => {
    const long = "一".repeat(100);
    const draft = feedDogDraftFromToolCall({
      id: "c5", name: "insert",
      arguments: {
        baselineRevision: "r1", anchorText: "锚", text: long,
        issueIds: [], summary: "s", entityImpact: impact,
      },
    });
    expect(draft?.spans[0]?.anchorText).toHaveLength(60);
  });
});
