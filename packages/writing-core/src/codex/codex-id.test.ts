import { createHash } from "node:crypto";
import { describe, it, expect } from "vitest";
import {
  assertNoUnpairedSurrogatesInLogicalId,
  codexEntryFilename,
  CodexIdError,
  makeCodexId,
  truncateFilenameComponentUtf16Safe,
} from "./codex-id.js";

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

  it("accepts valid surrogate pairs (emoji)", () => {
    const id = "codex:glossary:moon🌙";
    expect(() => assertNoUnpairedSurrogatesInLogicalId(id)).not.toThrow();
    expect(codexEntryFilename(id).endsWith(".json")).toBe(true);
  });

  it("fail-closed on unpaired surrogates — D800/D801 must not fold via U+FFFD hash", () => {
    // Without the guard, createHash UTF-8 replacement collapses these to the same digest.
    const d800 = "codex:glossary:x\uD800";
    const d801 = "codex:glossary:x\uD801";
    const fffd = "codex:glossary:x\uFFFD";
    expect(createHash("sha1").update(d800).digest("hex")).toBe(
      createHash("sha1").update(d801).digest("hex"),
    );
    expect(createHash("sha1").update(d800).digest("hex")).toBe(
      createHash("sha1").update(fffd).digest("hex"),
    );

    expect(() => codexEntryFilename(d800)).toThrowError(
      expect.objectContaining({
        name: "CodexIdError",
        code: "malformed_unicode",
      }),
    );
    expect(() => codexEntryFilename(d801)).toThrowError(
      expect.objectContaining({ code: "malformed_unicode" }),
    );
    expect(() => assertNoUnpairedSurrogatesInLogicalId("\uDC00", "id")).toThrow(
      /unpaired low surrogate/,
    );
    // Lone U+FFFD is a real scalar — allowed (and distinct once unpaired are rejected).
    expect(() => codexEntryFilename(fffd)).not.toThrow();
  });

  it("CodexIdError is Error with code", () => {
    const err = new CodexIdError("malformed_unicode", "x");
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe("malformed_unicode");
  });

  it("truncateFilenameComponentUtf16Safe does not split surrogate pairs", () => {
    const emoji = "🌙"; // 2 UTF-16 units
    expect(emoji.length).toBe(2);
    // 119 a's + emoji = 121 units; naive slice(0,120) leaves unpaired high.
    const id = "a".repeat(119) + emoji;
    expect(id.length).toBe(121);
    const naive = id.slice(0, 120);
    expect(() => assertNoUnpairedSurrogatesInLogicalId(naive)).toThrow(
      /unpaired high surrogate/,
    );
    const safe = truncateFilenameComponentUtf16Safe(id, 120);
    expect(safe.length).toBe(119);
    expect(() => assertNoUnpairedSurrogatesInLogicalId(safe)).not.toThrow();
    expect(safe).toBe("a".repeat(119));
  });
});
