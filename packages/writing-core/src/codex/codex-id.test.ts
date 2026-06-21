import { describe, it, expect } from "vitest";
import { makeCodexId, codexEntryFilename } from "./codex-id.js";

describe("codex-id", () => {
  it("makeCodexId produces codex:<kind>:<uuid>", () => {
    const id = makeCodexId("character");
    expect(id.startsWith("codex:character:")).toBe(true);
    expect(id).not.toBe(makeCodexId("character"));
  });

  it("codexEntryFilename is deterministic, ends .json, has no reserved chars", () => {
    const f = codexEntryFilename("codex:character:abc");
    expect(f).toBe(codexEntryFilename("codex:character:abc"));
    expect(f.endsWith(".json")).toBe(true);
    expect(f.startsWith("codex-character-abc-")).toBe(true);
    expect(/[<>:"/\\|?*\x00-\x1f]/.test(f.replace(/\.json$/, ""))).toBe(false);
  });

  it("codexEntryFilename: sanitize-colliding ids get DISTINCT filenames (HR2 collision)", () => {
    const f1 = codexEntryFilename("codex:character:a:b");
    const f2 = codexEntryFilename("codex:character:a-b");
    expect(f1).not.toBe(f2);
  });
});
