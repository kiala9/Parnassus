import { describe, expect, it } from "vitest";
import type { CodexEntry, CodexKind } from "@muses/writing-contracts";
import {
  normalizeCodexEntityName,
  resolveReconcilerCodexTarget,
} from "./reconciler-target-resolver.js";

const TS = "2026-01-01T00:00:00.000Z";

function char(
  id: string,
  name: string,
  aliases: string[] = [],
  status: CodexEntry["status"] = "active",
): CodexEntry {
  return {
    id,
    kind: "character",
    name,
    version: 1,
    aliases,
    tags: [],
    status,
    links: [],
    source: "manual",
    legacyKeys: [],
    createdAt: TS,
    updatedAt: TS,
    data: {
      role: "minor",
      behavioralConstraints: [],
      knownInfo: [],
      unknownInfo: [],
    },
  };
}

function hook(id: string, name: string, aliases: string[] = []): CodexEntry {
  return {
    id,
    kind: "hook",
    name,
    version: 1,
    aliases,
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    legacyKeys: [],
    createdAt: TS,
    updatedAt: TS,
    data: {
      description: name,
      type: "mystery",
      startChapter: 0,
    },
  };
}

describe("normalizeCodexEntityName", () => {
  it("applies NFKC, trim, whitespace collapse, and case-fold", () => {
    // ideographic space → ascii space under NFKC, then collapse
    expect(normalizeCodexEntityName("  Shen　  Yan  ")).toBe("shen yan");
    // fullwidth Latin → halfwidth via NFKC, then lower
    expect(normalizeCodexEntityName("ＡＢＣ")).toBe("abc");
    expect(normalizeCodexEntityName("Shen   Yan")).toBe("shen yan");
    expect(normalizeCodexEntityName("SHEN YAN")).toBe("shen yan");
  });

  it("normalizes Chinese names without inventing separators", () => {
    expect(normalizeCodexEntityName("沈砚")).toBe("沈砚");
    expect(normalizeCodexEntityName("\t沈砚\n")).toBe("沈砚");
    // spaced vs unspaced CJK remain distinct after normalize
    expect(normalizeCodexEntityName("沈　砚")).toBe("沈 砚");
    expect(normalizeCodexEntityName("沈　砚")).not.toBe(
      normalizeCodexEntityName("沈砚"),
    );
  });

  it("uses the versioned caseless fold without Turkic over-collision", () => {
    expect(normalizeCodexEntityName("Straße")).toBe("strasse");
    expect(normalizeCodexEntityName("STRASSE")).toBe("strasse");
    expect(normalizeCodexEntityName("STRAẞE")).toBe("strasse");
    expect(normalizeCodexEntityName("i")).not.toBe(normalizeCodexEntityName("ı"));
    for (const control of ["\u0085", "\u0001", "\u0600", "\ud800"]) {
      expect(normalizeCodexEntityName(`Al${control}ice`)).toBe("alice");
    }
  });

  it("normalizes whole Greek combining sequences before the pinned fold", () => {
    expect(normalizeCodexEntityName("\u1f88")).toBe(
      normalizeCodexEntityName("\u0391\u0313\u0345"),
    );
    expect(normalizeCodexEntityName("\u03b1\u0345\u0301")).toBe(
      normalizeCodexEntityName("\u03b1\u0301\u0345"),
    );
    expect(resolveReconcilerCodexTarget(
      [char("codex:character:greek", "\u1f88")],
      { kind: "character", name: "\u0391\u0313\u0345" },
    )).toEqual({ status: "resolved", entryId: "codex:character:greek" });
  });
});

