import { describe, expect, it } from "vitest";
import type {
  Character,
  Hook,
  StatePatchProposal,
  TemporalFact,
} from "@muses/writing-contracts";
import {
  ExtractionWorkspace,
  type WatchdogEditOp,
} from "./extraction-workspace.js";

function fact(id: string, text = "事实"): TemporalFact {
  return { id, text } as unknown as TemporalFact;
}

function hook(id: string): Hook {
  return { id, status: "planted" } as unknown as Hook;
}

function character(name: string): Character {
  return { name } as unknown as Character;
}

function makeProposal(chapter = 7): StatePatchProposal {
  return {
    proposalId: "p-1",
    generatedAt: "2026-06-12T00:00:00Z",
    generatedBy: {
      agent: "reconciler",
      agentVersion: "0.0.1",
      promptVersion: "0.0.1",
      model: "mock-model",
      provider: "mock",
    },
    chapter,
    jsonDelta: {
      chapter,
      summaryAppends: [{ chapter, events: "原始事件摘要" }],
      summaryConsolidations: [],
      temporalFactOps: { upsert: [fact("f-1"), fact("f-2")], retract: [], expire: [] },
      hookOps: { upsert: [hook("h-1")], mention: ["h-1"], resolve: [], defer: [] },
      characterOps: { upsert: [character("林秋")], remove: [] },
      notes: [],
    },
  } as unknown as StatePatchProposal;
}

function seeded(): ExtractionWorkspace {
  const ws = new ExtractionWorkspace();
  ws.seed({ raw: "candidates" }, makeProposal());
  return ws;
}

describe("ExtractionWorkspace — lifecycle", () => {
  it("begin requires canon; applyEdits/publish require open scratch; double-begin throws", () => {
    const ws = new ExtractionWorkspace();
    expect(() => ws.begin(1)).toThrow(/no canon/);
    ws.seed({}, makeProposal());
    expect(() => ws.applyEdits([])).toThrow(/no open scratch/);
    expect(() => ws.publish()).toThrow(/no open scratch/);
    ws.begin(1);
    expect(() => ws.begin(2)).toThrow(/already open/);
  });

  it("edits hit only the scratch until publish; discard keeps canon intact", () => {
    const ws = seeded();
    ws.begin(1);
    const r = ws.applyEdits([{ kind: "fact.drop", factId: "f-1" }]);
    expect(r.applied).toBe(1);
    // canon untouched while scratch open
    expect(ws.canonProposal()?.jsonDelta.temporalFactOps?.upsert.map((f) => f.id))
      .toEqual(["f-1", "f-2"]);
    ws.discard();
    expect(ws.canonProposal()?.jsonDelta.temporalFactOps?.upsert.map((f) => f.id))
      .toEqual(["f-1", "f-2"]);

    ws.begin(2);
    ws.applyEdits([{ kind: "fact.drop", factId: "f-1" }]);
    ws.publish();
    expect(ws.canonProposal()?.jsonDelta.temporalFactOps?.upsert.map((f) => f.id))
      .toEqual(["f-2"]);
    expect(ws.hasOpenScratch()).toBe(false);
  });

  it("snapshot/restore round-trips canon (revert path) and kills open scratch", () => {
    const ws = seeded();
    const snap = ws.snapshot();
    expect(snap).toBeDefined();
    ws.begin(1);
    ws.applyEdits([{ kind: "summary.amend", events: "改后的摘要" }]);
    ws.publish();
    expect(ws.canonProposal()?.jsonDelta.summaryAppends[0]?.events).toBe("改后的摘要");
    ws.begin(2);
    ws.restore(snap!);
    expect(ws.hasOpenScratch()).toBe(false);
    expect(ws.canonProposal()?.jsonDelta.summaryAppends[0]?.events).toBe("原始事件摘要");
  });
});

describe("ExtractionWorkspace — op vocabulary", () => {
  function applyOps(ops: WatchdogEditOp[]) {
    const ws = seeded();
    ws.begin(1);
    const result = ws.applyEdits(ops);
    ws.publish();
    return { ws, result, delta: ws.canonProposal()!.jsonDelta };
  }

  it("fact.add appends; duplicate id rejected", () => {
    const { result, delta } = applyOps([
      { kind: "fact.add", fact: fact("f-3") },
      { kind: "fact.add", fact: fact("f-1") },
    ]);
    expect(result.applied).toBe(1);
    expect(result.rejected[0]?.reason).toMatch(/already in delta/);
    expect(delta.temporalFactOps?.upsert.map((f) => f.id)).toEqual(["f-1", "f-2", "f-3"]);
  });

  it("fact.amend merges patch, preserves id; unknown id rejected", () => {
    const { result, delta } = applyOps([
      { kind: "fact.amend", factId: "f-2", patch: { text: "修正后" } as Partial<TemporalFact> },
      { kind: "fact.amend", factId: "f-9", patch: {} },
    ]);
    expect(result.applied).toBe(1);
    expect(result.rejected[0]?.reason).toMatch(/not in delta/);
    const f2 = delta.temporalFactOps?.upsert.find((f) => f.id === "f-2") as
      | (TemporalFact & { text?: string })
      | undefined;
    expect(f2?.text).toBe("修正后");
  });

  it("fact.retract records once; duplicate rejected", () => {
    const { result, delta } = applyOps([
      { kind: "fact.retract", factId: "ledger-9" },
      { kind: "fact.retract", factId: "ledger-9" },
    ]);
    expect(result.applied).toBe(1);
    expect(delta.temporalFactOps?.retract).toEqual(["ledger-9"]);
  });

  it("hook.upsert replaces by id; hook.drop scrubs id from all op arrays", () => {
    const { result, delta } = applyOps([
      { kind: "hook.upsert", hook: hook("h-2") },
      { kind: "hook.drop", hookId: "h-1" },
    ]);
    expect(result.applied).toBe(2);
    expect(delta.hookOps?.upsert.map((h) => h.id)).toEqual(["h-2"]);
    expect(delta.hookOps?.mention).toEqual([]);
  });

  it("character.upsert/drop by name; unknown drop rejected", () => {
    const { result, delta } = applyOps([
      { kind: "character.upsert", character: character("曹管事") },
      { kind: "character.drop", name: "林秋" },
      { kind: "character.drop", name: "无此人" },
    ]);
    expect(result.applied).toBe(2);
    expect(result.rejected).toHaveLength(1);
    expect(delta.characterOps?.upsert.map((c) => c.name)).toEqual(["曹管事"]);
  });

  it("summary.amend rewrites this chapter's entry; missing entry rejected", () => {
    const { delta } = applyOps([{ kind: "summary.amend", events: "新摘要" }]);
    expect(delta.summaryAppends[0]?.events).toBe("新摘要");

    const ws = new ExtractionWorkspace();
    const p = makeProposal();
    (p.jsonDelta as { summaryAppends: unknown[] }).summaryAppends = [];
    ws.seed({}, p);
    ws.begin(1);
    const r = ws.applyEdits([{ kind: "summary.amend", events: "x" }]);
    expect(r.rejected[0]?.reason).toMatch(/no summaryAppends entry/);
  });
});
