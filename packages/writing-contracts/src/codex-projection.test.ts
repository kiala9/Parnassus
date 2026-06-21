import { describe, it, expect } from "vitest";
import {
  CHARACTER_FIELD_OWNERSHIP,
  HOOK_FIELD_OWNERSHIP,
} from "./codex-projection.js";
import { CharacterSchema, HookSchema } from "./state.js";

describe("P8-2 field ownership maps", () => {
  it("character map covers every CharacterSchema field exactly", () => {
    const schemaKeys = Object.keys(CharacterSchema.shape).sort();
    const mapKeys = Object.keys(CHARACTER_FIELD_OWNERSHIP).sort();
    expect(mapKeys).toEqual(schemaKeys);
  });

  it("hook map covers every HookSchema field exactly", () => {
    const schemaKeys = Object.keys(HookSchema.shape).sort();
    const mapKeys = Object.keys(HOOK_FIELD_OWNERSHIP).sort();
    expect(mapKeys).toEqual(schemaKeys);
  });

  it("migrated character and hook fields are codex-owned", () => {
    expect(CHARACTER_FIELD_OWNERSHIP.name).toBe("codex");
    expect(CHARACTER_FIELD_OWNERSHIP.currentLocation).toBe("codex");
    expect(CHARACTER_FIELD_OWNERSHIP.currentState).toBe("codex");
    expect(CHARACTER_FIELD_OWNERSHIP.knownInfo).toBe("codex");
    expect(CHARACTER_FIELD_OWNERSHIP.unknownInfo).toBe("codex");

    expect(HOOK_FIELD_OWNERSHIP.description).toBe("codex");
    expect(HOOK_FIELD_OWNERSHIP.status).toBe("codex");
    expect(HOOK_FIELD_OWNERSHIP.lastAdvancedChapter).toBe("codex");
    expect(HOOK_FIELD_OWNERSHIP.notes).toBe("codex");
    expect(Object.keys(HOOK_FIELD_OWNERSHIP)).not.toContain("hookStatus");
  });
});
