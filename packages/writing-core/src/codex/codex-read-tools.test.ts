import { describe, expect, it } from "vitest";
import type { CodexEntry, CodexKind } from "@muses/writing-contracts";
import {
  CODEX_SEARCH_MAX_LIMIT,
  createCodexReadTools,
  type SanitizedCodexEntry,
} from "./codex-read-tools.js";

const TS = "2026-01-01T00:00:00.000Z";

function entry(
  kind: CodexKind,
  id: string,
  name: string,
  data: CodexEntry["data"],
  overrides: Partial<CodexEntry> = {},
): CodexEntry {
  return {
    id,
    kind,
    name,
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    legacyKeys: [],
    createdAt: TS,
    updatedAt: TS,
    data,
    ...overrides,
  } as CodexEntry;
}

function fixturePool(): CodexEntry[] {
  return [
    entry(
      "character",
      "codex:character:shen",
      "沈砚",
      {
        role: "protagonist",
        behavioralConstraints: ["不跪"],
        knownInfo: ["杂役院"],
        unknownInfo: ["灭门真凶其实是他"],
        currentState: "闭关",
      },
      { aliases: ["沈三郎"], tags: ["主角"] },
    ),
    entry(
      "character",
      "codex:character:wang",
      "王长老",
      {
        role: "antagonist",
        behavioralConstraints: [],
        knownInfo: ["慈面"],
        unknownInfo: ["蛇心"],
      },
    ),
    entry(
      "glossary",
      "codex:glossary:ling",
      "灵气",
      { fields: { 灵: "天地之气" } },
    ),
    entry(
      "world_rule",
      "codex:world_rule:book-rules",
      "book_rules",
      {
        ruleType: "general",
        scope: "universal",
        constraints: ["禁穿越"],
        raw: "rules-raw",
      },
    ),
    entry(
      "cheat",
      "codex:cheat:sys",
      "鉴物系统",
      {
        cheatType: "system",
        maxLevel: 9,
        abilities: ["鉴定"],
        usageConstraints: ["不可外泄"],
      },
    ),
    entry(
      "hook",
      "codex:hook:H001",
      "H001",
      {
        description: "旧剑下落",
        type: "mystery",
        startChapter: 0,
        coreHook: true,
      },
    ),
    entry(
      "secret",
      "codex:secret:hidden",
      "隐藏真相",
      {
        text: "灭门真凶其实是他",
        secretKind: "identity",
        status: "hidden",
        clues: [],
        authorApproved: true,
        revealSchedule: "卷二",
      },
    ),
    entry(
      "secret",
      "codex:secret:revealed",
      "已揭晓",
      {
        text: "剑冢有后门",
        secretKind: "location",
        status: "revealed",
        clues: [],
        revealChapter: 3,
        authorApproved: true,
        revealSchedule: "第3章",
      },
    ),
    entry(
      "character",
      "codex:character:archived",
      "归档角",
      {
        role: "minor",
        behavioralConstraints: [],
        knownInfo: ["可见词archived-token"],
        unknownInfo: [],
      },
      { status: "archived" },
    ),
    entry(
      "glossary",
      "codex:glossary:future",
      "未来词",
      { fields: { k: "future-token" } },
      { revealChapter: 99 },
    ),
    entry(
      "glossary",
      "codex:glossary:ranged",
      "区间词",
      { fields: { k: "range-token" } },
      { visibilityRange: [10, 20] },
    ),
  ];
}

