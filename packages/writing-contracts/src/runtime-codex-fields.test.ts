import { describe, it, expect } from "vitest";
import {
  RuntimeStateSchema,
  emptyRuntimeState,
  CheatProgressSchema,
} from "./state.js";

describe("P8-2 RuntimeState codex fields", () => {
  it("emptyRuntimeState defaults codexSeeded=false and cheatProgress=[]", () => {
    const s = emptyRuntimeState();
    expect(s.codexSeeded).toBe(false);
    expect(s.cheatProgress).toEqual([]);
  });

  it("back-compat: parses a pre-P8-2 object lacking the new fields", () => {
    const legacy = emptyRuntimeState() as Record<string, unknown>;
    delete legacy.codexSeeded;
    delete legacy.cheatProgress;
    const parsed = RuntimeStateSchema.parse(legacy);
    expect(parsed.codexSeeded).toBe(false);
    expect(parsed.cheatProgress).toEqual([]);
  });

  it("CheatProgressSchema validates a progress row", () => {
    const row = CheatProgressSchema.parse({ cheatId: "codex:cheat:x", currentLevel: 3 });
    expect(row.currentLevel).toBe(3);
    expect(row.lastUsedChapter).toBeUndefined();
  });
});
