import { describe, it, expect } from "vitest";
import {
  RuntimeStateSchema,
  emptyRuntimeState,
  CheatProgressSchema,
} from "./state.js";

describe("P8-2 RuntimeState codex fields", () => {
  it("emptyRuntimeState defaults cheatProgress=[]", () => {
    const s = emptyRuntimeState();
    expect(s.cheatProgress).toEqual([]);
  });

  it("back-compat: parses a pre-P8-2 object lacking the new fields", () => {
    const legacy = emptyRuntimeState() as Record<string, unknown>;
    delete legacy.cheatProgress;
    const parsed = RuntimeStateSchema.parse(legacy);
    expect(parsed.cheatProgress).toEqual([]);
  });

  it("P7b: strips the retired codex-seed flag from a pre-P7 object (parse, don't reject)", () => {
    const legacy = { ...emptyRuntimeState(), codexSeeded: true } as Record<string, unknown>;
    const parsed = RuntimeStateSchema.parse(legacy) as Record<string, unknown>;
    expect(parsed.codexSeeded).toBeUndefined();
  });

  it("CheatProgressSchema validates a progress row", () => {
    const row = CheatProgressSchema.parse({ cheatId: "codex:cheat:x", currentLevel: 3 });
    expect(row.currentLevel).toBe(3);
    expect(row.lastUsedChapter).toBeUndefined();
  });
});
