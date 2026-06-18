import { describe, it, expect } from "vitest";
import { emptyRuntimeState, type RuntimeStateDelta } from "@muses/writing-contracts";
import { applyDelta } from "./apply-delta.js";

describe("applyDelta carries P8-2 fields forward", () => {
  it("preserves cheatProgress + codexSeeded across a delta", () => {
    const cur = emptyRuntimeState();
    cur.cheatProgress = [{ cheatId: "codex:cheat:x", currentLevel: 2 }];
    cur.codexSeeded = true;
    const delta: RuntimeStateDelta = {
      chapter: 1,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
    };
    const next = applyDelta(cur, delta);
    expect(next.cheatProgress).toEqual([{ cheatId: "codex:cheat:x", currentLevel: 2 }]);
    expect(next.codexSeeded).toBe(true);
  });
});
