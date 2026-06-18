import { describe, it, expect } from "vitest";
import { CodexEntrySchema } from "./codex.js";

const baseFields = {
  id: "codex:character:abc",
  name: "沈砚",
  version: 1,
  createdAt: "2026-06-18T00:00:00.000Z",
  updatedAt: "2026-06-18T00:00:00.000Z",
};

describe("CodexEntrySchema", () => {
  it("parses a minimal character entry and applies envelope defaults", () => {
    const parsed = CodexEntrySchema.parse({
      ...baseFields,
      kind: "character",
      data: { role: "protagonist" },
    });
    expect(parsed.kind).toBe("character");
    expect(parsed.aliases).toEqual([]);
    expect(parsed.tags).toEqual([]);
    expect(parsed.status).toBe("active");
    expect(parsed.source).toBe("manual");
    expect(parsed.links).toEqual([]);
    expect(parsed.legacyKeys).toEqual([]);
  });

  it("rejects an entry whose data shape mismatches its kind", () => {
    const res = CodexEntrySchema.safeParse({
      ...baseFields,
      kind: "cheat",
      data: { role: "protagonist" },
    });
    expect(res.success).toBe(false);
  });

  it("rejects version 0 because persisted entries start at v1", () => {
    const res = CodexEntrySchema.safeParse({
      ...baseFields,
      version: 0,
      kind: "character",
      data: { role: "protagonist" },
    });
    expect(res.success).toBe(false);
  });

  it("parses each kind with its own data", () => {
    const kinds = [
      { kind: "world_rule", data: { ruleType: "power_ceiling", scope: "universal", constraints: ["x"] } },
      { kind: "cheat", data: { cheatType: "bestowed", maxLevel: 7, abilities: ["a"], usageConstraints: [] } },
      { kind: "hook", data: { description: "d", type: "mystery", startChapter: 1 } },
      { kind: "glossary", data: { fields: { k: "v" } } },
    ] as const;
    for (const k of kinds) {
      const res = CodexEntrySchema.safeParse({ ...baseFields, name: k.kind, ...k });
      expect(res.success, k.kind).toBe(true);
    }
  });
});
