import { describe, expect, it } from "vitest";
import { CodexEntryInputSchema, CodexOpSchema } from "./codex.js";

describe("CodexOpSchema", () => {
  it("parses an upsert op with a character input", () => {
    const op = CodexOpSchema.parse({
      type: "upsert",
      entry: { kind: "character", name: "林", data: { role: "protagonist" } },
    });
    expect(op.type).toBe("upsert");
  });

  it("parses a patch op (character base + data)", () => {
    const op = CodexOpSchema.parse({
      type: "patch",
      id: "codex:character:lin",
      patch: {
        kind: "character",
        base: { name: "林惊蛰" },
        data: { role: "protagonist" },
      },
    });
    expect(op.type).toBe("patch");
  });

  it("parses an archive op", () => {
    expect(CodexOpSchema.parse({ type: "archive", id: "codex:character:x" }).type)
      .toBe("archive");
  });

  it("rejects an unknown op type", () => {
    expect(CodexOpSchema.safeParse({ type: "destroy", id: "x" }).success).toBe(false);
  });

  it("CodexEntryInputSchema omits server-generated fields while accepting them absent", () => {
    const parsed = CodexEntryInputSchema.parse({
      kind: "glossary",
      name: "g",
      data: { fields: { k: "v" } },
    });
    expect(parsed.kind).toBe("glossary");
    expect("version" in parsed).toBe(false);
  });
});