describe("createCodexReadTools", () => {
  it("exposes search_codex and read_codex_entry tool defs", () => {
    const tools = createCodexReadTools({ entries: [], atChapter: 1 }).tools;
    expect(tools.map((t) => t.name).sort()).toEqual([
      "read_codex_entry",
      "search_codex",
    ]);
  });

  it("search uses tokenized AND and deterministic ordering", () => {
    const { execute } = createCodexReadTools({
      entries: fixturePool(),
      atChapter: 5,
    });
    const both = execute("search_codex", { query: "沈 主角" });
    expect(both.ok).toBe(true);
    const data = both.data as { hits: Array<{ id: string }> };
    expect(data.hits.map((h) => h.id)).toEqual(["codex:character:shen"]);

    const missAnd = execute("search_codex", { query: "沈 不存在词" });
    expect((missAnd.data as { hits: unknown[] }).hits).toEqual([]);

    const a = execute("search_codex", { query: "词", kinds: ["glossary"] });
    const b = execute("search_codex", { query: "词", kinds: ["glossary"] });
    expect(a.data).toEqual(b.data);
  });

  it("paginates with opaque cursor and rejects limit > 20", () => {
    const many: CodexEntry[] = Array.from({ length: 25 }, (_, i) =>
      entry("glossary", `codex:glossary:g${String(i).padStart(2, "0")}`, `词${i}`, {
        fields: { shared: "common-token" },
      }),
    );
    const { execute } = createCodexReadTools({ entries: many, atChapter: 1 });

    const over = execute("search_codex", {
      query: "common-token",
      limit: CODEX_SEARCH_MAX_LIMIT + 1,
    });
    expect(over.ok).toBe(false);
    expect(over.error?.code).toBe("invalid_args");

    const page1 = execute("search_codex", { query: "common-token", limit: 5 });
    expect(page1.ok).toBe(true);
    const d1 = page1.data as {
      hits: Array<{ id: string }>;
      nextCursor?: string;
    };
    expect(d1.hits).toHaveLength(5);
    expect(d1.nextCursor).toBeTruthy();

    const page2 = execute("search_codex", {
      query: "common-token",
      limit: 5,
      cursor: d1.nextCursor,
    });
    const d2 = page2.data as {
      hits: Array<{ id: string }>;
      nextCursor?: string;
    };
    expect(d2.hits).toHaveLength(5);
    expect(d2.hits[0]!.id).not.toBe(d1.hits[0]!.id);

    // collect all pages — deterministic full set
    const ids: string[] = [...d1.hits.map((h) => h.id)];
    let cursor = d2.nextCursor;
    ids.push(...d2.hits.map((h) => h.id));
    while (cursor) {
      const page = execute("search_codex", {
        query: "common-token",
        limit: 5,
        cursor,
      });
      const d = page.data as {
        hits: Array<{ id: string }>;
        nextCursor?: string;
      };
      ids.push(...d.hits.map((h) => h.id));
      cursor = d.nextCursor;
    }
    expect(ids).toHaveLength(25);
    expect(ids).toEqual([...ids].sort((a, b) => a.localeCompare(b)));
  });

  it("filters archived / future revealChapter / visibilityRange", () => {
    const { execute } = createCodexReadTools({
      entries: fixturePool(),
      atChapter: 5,
    });

    expect(
      execute("search_codex", { query: "archived-token" }).data,
    ).toMatchObject({ hits: [] });
    expect(
      execute("search_codex", { query: "future-token" }).data,
    ).toMatchObject({ hits: [] });
    expect(
      execute("search_codex", { query: "range-token" }).data,
    ).toMatchObject({ hits: [] });

    expect(execute("read_codex_entry", { id: "codex:character:archived" }).ok).toBe(
      false,
    );
    expect(execute("read_codex_entry", { id: "codex:glossary:future" }).error?.code).toBe(
      "hidden",
    );
    expect(execute("read_codex_entry", { id: "codex:glossary:ranged" }).error?.code).toBe(
      "hidden",
    );
  });

  it("never leaks unknownInfo via search match or read payload", () => {
    const { execute } = createCodexReadTools({
      entries: fixturePool(),
      atChapter: 5,
    });

    const bySecretPhrase = execute("search_codex", {
      query: "灭门真凶其实是他",
    });
    expect((bySecretPhrase.data as { hits: unknown[] }).hits).toEqual([]);

    const read = execute("read_codex_entry", { id: "codex:character:shen" });
    expect(read.ok).toBe(true);
    const payload = read.data as SanitizedCodexEntry;
    expect(JSON.stringify(payload)).not.toContain("灭门真凶其实是他");
    expect(JSON.stringify(payload)).not.toContain("unknownInfo");
    expect(read.content).not.toContain("灭门真凶其实是他");

    // knownInfo still searchable
    const byKnown = execute("search_codex", { query: "杂役院" });
    expect((byKnown.data as { hits: Array<{ id: string }> }).hits.map((h) => h.id)).toEqual([
      "codex:character:shen",
    ]);
  });

  it("hides unrevealed secrets and allows revealed ones", () => {
    const { execute } = createCodexReadTools({
      entries: fixturePool(),
      atChapter: 5,
    });

    expect(
      execute("search_codex", { query: "灭门真凶其实是他" }).data,
    ).toMatchObject({ hits: [] });
    expect(
      execute("read_codex_entry", { id: "codex:secret:hidden" }).error?.code,
    ).toBe("hidden");

    const found = execute("search_codex", { query: "剑冢" });
    expect((found.data as { hits: Array<{ id: string }> }).hits.map((h) => h.id)).toEqual([
      "codex:secret:revealed",
    ]);
    const read = execute("read_codex_entry", { id: "codex:secret:revealed" });
    expect(read.ok).toBe(true);
    expect(JSON.stringify(read.data)).toContain("剑冢有后门");
  });

  it("rejects invalid args / cursor and unknown ids", () => {
    const { execute } = createCodexReadTools({
      entries: fixturePool(),
      atChapter: 1,
    });

    expect(execute("search_codex", { query: 1 }).ok).toBe(false);
    expect(execute("search_codex", { query: "   " }).error?.code).toBe(
      "invalid_args",
    );
    expect(execute("search_codex", { query: "沈", cursor: "!!!not-b64" }).error?.code).toBe(
      "invalid_cursor",
    );
    expect(execute("read_codex_entry", { id: "codex:missing" }).error?.code).toBe(
      "not_found",
    );
    expect(execute("nope", {}).error?.code).toBe("unknown_tool");
  });

  it("kind filter and default limit behave deterministically", () => {
    const { execute } = createCodexReadTools({
      entries: fixturePool(),
      atChapter: 5,
    });
    const chars = execute("search_codex", {
      query: "沈",
      kinds: ["character"],
    });
    expect((chars.data as { hits: Array<{ kind: string }> }).hits.every((h) => h.kind === "character")).toBe(
      true,
    );
    const limited = execute("search_codex", { query: "codex", limit: 2 });
    expect((limited.data as { hits: unknown[]; limit: number }).limit).toBe(2);
    expect((limited.data as { hits: unknown[] }).hits.length).toBeLessThanOrEqual(2);
  });
});