describe("resolveReconcilerCodexTarget", () => {
  const pool: CodexEntry[] = [
    char("codex:character:shen", "沈砚", ["沈三郎", "Shen Yan"]),
    char("codex:character:lin", "Lin Qiu", ["小林"]),
    char("codex:character:wang", "王长老", ["王"]),
    char("codex:character:archived", "旧角", ["可见别名"], "archived"),
    hook("codex:hook:H001", "旧剑", ["断剑"]),
  ];

  it("resolves exact normalized canonical name (Chinese / fullwidth / whitespace / case)", () => {
    expect(
      resolveReconcilerCodexTarget(pool, { kind: "character", name: "沈砚" }),
    ).toEqual({ status: "resolved", entryId: "codex:character:shen" });

    expect(
      resolveReconcilerCodexTarget(pool, {
        kind: "character",
        name: "\t沈砚\n",
      }),
    ).toEqual({ status: "resolved", entryId: "codex:character:shen" });

    expect(
      resolveReconcilerCodexTarget(pool, {
        kind: "character",
        name: "ＬＩＮ　  ＱＩＵ",
      }),
    ).toEqual({ status: "resolved", entryId: "codex:character:lin" });
  });

  it("prefers canonical name over alias when both could match different entries", () => {
    const dual: CodexEntry[] = [
      char("codex:character:a", "林", ["秋"]),
      char("codex:character:b", "秋雨", ["林"]),
    ];
    // query "林" matches canonical of a AND alias of b → canonical phase has
    // exactly one (a), so resolved to a without consulting aliases.
    expect(
      resolveReconcilerCodexTarget(dual, { kind: "character", name: "林" }),
    ).toEqual({ status: "resolved", entryId: "codex:character:a" });
  });

  it("resolves unique alias only when no canonical hit", () => {
    expect(
      resolveReconcilerCodexTarget(pool, {
        kind: "character",
        name: "沈三郎",
      }),
    ).toEqual({ status: "resolved", entryId: "codex:character:shen" });

    expect(
      resolveReconcilerCodexTarget(pool, {
        kind: "character",
        name: "SHEN   YAN",
      }),
    ).toEqual({ status: "resolved", entryId: "codex:character:shen" });
  });

  it("returns ambiguous with candidate ids for duplicate canonical names", () => {
    const dup: CodexEntry[] = [
      char("codex:character:a", "沈砚"),
      char("codex:character:b", "沈砚"),
    ];
    const result = resolveReconcilerCodexTarget(dup, {
      kind: "character",
      name: "沈砚",
    });
    expect(result).toEqual({
      status: "ambiguous",
      candidateIds: ["codex:character:a", "codex:character:b"],
    });
  });

  it("returns ambiguous for duplicate aliases when canonical misses", () => {
    const dupAlias: CodexEntry[] = [
      char("codex:character:a", "甲", ["影子"]),
      char("codex:character:b", "乙", ["影子"]),
    ];
    expect(
      resolveReconcilerCodexTarget(dupAlias, {
        kind: "character",
        name: "影子",
      }),
    ).toEqual({
      status: "ambiguous",
      candidateIds: ["codex:character:a", "codex:character:b"],
    });
  });

  it("ignores other kinds and archived entries", () => {
    expect(
      resolveReconcilerCodexTarget(pool, { kind: "hook", name: "沈砚" }),
    ).toEqual({ status: "missing" });

    expect(
      resolveReconcilerCodexTarget(pool, {
        kind: "character",
        name: "可见别名",
      }),
    ).toEqual({ status: "missing" });

    expect(
      resolveReconcilerCodexTarget(pool, { kind: "hook", name: "断剑" }),
    ).toEqual({ status: "resolved", entryId: "codex:hook:H001" });
  });

  it("returns missing when nothing matches", () => {
    expect(
      resolveReconcilerCodexTarget(pool, {
        kind: "character",
        name: "不存在的人",
      }),
    ).toEqual({ status: "missing" });

    expect(
      resolveReconcilerCodexTarget(pool, { kind: "character", name: "   " }),
    ).toEqual({ status: "missing" });
  });

  it("never invents a guess when kind filter empties the pool", () => {
    const onlyHooks: CodexEntry[] = [hook("codex:hook:x", "剑")];
    expect(
      resolveReconcilerCodexTarget(onlyHooks, {
        kind: "character" as CodexKind,
        name: "剑",
      }),
    ).toEqual({ status: "missing" });
  });
});
